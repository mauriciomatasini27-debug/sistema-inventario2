import { CUPO_ASISTENTE_POR_DEFECTO } from "../modules/ia/asistente.js";
import type { EstadoCobroSuscripcion, OrigenSuscripcion } from "../db/schema-planes.js";
import {
  CUPO_TRIAL_ASISTENTE_IA,
  CUPO_TRIAL_WHATSAPP,
  type Catalogo,
  type Feature,
  type PlanEjemplo,
  type PlanId,
} from "../modules/planes/catalogo.js";
import { evaluarPrueba, type EstadoPrueba } from "../modules/planes/prueba.js";
import type { FechaAR } from "./fecha-ar.js";
import { textoError } from "./panel-modulos.js";
import {
  mensajePruebaActiva,
  resumenExtensionTrialPanel,
  type EstadoExtensionTrialApi,
  type ResumenExtensionTrialPanel,
} from "./trial-extension-panel.js";

export {
  mensajePruebaActiva,
  resumenExtensionTrialPanel,
  type EstadoExtensionTrialApi,
  type ResumenExtensionTrialPanel,
};

// DASH-S8 (PRD-DASH-01, ADR-0045): núcleo puro de la pantalla /panel/plan. Sin
// IO, sin red, sin reloj implícito. Traduce { plan activo, catálogo, uso del
// asistente del mes, hoy AR } a la vista que consumen la ruta y la página. El
// cupo efectivo del asistente usa la misma constante que crearAsistente para
// que el medidor y el bloqueo nunca discrepen.

// Orden de presentación de las features del plan (el del catálogo).
export const ORDEN_FEATURES: ReadonlyArray<Feature> = [
  "nucleo",
  "alertas_email",
  "bot_consulta",
  "alertas_whatsapp",
  "bot_rubro",
  "asistente_ia",
  "facturacion_arca",
];

export const ETIQUETAS_FEATURE: Readonly<Record<Feature, string>> = {
  nucleo: "Inventario, ventas y caja",
  alertas_email: "Alertas de stock por email",
  bot_consulta: "Consultas de stock por WhatsApp",
  alertas_whatsapp: "Alertas de stock por WhatsApp",
  bot_rubro: "Bot adaptado a tu rubro",
  asistente_ia: "Asistente IA",
  facturacion_arca: "Facturación ARCA",
};

// El cupo de WhatsApp del plan es el de la feature del bot: las consultas del
// mes salen de whatsapp_usage (contarConsultasBotDelMes). PLAN-S10 suma el
// mismo uso en usage_counters para admin y margen (P10-17).
export const FEATURE_WHATSAPP: Feature = "bot_consulta";

export interface FeatureVista {
  readonly clave: Feature;
  readonly etiqueta: string;
  readonly incluida: boolean;
}

export interface MedidorAsistente {
  readonly incluido: boolean;
  readonly usado: number;
  readonly cupo: number;
  readonly restante: number;
  readonly agotado: boolean;
  readonly porcentaje: number;
  readonly reinicia_el: FechaAR;
  readonly explicacion: string;
}

export interface MedidorWhatsapp {
  readonly incluido: boolean;
  readonly usado: number;
  readonly cupo: number | null;
  readonly restante: number | null;
  readonly sin_techo: boolean;
  readonly agotado: boolean;
  readonly porcentaje: number;
  readonly reinicia_el: FechaAR;
  readonly explicacion: string;
}

export interface PlanOtro {
  readonly id: PlanId;
  readonly nombre: string;
  readonly precio_mensual_ars: number;
}

export type { EstadoPrueba };

export interface AvisoPruebaPanel {
  readonly tipo: "activa" | "vencida";
  readonly mensaje: string;
  readonly ctaTexto: string;
  readonly href: "/panel/ajustes?seccion=plan";
}

export interface VistaPlan {
  readonly plan_id: PlanId | null;
  readonly nombre: string;
  readonly precio_mensual_ars: number | null;
  readonly es_catalogo_ejemplo: boolean;
  readonly features: ReadonlyArray<FeatureVista>;
  readonly asistente: MedidorAsistente;
  readonly whatsapp: MedidorWhatsapp;
  readonly renovacion: FechaAR | null;
  readonly otros_planes: ReadonlyArray<PlanOtro>;
  // PLAN-S4: cambio de plan programado a fin de período (null = sin cambio).
  readonly plan_programado: PlanId | null;
  readonly plan_programado_nombre: string | null;
  readonly fecha_cambio: FechaAR | null;
  readonly prueba: EstadoPrueba;
  readonly mp_init_point_pendiente?: string;
}

