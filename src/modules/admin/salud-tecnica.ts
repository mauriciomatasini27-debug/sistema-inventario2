import type { EventoOutboxConversion } from "../ventas/outbox-conversiones.js";

export const UMBRAL_WA_AMARILLO = 800;
export const UMBRAL_WA_ROJO = 1000;

export const ALERTAS_WA = ["normal", "amarilla", "roja"] as const;
export type AlertaConsumoWa = (typeof ALERTAS_WA)[number];

export const ORDENES_CONSUMO_WA = ["desc", "asc"] as const;
export type OrdenConsumoWa = (typeof ORDENES_CONSUMO_WA)[number];

export const ORIGENES_ERROR_SALUD = [
  "mercadopago_webhook",
  "meta_capi",
  "google_data_manager",
] as const;
export type OrigenErrorSalud = (typeof ORIGENES_ERROR_SALUD)[number];

export interface TenantSaludBasico {
  readonly id: string;
  readonly nombre: string | null;
  readonly slug: string | null;
  readonly plan: string;
  readonly estado: string;
}

export interface ErrorWebhookMp {
  readonly id: string;
  readonly clave: string;
  readonly preapprovalId: string | null;
  readonly tenantId: string | null;
  readonly estado: string;
  readonly detalle: string;
  readonly ocurridoEn: string;
}

export interface ConsumoWaComercio {
  readonly tenant_id: string;
  readonly nombre: string | null;
  readonly slug: string | null;
  readonly plan: string;
  readonly estado: string;
  readonly mensajes_mes: number;
  readonly alerta: AlertaConsumoWa;
}

export interface ErrorSaludTecnica {
  readonly id: string;
  readonly origen: OrigenErrorSalud;
  readonly tipo_evento: string;
  readonly referencia: string;
  readonly tenant_id: string | null;
  readonly estado: string;
  readonly intentos: number;
  readonly detalle: string;
  readonly reintentable: boolean;
  readonly evento_id: string | null;
  readonly ocurrido_en: string;
}

export interface ResumenSaludTecnicaAdmin {
  readonly mes: string;
  readonly umbrales: {
    readonly amarillo: number;
    readonly rojo: number;
  };
  readonly orden_consumo: OrdenConsumoWa;
  readonly resumen: {
    readonly comercios_con_consumo: number;
    readonly total_mensajes_mes: number;
    readonly alertas_amarillas: number;
    readonly alertas_rojas: number;
    readonly errores_recientes: number;
    readonly errores_reintentables: number;
  };
  readonly consumo_wa: readonly ConsumoWaComercio[];
  readonly errores: readonly ErrorSaludTecnica[];
}

export function clasificarAlertaWa(mensajes: number): AlertaConsumoWa {
  if (mensajes >= UMBRAL_WA_ROJO) return "roja";
  if (mensajes >= UMBRAL_WA_AMARILLO) return "amarilla";
  return "normal";
}

export function redactarDetalleError(
  mensaje: string | null | undefined,
  secretos: readonly string[] = [],
): string {
  if (!mensaje) return "";
  let limpio = mensaje
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/access_token=[^&\s]+/gi, "access_token=[REDACTED]")
    .replace(/x-signature=[^\s]+/gi, "x-signature=[REDACTED]")
    .replace(/\bv1=[A-Za-z0-9_-]+/gi, "v1=[REDACTED]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]")
    .replace(/\+\d{8,15}/g, "[REDACTED_TEL]");
  for (const secreto of secretos) {
    if (secreto && secreto.length >= 6) {
      limpio = limpio.split(secreto).join("[REDACTED]");
    }
  }
  return limpio.slice(0, 500);
}

const LIMITE_ERRORES_RECIENTES = 50;

export function calcularSaludTecnicaAdmin(input: {
  readonly mes: string;
  readonly tenants: readonly TenantSaludBasico[];
  readonly usoMensualWa: ReadonlyMap<string, number>;
  readonly erroresOutbox: readonly EventoOutboxConversion[];
  readonly erroresMp: readonly ErrorWebhookMp[];
  readonly ordenConsumo?: OrdenConsumoWa;
}): ResumenSaludTecnicaAdmin {
  const ordenConsumo: OrdenConsumoWa = input.ordenConsumo ?? "desc";
  const tenantPorId = new Map<string, TenantSaludBasico>();
  for (const t of input.tenants) {
    tenantPorId.set(t.id, t);
  }

  const consumoWa: ConsumoWaComercio[] = [];
  let totalMensajesMes = 0;
  let alertasAmarillas = 0;
  let alertasRojas = 0;

  for (const [tenantId, mensajesRaw] of input.usoMensualWa) {
    const mensajes = Math.max(0, Math.trunc(mensajesRaw));
    if (mensajes <= 0) continue;
    const t = tenantPorId.get(tenantId);
    const alerta = clasificarAlertaWa(mensajes);
    if (alerta === "amarilla") alertasAmarillas++;
    if (alerta === "roja") alertasRojas++;
    totalMensajesMes += mensajes;
    consumoWa.push({
      tenant_id: tenantId,
      nombre: t?.nombre ?? null,
      slug: t?.slug ?? null,
      plan: t?.plan ?? "basico",
      estado: t?.estado ?? "desconocido",
      mensajes_mes: mensajes,
      alerta,
    });
  }

  consumoWa.sort((a, b) => {
    const diff = ordenConsumo === "asc"
      ? a.mensajes_mes - b.mensajes_mes
      : b.mensajes_mes - a.mensajes_mes;
    return diff !== 0 ? diff : a.tenant_id.localeCompare(b.tenant_id);
  });

  const erroresUnificados: ErrorSaludTecnica[] = [];

  for (const ev of input.erroresOutbox) {
    if (ev.estado !== "error" && !(ev.estado === "pendiente" && ev.ultimoError)) continue;
    erroresUnificados.push({
      id: ev.id,
      origen: ev.destino,
      tipo_evento: ev.tipoEvento,
      referencia: ev.payload.preapprovalId,
      tenant_id: ev.payload.tenantId,
      estado: ev.estado,
      intentos: ev.intentos,
      detalle: redactarDetalleError(ev.ultimoError ?? "Error de despacho"),
      reintentable: true,
      evento_id: ev.id,
      ocurrido_en: ev.actualizadoEn,
    });
  }

  for (const err of input.erroresMp) {
    erroresUnificados.push({
      id: err.id,
      origen: "mercadopago_webhook",
      tipo_evento: err.estado,
      referencia: err.preapprovalId ?? err.clave,
      tenant_id: err.tenantId,
      estado: err.estado,
      intentos: 1,
      detalle: redactarDetalleError(err.detalle),
      reintentable: false,
      evento_id: null,
      ocurrido_en: err.ocurridoEn,
    });
  }

  erroresUnificados.sort((a, b) => b.ocurrido_en.localeCompare(a.ocurrido_en));
  const errores = erroresUnificados.slice(0, LIMITE_ERRORES_RECIENTES);
  const erroresReintentables = errores.filter((e) => e.reintentable).length;

  return {
    mes: input.mes,
    umbrales: {
      amarillo: UMBRAL_WA_AMARILLO,
      rojo: UMBRAL_WA_ROJO,
    },
    orden_consumo: ordenConsumo,
    resumen: {
      comercios_con_consumo: consumoWa.length,
      total_mensajes_mes: totalMensajesMes,
      alertas_amarillas: alertasAmarillas,
      alertas_rojas: alertasRojas,
      errores_recientes: errores.length,
      errores_reintentables: erroresReintentables,
    },
    consumo_wa: consumoWa,
    errores,
  };
}
