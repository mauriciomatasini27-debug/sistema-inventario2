import type { Feature } from "../modules/planes/catalogo.js";
import type { InclusionPlan } from "./repos/planes.js";
import { puedeVerSaldoCaja } from "./panel-modulos.js";

export type IdTarjetaInicio =
  | "caja"
  | "productos"
  | "fiado"
  | "reportes"
  | "devoluciones"
  | "proveedores"
  | "servicios"
  | "bot"
  | "ajustes";

export type EstadoTarjeta =
  | "cargando"
  | "listo"
  | "vacio"
  | "error"
  | "sin_permiso"
  | "fuera_de_plan";

export type TonoPillTarjeta = "neutro" | "exito" | "alerta" | "peligro" | "plan";

export interface TarjetaInicio {
  readonly id: IdTarjetaInicio;
  readonly label: string;
  readonly href: string;
  readonly icono: string;
  readonly esViva: boolean;
  readonly estadoInicial: EstadoTarjeta;
  readonly pillTexto: string | null;
  readonly pillTono: TonoPillTarjeta;
  readonly pillConCandado: boolean;
}

interface DefinicionTarjeta {
  readonly id: IdTarjetaInicio;
  readonly label: string;
  readonly href: string;
  readonly icono: string;
  readonly esViva: boolean;
  readonly soloDueno?: boolean;
  readonly featurePlan?: Feature;
}

const TARJETAS_INICIO: readonly DefinicionTarjeta[] = Object.freeze([
  { id: "caja", label: "Caja", href: "/panel/caja", icono: "cash-register", esViva: true },
  { id: "productos", label: "Productos", href: "/panel/productos", icono: "package", esViva: true },
  { id: "fiado", label: "Fiado", href: "/panel/fiado", icono: "notebook", esViva: false },
  { id: "reportes", label: "Reportes", href: "/panel/reportes", icono: "chart-bar", esViva: true },
  { id: "devoluciones", label: "Devoluciones", href: "/panel/devoluciones", icono: "arrow-u-up-left", esViva: false },
  { id: "proveedores", label: "Proveedores", href: "/panel/proveedores", icono: "truck", esViva: false },
  { id: "servicios", label: "Servicios", href: "/panel/servicios", icono: "receipt", esViva: false },
  { id: "bot", label: "Bot", href: "/panel/bot", icono: "robot", esViva: false, featurePlan: "bot_consulta" },
  { id: "ajustes", label: "Ajustes", href: "/panel/ajustes", icono: "gear", esViva: false, soloDueno: true },
]);

export interface ParamsTarjetasInicio {
  readonly rol: "dueno" | "empleado";
  readonly permisos: readonly string[];
  readonly botInclusion: InclusionPlan;
  readonly enMora?: boolean;
  readonly nombrePlanRequerido?: string | null;
}

export function construirTarjetasInicio(params: ParamsTarjetasInicio): TarjetaInicio[] {
  const { rol, permisos, botInclusion, enMora = false, nombrePlanRequerido } = params;
  const verSaldo = puedeVerSaldoCaja(rol, permisos);
  const salida: TarjetaInicio[] = [];

  for (const def of TARJETAS_INICIO) {
    if (def.soloDueno && rol !== "dueno") continue;

    if (def.featurePlan === "bot_consulta" && !botInclusion.incluida) {
      if (rol !== "dueno") continue;
      salida.push({
        id: def.id,
        label: def.label,
        href: def.href,
        icono: def.icono,
        esViva: false,
        estadoInicial: "fuera_de_plan",
        pillTexto: enMora ? "Pausado" : (nombrePlanRequerido?.trim() || "Plan"),
        pillTono: "plan",
        pillConCandado: !enMora,
      });
      continue;
    }

    if (def.id === "caja" && !verSaldo) {
      salida.push({
        id: def.id,
        label: def.label,
        href: def.href,
        icono: def.icono,
        esViva: false,
        estadoInicial: "sin_permiso",
        pillTexto: null,
        pillTono: "neutro",
        pillConCandado: false,
      });
      continue;
    }

    salida.push({
      id: def.id,
      label: def.label,
      href: def.href,
      icono: def.icono,
      esViva: def.esViva,
      estadoInicial: def.esViva ? "cargando" : "listo",
      pillTexto: null,
      pillTono: "neutro",
      pillConCandado: false,
    });
  }

  return salida;
}