// Día 1 del mes siguiente al de `hoy`, en el calendario civil de Argentina.
// Argentina no tiene horario de verano: el mes AR sale del mes de la FechaAR.
function primerDiaMesSiguiente(hoy: FechaAR): FechaAR {
  const anio = Number(hoy.slice(0, 4));
  const mes = Number(hoy.slice(5, 7));
  const proximoAnio = mes === 12 ? anio + 1 : anio;
  const proximoMes = mes === 12 ? 1 : mes + 1;
  return `${proximoAnio}-${String(proximoMes).padStart(2, "0")}-01` as FechaAR;
}

function diaMesTexto(fecha: FechaAR): string {
  return `${Number(fecha.slice(8, 10))}/${Number(fecha.slice(5, 7))}`;
}

// Única fórmula del medidor del asistente: la usan /panel/plan, el GET del
// drawer y el error sin cupo del POST. Restante nunca negativo y agotado en
// usado >= cupo, con el mismo cupo efectivo que crearAsistente.
export function medidorAsistente(entrada: {
  readonly usado: number;
  readonly cupoDeclarado: number | null | undefined;
  readonly hoy: FechaAR;
  readonly incluido?: boolean;
  readonly explicacionExcluido?: string;
}): MedidorAsistente {
  const usado = Math.max(0, Math.floor(entrada.usado));
  const reinicia_el = primerDiaMesSiguiente(entrada.hoy);
  if (entrada.incluido === false) {
    return {
      incluido: false,
      usado,
      cupo: 0,
      restante: 0,
      agotado: false,
      porcentaje: 0,
      reinicia_el,
      explicacion: entrada.explicacionExcluido ?? "Sin plan activo, el asistente IA no está disponible.",
    };
  }
  const cupo = typeof entrada.cupoDeclarado === "number" ? entrada.cupoDeclarado : CUPO_ASISTENTE_POR_DEFECTO;
  const restante = Math.max(0, cupo - usado);
  const agotado = usado >= cupo;
  const porcentaje = cupo > 0 ? Math.min(100, Math.round((usado / cupo) * 100)) : 0;
  return {
    incluido: true,
    usado,
    cupo,
    restante,
    agotado,
    porcentaje,
    reinicia_el,
    explicacion: agotado ? `Llegaste al cupo del mes. Se reinicia el ${diaMesTexto(reinicia_el)}.` : "",
  };
}

function featureIncluida(plan: PlanEjemplo | null, clave: Feature): boolean {
  return plan !== null && plan.features[clave] === true && plan.cupos[clave] !== 0;
}

function medidorWhatsapp(plan: PlanEjemplo | null, mensajesMes: number, reinicia_el: FechaAR): MedidorWhatsapp {
  const usado = Math.max(0, Math.floor(mensajesMes));
  if (plan === null) {
    return {
      incluido: false,
      usado,
      cupo: null,
      restante: null,
      sin_techo: false,
      agotado: false,
      porcentaje: 0,
      reinicia_el,
      explicacion: "Sin plan activo, WhatsApp no está disponible.",
    };
  }
  if (!featureIncluida(plan, FEATURE_WHATSAPP)) {
    return {
      incluido: false,
      usado,
      cupo: null,
      restante: null,
      sin_techo: false,
      agotado: false,
      porcentaje: 0,
      reinicia_el,
      explicacion: `Tu plan ${plan.nombre} no incluye WhatsApp.`,
    };
  }
  const cupo = plan.cupos[FEATURE_WHATSAPP];
  if (cupo === null) {
    return {
      incluido: true,
      usado,
      cupo: null,
      restante: null,
      sin_techo: true,
      agotado: false,
      porcentaje: 0,
      reinicia_el,
      explicacion: `Tu plan ${plan.nombre} incluye WhatsApp sin techo definido este mes.`,
    };
  }
  const restante = Math.max(0, cupo - usado);
  const agotado = usado >= cupo;
  const porcentaje = cupo > 0 ? Math.min(100, Math.round((usado / cupo) * 100)) : 0;
  return {
    incluido: true,
    usado,
    cupo,
    restante,
    sin_techo: false,
    agotado,
    porcentaje,
    reinicia_el,
    explicacion: agotado ? `Llegaste al cupo de WhatsApp del mes. Se reinicia el ${diaMesTexto(reinicia_el)}.` : "",
  };
}

