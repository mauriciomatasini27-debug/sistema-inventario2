import type { EstadoCobroSuscripcion, OrigenSuscripcion } from "../../db/schema-planes.js";
import type { PlanSuscripcionAdmin, ResumenSuscripcionAdmin } from "../../lib/admin-db.js";
import type { FechaAR } from "../../lib/fecha-ar.js";
import { evaluarPrueba } from "../planes/prueba.js";
import {
  clasificarCubetaMoraVista,
  diasAtrasoDesdeVencimiento,
  type TenantAdminListado,
} from "./mora-vista.js";

export type ClaseBadgeCobro = "ok" | "pend" | "warn" | "peligro" | "neutro";

export interface BadgeCobro {
  readonly label: string;
  readonly cls: ClaseBadgeCobro;
}

const ETIQUETAS_PLAN: Readonly<Record<PlanSuscripcionAdmin | "base" | "demo", string>> = {
  basico: "Básico",
  plus: "Plus",
  pro: "Pro",
  prueba: "Prueba",
  base: "Básico",
  demo: "Prueba",
};

const BADGES_COBRO: Readonly<Record<Exclude<EstadoCobroSuscripcion, "activa">, BadgeCobro>> = {
  pendiente: { label: "Pendiente", cls: "pend" },
  prueba: { label: "Prueba", cls: "pend" },
  gracia: { label: "En gracia", cls: "warn" },
  mora: { label: "Mora", cls: "peligro" },
  cancelada: { label: "Cancelado", cls: "neutro" },
};

const ETIQUETAS_ORIGEN: Readonly<Record<OrigenSuscripcion, string>> = {
  mercadopago: "Mercado Pago",
  manual: "Manual",
};

export function etiquetaPlanSuscripcion(plan: string | null | undefined): string {
  if (!plan) return "—";
  return (ETIQUETAS_PLAN as Readonly<Record<string, string>>)[plan] ?? plan;
}

export function badgeEstadoCobro(
  sub: Pick<ResumenSuscripcionAdmin, "estado_cobro" | "origen"> | null | undefined,
): BadgeCobro {
  if (!sub) return { label: "Manual", cls: "neutro" };
  if (sub.estado_cobro === "activa") {
    return sub.origen === "mercadopago"
      ? { label: "MP activo", cls: "ok" }
      : { label: "Manual", cls: "neutro" };
  }
  return BADGES_COBRO[sub.estado_cobro] ?? { label: "Manual", cls: "neutro" };
}

export function etiquetaOrigenSuscripcion(origen: OrigenSuscripcion | null | undefined): string {
  if (!origen) return "Manual";
  return ETIQUETAS_ORIGEN[origen] ?? "Manual";
}

export function truncarProveedorRef(ref: string | null | undefined): string | null {
  if (!ref) return null;
  if (ref.length <= 18) return ref;
  return `${ref.slice(0, 8)}…${ref.slice(-6)}`;
}

export function tieneMercadopagoActivo(
  sub: Pick<ResumenSuscripcionAdmin, "origen" | "estado_cobro"> | null | undefined,
): boolean {
  return Boolean(
    sub &&
      sub.origen === "mercadopago" &&
      (sub.estado_cobro === "activa" || sub.estado_cobro === "gracia"),
  );
}

export function formatearCambioProgramado(
  sub: Pick<ResumenSuscripcionAdmin, "plan_programado" | "fecha_cambio"> | null | undefined,
): string | null {
  if (!sub?.plan_programado) return null;
  const plan = etiquetaPlanSuscripcion(sub.plan_programado);
  return sub.fecha_cambio ? `Cambia a ${plan} el ${sub.fecha_cambio.slice(0, 10)}` : `Cambia a ${plan}`;
}

export interface TenantEstadoVistaInput {
  readonly id?: string;
  readonly nombre?: string | null;
  readonly slug?: string | null;
  readonly estado: string;
  readonly vencimiento: string | null;
  readonly suspension_tipo?: string | null | undefined;
  readonly es_demo?: boolean | undefined;
  readonly prueba_vencida?: boolean | undefined;
  readonly aprovisionamiento?: { readonly estado?: string; readonly con_job?: boolean } | null | undefined;
  readonly suscripcion?: Pick<ResumenSuscripcionAdmin, "estado_cobro"> | null | undefined;
}