export async function resolverInclusionBotInicio(
  tenantId: string | null | undefined,
  deps: {
    planIncluyeFn?: (tenantId: string, feature: Feature) => Promise<InclusionPlan>;
  } = {},
): Promise<InclusionPlan> {
  if (!tenantId) return { incluida: true, cupo: null, planId: null };
  try {
    const fn = deps.planIncluyeFn;
    if (!fn) return { incluida: true, cupo: null, planId: null };
    return await fn(tenantId, "bot_consulta");
  } catch {
    return { incluida: true, cupo: null, planId: null };
  }
}

const HASHES_LEGACY: Readonly<Record<string, string>> = Object.freeze({
  "#caja": "/panel/caja",
  "#fiado": "/panel/fiado",
  "#reportes": "/panel/reportes",
});

export function destinoHashLegacyPanel(hash: string): string | null {
  return HASHES_LEGACY[hash.trim().toLowerCase()] ?? null;
}

export interface ResultadoPillViva {
  readonly estado: Extract<EstadoTarjeta, "listo" | "vacio">;
  readonly pillTexto: string;
  readonly pillTono: TonoPillTarjeta;
}

const FORMATO_COMPACTO_AR = new Intl.NumberFormat("es-AR", {
  notation: "compact",
  maximumFractionDigits: 1,
});

function formatearPesosCompacto(pesosEnteros: number): string {
  if (pesosEnteros === 0) return "$0";
  const signo = pesosEnteros < 0 ? "-" : "";
  const abs = Math.abs(pesosEnteros);
  const texto = FORMATO_COMPACTO_AR.format(abs).replace(/\u00a0/g, " ");
  return `${signo}$${texto}`;
}

export interface PayloadBalanceCaja {
  readonly total?: string | number | null;
  readonly por_medio?: Record<string, string | number> | null;
}

export function interpretarSaldoCaja(payload: PayloadBalanceCaja): ResultadoPillViva {
  let centavos = Number(payload.total);
  if (!Number.isFinite(centavos)) {
    const valores = Object.values(payload.por_medio ?? {});
    centavos = valores.reduce<number>((acc, v) => {
      const n = Number(v);
      return Number.isFinite(n) ? acc + n : acc;
    }, 0);
  }
  const redondeado = Math.round(centavos / 100);
  const pesos = redondeado === 0 ? 0 : redondeado;
  if (pesos === 0) {
    return { estado: "vacio", pillTexto: "$0", pillTono: "neutro" };
  }
  return {
    estado: "listo",
    pillTexto: formatearPesosCompacto(pesos),
    pillTono: pesos < 0 ? "peligro" : "exito",
  };
}

export interface PayloadResumenInicio {
  readonly stock_bajo?: number | null;
  readonly tickets_hoy?: number | null;
}

export function interpretarResumenInicio(payload: PayloadResumenInicio): {
  readonly productos: ResultadoPillViva;
  readonly reportes: ResultadoPillViva;
} {
  const stockBajoRaw = Number(payload.stock_bajo ?? 0);
  const stockBajo = Number.isFinite(stockBajoRaw) && stockBajoRaw > 0 ? Math.trunc(stockBajoRaw) : 0;
  const ticketsRaw = Number(payload.tickets_hoy ?? 0);
  const tickets = Number.isFinite(ticketsRaw) && ticketsRaw > 0 ? Math.trunc(ticketsRaw) : 0;

  return {
    productos:
      stockBajo > 0
        ? { estado: "listo", pillTexto: stockBajo === 1 ? "1 bajo" : `${stockBajo} bajos`, pillTono: "alerta" }
        : { estado: "vacio", pillTexto: "Stock OK", pillTono: "neutro" },
    reportes:
      tickets > 0
        ? { estado: "listo", pillTexto: `${tickets} hoy`, pillTono: "neutro" }
        : { estado: "vacio", pillTexto: "0 hoy", pillTono: "neutro" },
  };
}

export function redireccionTemporalPanel(url: URL, destinoBase: string): Response {
  const destino = url.search ? `${destinoBase}${url.search}` : destinoBase;
  return new Response(null, {
    status: 302,
    headers: {
      Location: destino,
      "Cache-Control": "no-store",
    },
  });
}