export function vistaPlan(entrada: {
  readonly planId: PlanId | null;
  readonly catalogo: Catalogo;
  readonly consultasAsistenteMes: number;
  readonly mensajesWhatsappMes?: number;
  readonly hoy: FechaAR;
  readonly renovacion?: FechaAR | null;
  readonly planProgramado?: PlanId | null;
  readonly fechaCambio?: FechaAR | null;
  readonly trialHasta?: string | Date | null;
  readonly esDemo?: boolean;
  readonly estadoCobro?: EstadoCobroSuscripcion | null;
  readonly tieneSuscripcionActiva?: boolean;
  readonly mpInitPointPendiente?: string | null;
}): VistaPlan {
  const plan =
    entrada.planId === null ? null : (entrada.catalogo.find((p) => p.id === entrada.planId) ?? null);
  const planProgramado = entrada.planProgramado ?? null;
  const fechaCambio = entrada.fechaCambio ?? null;
  const planProgramadoNombre =
    planProgramado === null ? null : (entrada.catalogo.find((p) => p.id === planProgramado)?.nombre ?? null);
  const usado = Math.max(0, Math.floor(entrada.consultasAsistenteMes));
  const reinicia_el = primerDiaMesSiguiente(entrada.hoy);
  const renovacion = entrada.renovacion ?? null;
  const prueba = estadoPrueba({
    esDemo: entrada.esDemo,
    trialHasta: entrada.trialHasta ?? null,
    ...(entrada.estadoCobro !== undefined
      ? { estadoCobro: entrada.estadoCobro }
      : { tieneSuscripcionActiva: entrada.tieneSuscripcionActiva ?? plan !== null }),
    hoy: entrada.hoy,
  });
  const mpInitPointPendiente =
    typeof entrada.mpInitPointPendiente === "string" && entrada.mpInitPointPendiente.trim().length > 0
      ? entrada.mpInitPointPendiente.trim()
      : null;
  const enPrueba = entrada.estadoCobro === "prueba";
  const pruebaActivaConPlus = enPrueba && !prueba.prueba_vencida && plan !== null;
  const arcaBloqueada =
    entrada.estadoCobro !== undefined &&
    entrada.estadoCobro !== "activa" &&
    entrada.estadoCobro !== "gracia";
  const planEfectivo: PlanEjemplo | null = pruebaActivaConPlus
    ? {
        ...plan,
        features: {
          ...plan.features,
          bot_consulta: true,
          alertas_whatsapp: true,
          bot_rubro: true,
          asistente_ia: true,
          facturacion_arca: false,
        },
        cupos: {
          ...plan.cupos,
          bot_consulta: CUPO_TRIAL_WHATSAPP,
          asistente_ia: CUPO_TRIAL_ASISTENTE_IA,
        },
      }
    : plan !== null && arcaBloqueada
      ? {
          ...plan,
          features: { ...plan.features, facturacion_arca: false },
        }
      : plan;
  const whatsapp = medidorWhatsapp(planEfectivo, entrada.mensajesWhatsappMes ?? 0, reinicia_el);
  const otros_planes: PlanOtro[] = entrada.catalogo
    .filter((p) => p.id !== "pro" && (enPrueba || p.id !== plan?.id))
    .map((p) => ({ id: p.id, nombre: p.nombre, precio_mensual_ars: p.precioMensualArs }));
  const features: FeatureVista[] = ORDEN_FEATURES.map((clave) => ({
    clave,
    etiqueta: ETIQUETAS_FEATURE[clave],
    incluida: featureIncluida(planEfectivo, clave),
  }));

  if (planEfectivo === null || !featureIncluida(planEfectivo, "asistente_ia")) {
    return {
      plan_id: plan?.id ?? null,
      nombre: plan?.nombre ?? "Sin plan activo",
      precio_mensual_ars: plan?.precioMensualArs ?? null,
      es_catalogo_ejemplo: plan?.ejemplo === true,
      features,
      asistente: medidorAsistente({
        usado,
        cupoDeclarado: null,
        hoy: entrada.hoy,
        incluido: false,
        explicacionExcluido:
          plan === null
            ? "Sin plan activo, el asistente IA no está disponible."
            : `Tu plan ${plan.nombre} no incluye el asistente IA.`,
      }),
      whatsapp,
      renovacion,
      otros_planes,
      plan_programado: planProgramado,
      plan_programado_nombre: planProgramadoNombre,
      fecha_cambio: fechaCambio,
      prueba,
      ...(mpInitPointPendiente ? { mp_init_point_pendiente: mpInitPointPendiente } : {}),
    };
  }

  return {
    plan_id: planEfectivo.id,
    nombre: planEfectivo.nombre,
    precio_mensual_ars: planEfectivo.precioMensualArs,
    es_catalogo_ejemplo: planEfectivo.ejemplo === true,
    features,
    asistente: medidorAsistente({
      usado,
      cupoDeclarado: planEfectivo.cupos.asistente_ia,
      hoy: entrada.hoy,
    }),
    whatsapp,
    renovacion,
    otros_planes,
    plan_programado: planProgramado,
    plan_programado_nombre: planProgramadoNombre,
    fecha_cambio: fechaCambio,
    prueba,
    ...(mpInitPointPendiente ? { mp_init_point_pendiente: mpInitPointPendiente } : {}),
  };
}

