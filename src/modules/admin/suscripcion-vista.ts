import type { EstadoCobroSuscripcion, OrigenSuscripcion } from "../../db/schema-planes.js";
import type { PlanSuscripcionAdmin, ResumenSuscripcionAdmin } from "../../lib/admin-db.js";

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