export interface ConteosEstadosAdmin {
  readonly activos: number;
  readonly gracia: number;
  readonly suspendidos: number;
  readonly pruebaVencida: number;
}

// PRD-PLAN-01 [tenant]: fuente única de verdad para el estado visual en /admin; separa Prueba vencida de mora.
export function esTenantEnPruebaVencidaVista(t: TenantEstadoVistaInput, hoy: FechaAR): boolean {
  if (t.estado !== "activo") return false;
  if (t.suscripcion?.estado_cobro === "mora" || t.suscripcion?.estado_cobro === "cancelada") {
    return false;
  }
  if (t.prueba_vencida === true) return true;
  return evaluarPrueba({
    esDemo: t.es_demo,
    trialHasta: t.vencimiento,
    estadoCobro: t.suscripcion?.estado_cobro ?? null,
    hoy,
  }).prueba_vencida;
}

const SUSPENSION_BADGE: Readonly<Record<string, BadgeCobro>> = {
  abuso: { label: "Suspendido · abuso", cls: "peligro" },
  mora: { label: "Suspendido · mora", cls: "peligro" },
};

function aTenantAdminListado(t: TenantEstadoVistaInput): TenantAdminListado {
  return {
    id: t.id ?? "",
    nombre: t.nombre ?? null,
    slug: t.slug ?? null,
    estado: t.estado,
    vencimiento: t.vencimiento,
  };
}

export function estadoComercioAdmin(t: TenantEstadoVistaInput, hoy: FechaAR): BadgeCobro {
  const prov = t.aprovisionamiento?.estado;
  if (t.estado === "aprovisionando" || prov === "aprovisionando") {
    return { label: "Aprovisionando", cls: "pend" };
  }
  if (t.estado === "error_aprovisionamiento" || prov === "error") {
    return { label: "Error de aprovisionamiento", cls: "peligro" };
  }
  if (t.estado === "baja") return { label: "Cerrado", cls: "peligro" };
  if (t.estado === "suspendido") {
    return (t.suspension_tipo ? SUSPENSION_BADGE[t.suspension_tipo] : undefined) ?? {
      label: "Suspendido",
      cls: "peligro",
    };
  }
  if (esTenantEnPruebaVencidaVista(t, hoy)) {
    return { label: "Prueba vencida", cls: "warn" };
  }
  if (t.suscripcion?.estado_cobro === "activa") {
    if (prov === "listo" && t.aprovisionamiento?.con_job) return { label: "Listo", cls: "ok" };
    return { label: "Activo", cls: "ok" };
  }
  const cubeta = clasificarCubetaMoraVista(aTenantAdminListado(t), hoy);
  const dias = diasAtrasoDesdeVencimiento(t.vencimiento, hoy);
  if (cubeta === "en_gracia") return { label: `En gracia · ${dias} días`, cls: "warn" };
  if (cubeta === "por_suspender") return { label: `Por suspender · ${dias} días`, cls: "pend" };
  if (prov === "listo" && t.aprovisionamiento?.con_job) return { label: "Listo", cls: "ok" };
  return { label: "Activo", cls: "ok" };
}

export function contarEstadosAdmin(
  tenants: readonly TenantEstadoVistaInput[],
  hoy: FechaAR,
): ConteosEstadosAdmin {
  let activos = 0;
  let gracia = 0;
  let suspendidos = 0;
  let pruebaVencida = 0;
  for (const t of tenants) {
    if (t.estado === "suspendido") {
      suspendidos += 1;
      continue;
    }
    if (esTenantEnPruebaVencidaVista(t, hoy)) {
      pruebaVencida += 1;
      continue;
    }
    if (t.suscripcion?.estado_cobro === "activa") {
      if (t.estado === "activo") activos += 1;
      continue;
    }
    if (clasificarCubetaMoraVista(aTenantAdminListado(t), hoy) === "en_gracia") {
      gracia += 1;
    } else if (t.estado === "activo") {
      activos += 1;
    }
  }
  return { activos, gracia, suspendidos, pruebaVencida };
}