const FORMATO_ARS = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0,
});

export function formatearPrecioArs(pesos: number): string {
  const valor = Number.isFinite(pesos) ? pesos : 0;
  return FORMATO_ARS.format(valor).replace(/[\u00a0\u202f]/g, " ");
}

export interface AccionPlanDestino {
  readonly tipo: "suscribir" | "cambiar";
  readonly etiqueta: string;
}

export function accionPlanDestino(entrada: {
  readonly planActualId: PlanId | null;
  readonly precioActualArs: number | null;
  readonly destino: PlanOtro;
  readonly enPrueba?: boolean | undefined;
}): AccionPlanDestino {
  const precio = `${formatearPrecioArs(entrada.destino.precio_mensual_ars)}/mes`;
  if (
    entrada.enPrueba ||
    entrada.planActualId === null ||
    entrada.precioActualArs === null ||
    entrada.destino.id === entrada.planActualId
  ) {
    return { tipo: "suscribir", etiqueta: `Suscribirse a ${entrada.destino.nombre} (${precio})` };
  }
  if (entrada.destino.precio_mensual_ars > entrada.precioActualArs) {
    return { tipo: "suscribir", etiqueta: `Subir a ${entrada.destino.nombre} (${precio})` };
  }
  return { tipo: "cambiar", etiqueta: `Cambiar a ${entrada.destino.nombre} (${precio})` };
}

const MENSAJES_ERROR_SUSCRIPCION: Readonly<Record<string, string>> = {
  mp_sin_credenciales: "Mercado Pago no está configurado en este momento. Probá más tarde.",
  mp_no_disponible: "No pudimos conectar con Mercado Pago. Probá de nuevo en un rato.",
  base_no_disponible: "La base de datos no responde. Probá de nuevo en un rato.",
};

export function mensajeErrorSuscripcionMp(error: unknown, status: number): string {
  if (typeof error === "string" && error in MENSAJES_ERROR_SUSCRIPCION) {
    return MENSAJES_ERROR_SUSCRIPCION[error]!;
  }
  return textoError(error, status);
}

const HOST_CHECKOUT_MP = /(^|\.)mercadopago\.com(\.[a-z]{2})?$/i;

export function esUrlCheckoutMpValida(url: unknown): url is string {
  if (typeof url !== "string" || url.length === 0) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && HOST_CHECKOUT_MP.test(parsed.hostname);
  } catch {
    return false;
  }
}

export interface EnlaceErrorPlan {
  readonly href: "/panel/ajustes?seccion=usuarios";
  readonly texto: string;
}

export interface ErrorCambioPlan {
  readonly mensaje: string;
  readonly enlace?: EnlaceErrorPlan;
}

export function errorCambioPlan(cuerpo: Record<string, unknown>, status: number): ErrorCambioPlan {
  if (status === 409 && cuerpo.error === "empleados_activos") {
    const mensaje =
      typeof cuerpo.message === "string" && cuerpo.message.trim().length > 0
        ? cuerpo.message
        : "Quitá a tus empleados activos desde Panel empleados antes de pasar al Plan Básico.";
    return {
      mensaje,
      enlace: { href: "/panel/ajustes?seccion=usuarios", texto: "Ir a Panel empleados" },
    };
  }
  if (status === 409 && cuerpo.error === "requiere_cobro") {
    return { mensaje: "Subir de plan necesita el cobro, que todavía no está disponible." };
  }
  if (typeof cuerpo.error === "string" && cuerpo.error in MENSAJES_ERROR_SUSCRIPCION) {
    return { mensaje: MENSAJES_ERROR_SUSCRIPCION[cuerpo.error]! };
  }
  return { mensaje: textoError(cuerpo.error, status) };
}

export type TipoRetornoMp = "confirmando" | "pendiente" | "error";

export interface EstadoRetornoMp {
  readonly tipo: TipoRetornoMp;
  readonly preapprovalId: string | null;
  readonly mensaje: string;
}

const CLASIFICACION_STATUS_MP: Readonly<Record<string, TipoRetornoMp>> = {
  authorized: "confirmando",
  approved: "confirmando",
  active: "confirmando",
  pending: "pendiente",
  in_process: "pendiente",
  paused: "pendiente",
  cancelled: "error",
  rejected: "error",
  failure: "error",
  error: "error",
};

const MENSAJES_RETORNO_MP: Readonly<Record<TipoRetornoMp, string>> = {
  confirmando:
    "Recibimos tu suscripción de Mercado Pago. Estamos actualizando tu plan; si todavía no lo ves, recargá en unos segundos.",
  pendiente:
    "Tu pago quedó pendiente de confirmación en Mercado Pago. Cuando se acredite, tu plan se actualizará automáticamente.",
  error: "No se completó la suscripción en Mercado Pago. Podés intentarlo de nuevo cuando quieras.",
};

export function estadoRetornoMp(search: string): EstadoRetornoMp | null {
  const params = new URLSearchParams(search);
  const rawPreapproval = params.get("preapproval_id")?.trim() ?? "";
  const preapprovalId = rawPreapproval.length > 0 ? rawPreapproval : null;
  const rawStatus = params.get("status")?.trim().toLowerCase() ?? "";
  if (!preapprovalId && !rawStatus) return null;
  const tipo: TipoRetornoMp = rawStatus
    ? (CLASIFICACION_STATUS_MP[rawStatus] ?? "confirmando")
    : "confirmando";
  return {
    tipo,
    preapprovalId,
    mensaje: MENSAJES_RETORNO_MP[tipo],
  };
}

export function estadoPrueba(entrada: {
  readonly esDemo?: boolean | undefined;
  readonly trialHasta: string | Date | null | undefined;
  readonly estadoCobro?: EstadoCobroSuscripcion | null | undefined;
  readonly origen?: OrigenSuscripcion | null | undefined;
  readonly tieneSuscripcionActiva?: boolean | undefined;
  readonly hoy: FechaAR;
}): EstadoPrueba {
  let estadoCobro: EstadoCobroSuscripcion | null;
  if (entrada.estadoCobro !== undefined) {
    estadoCobro = entrada.estadoCobro;
  } else {
    estadoCobro = entrada.tieneSuscripcionActiva ? "activa" : null;
  }
  return evaluarPrueba({
    esDemo: entrada.esDemo,
    trialHasta: entrada.trialHasta,
    estadoCobro,
    origen: entrada.origen,
    hoy: entrada.hoy,
  });
}

export function avisoPruebaPanel(prueba: EstadoPrueba): AvisoPruebaPanel | null {
  if (prueba.en_prueba) {
    const mensaje = mensajePruebaActiva(prueba.dias_restantes ?? 0);
    return {
      tipo: "activa",
      mensaje,
      ctaTexto: "Suscribirme con Mercado Pago",
      href: "/panel/ajustes?seccion=plan",
    };
  }
  if (prueba.prueba_vencida) {
    return {
      tipo: "vencida",
      mensaje:
        "Tu prueba gratis venció. Tus datos siguen intactos: elegí un plan y pagá con Mercado Pago para continuar.",
      ctaTexto: "Elegir plan y pagar",
      href: "/panel/ajustes?seccion=plan",
    };
  }
  return null;
}
