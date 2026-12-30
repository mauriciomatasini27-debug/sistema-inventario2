import { buscarNombreComercioControl } from "../../lib/control-db.js";
import { liberarReclamoEventoMp, reclamarEventoMp } from "../../lib/repos/mp-webhooks.js";
import { BaseNoDisponible } from "../../lib/server-db.js";
import {
  aplicarEstadoPreapprovalMp,
  listarPreapprovalsParaReconciliar,
  marcarAvisoRechazoEnviado,
  obtenerPreapprovalMpDeTenant,
  planIdDePreapproval,
  planIdDeReasonMp,
  type ResultadoEstadoCobroMp,
} from "../../lib/repos/planes.js";
import {
  obtenerProspectoPorId,
  obtenerProspectoPorPreapprovalId,
} from "../../lib/repos/prospectos.js";
import { control } from "../../lib/store.js";
import {
  notificarSuscripcionActiva as notificarSuscripcionActivaDefault,
  notificarSuscripcionMora as notificarSuscripcionMoraDefault,
  type DatosSuscripcionOperador,
} from "../../lib/notificador-operador.js";
import { notificarCobroRechazadoWa } from "./aviso-cobro-rechazado.js";
import {
  cancelarPreaprobacionMercadoPago as cancelarPreaprobacionMercadoPagoDefault,
} from "./cancelar-mp.js";
import {
  consultarPreapprovalMp,
  normalizarEstadoPreapprovalMp,
  type EstadoPreapprovalMp,
} from "./proveedor.js";
import {
  enviarBienvenidaActivacionWa,
  provisionarProspectoPorPreapproval,
} from "../ventas/provision-prospecto.js";
import { registrarConversionStartTrialMp } from "../ventas/registrar-conversion-mp.js";

export interface NotificadoresMp {
  readonly activar: typeof notificarSuscripcionActivaDefault;
  readonly mora: typeof notificarSuscripcionMoraDefault;
  readonly cancelarPreaprobacion: typeof cancelarPreaprobacionMercadoPagoDefault;
}

export function resolverNotificadoresMp(deps?: {
  readonly notificarSuscripcionActiva?: typeof notificarSuscripcionActivaDefault | undefined;
  readonly notificarSuscripcionMora?: typeof notificarSuscripcionMoraDefault | undefined;
  readonly cancelarPreaprobacion?: typeof cancelarPreaprobacionMercadoPagoDefault | undefined;
}): NotificadoresMp {
  return {
    activar: deps?.notificarSuscripcionActiva ?? notificarSuscripcionActivaDefault,
    mora: deps?.notificarSuscripcionMora ?? notificarSuscripcionMoraDefault,
    cancelarPreaprobacion: deps?.cancelarPreaprobacion ?? cancelarPreaprobacionMercadoPagoDefault,
  };
}

export function claveEventoMp(
  tipo: string,
  dataId: string,
  eventoId: string | null,
  estado: string | null,
): string {
  return eventoId ? `${tipo}:${eventoId}` : `${tipo}:${dataId}:${estado ?? "desconocido"}`;
}

export function formatearMontoMp(monto?: number | null, moneda?: string | null): string | undefined {
  if (typeof monto !== "number" || !Number.isFinite(monto) || monto <= 0) return undefined;
  const divisa = typeof moneda === "string" && moneda.trim() ? moneda.trim() : "ARS";
  return `${divisa} ${monto}`;
}

async function resolverNombreComercio(tenantId: string): Promise<string> {
  const enMemoria = control.tenants.get(tenantId)?.nombreComercio?.trim();
  if (enMemoria) return enMemoria;
  try {
    const enControl = await buscarNombreComercioControl(tenantId);
    if (enControl?.trim()) return enControl.trim();
  } catch {
    // best-effort: si control DB no responde, usar tenantId
  }
  return tenantId;
}

export async function notificarOperadorBestEffort(
  fn: (datos: DatosSuscripcionOperador) => Promise<unknown>,
  args: {
    readonly tenantId: string;
    readonly plan: string;
    readonly referencia: string;
    readonly monto?: string | undefined;
  },
): Promise<void> {
  try {
    const nombreComercio = await resolverNombreComercio(args.tenantId);
    await fn({
      tenantId: args.tenantId,
      nombreComercio,
      plan: args.plan,
      referencia: args.referencia,
      monto: args.monto,
      fechaIso: new Date().toISOString(),
    });
  } catch (error) {
    console.warn("[mp-webhook] error notificando al operador", {
      tenantId: args.tenantId,
      referencia: args.referencia,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function notificarSegunResultadoCobro(
  notificadores: NotificadoresMp,
  res: ResultadoEstadoCobroMp | null,
  referencia: string,
  monto?: string,
): Promise<void> {
  if (!res) return;
  const plan = res.planId ?? "desconocido";
  if (res.estadoCobro === "gracia" && !res.avisoRechazoYaEnviado) {
    const aviso = await notificarCobroRechazadoWa(res.tenantId);
    if (aviso.enviado) {
      marcarAvisoRechazoEnviado(res.tenantId);
    }
  } else if (res.estadoCobro === "mora" && res.anteriorEstadoCobro !== "mora") {
    await notificarOperadorBestEffort(notificadores.mora, {
      tenantId: res.tenantId,
      plan,
      referencia,
      monto,
    });
  } else if (res.estadoCobro === "activa" && res.anteriorEstadoCobro !== "activa") {
    await notificarOperadorBestEffort(notificadores.activar, {
      tenantId: res.tenantId,
      plan,
      referencia,
      monto,
    });
  }
}

export async function cancelarPreapprovalAnteriorBestEffort(
  cancelarFn: typeof cancelarPreaprobacionMercadoPagoDefault,
  args: {
    readonly tenantId: string;
    readonly preapprovalAnterior: string | null;
    readonly preapprovalNuevo: string;
  },
): Promise<void> {
  if (!args.preapprovalAnterior) return;
  try {
    const res = await cancelarFn({ preapprovalId: args.preapprovalAnterior });
    if (!res.ok) {
      console.warn("[mp-webhook] no se pudo cancelar preaprobación anterior", {
        tenantId: args.tenantId,
        preapprovalAnterior: args.preapprovalAnterior,
        preapprovalNuevo: args.preapprovalNuevo,
        motivo: res.motivo,
      });
    }
  } catch (error) {
    console.warn("[mp-webhook] error cancelando preaprobación anterior", {
      tenantId: args.tenantId,
      preapprovalAnterior: args.preapprovalAnterior,
      preapprovalNuevo: args.preapprovalNuevo,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export type ResultadoProcesarPreapprovalMp =
  | {
      readonly ok: false;
      readonly preapprovalId: string;
      readonly motivo: "sin_credenciales" | "red" | "http";
    }
  | {
      readonly ok: true;
      readonly preapprovalId: string;
      readonly estado: EstadoPreapprovalMp | "ignorado";
      readonly clave: string;
      readonly duplicado: boolean;
      readonly tenantId: string | null;
      readonly pasoAActiva: boolean;
    };

export async function procesarPreapprovalMp(args: {
  readonly preapprovalId: string;
  readonly eventoId?: string | null;
  readonly origenUrl: string;
  readonly notificadores?: NotificadoresMp;
  readonly fetchImpl?: typeof fetch;
}): Promise<ResultadoProcesarPreapprovalMp> {
  const notificadores = args.notificadores ?? resolverNotificadoresMp();
  const consulta = await consultarPreapprovalMp(args.preapprovalId, {
    ...(args.fetchImpl ? { fetchImpl: args.fetchImpl } : {}),
  });
  if (!consulta.ok) {
    return { ok: false, preapprovalId: args.preapprovalId, motivo: consulta.motivo };
  }
  const datos = consulta.datos;
  const estado = normalizarEstadoPreapprovalMp(datos.status);
  const refExterna =
    typeof datos.external_reference === "string" && datos.external_reference.trim()
      ? datos.external_reference.trim()
      : undefined;
  const planDetectado = (await planIdDePreapproval(args.preapprovalId)) ?? planIdDeReasonMp(datos.reason);
  const prospecto =
    (await obtenerProspectoPorPreapprovalId(args.preapprovalId)) ??
    (refExterna?.startsWith("prospecto:")
      ? await obtenerProspectoPorId(refExterna.slice("prospecto:".length))
      : null);

  if (prospecto && !prospecto.tenantId) {
    const clave = claveEventoMp("subscription_preapproval", args.preapprovalId, args.eventoId ?? null, estado);
    if (estado !== "authorized") {
      const nuevo = await reclamarEventoMp(clave, args.preapprovalId, estado ?? "desconocido", undefined);
      return {
        ok: true,
        preapprovalId: args.preapprovalId,
        estado: estado ?? "ignorado",
        clave,
        duplicado: !nuevo,
        tenantId: null,
        pasoAActiva: false,
      };
    }
    const planId = prospecto.planElegido ?? planDetectado ?? "basico";
    const prov = await provisionarProspectoPorPreapproval({
      prospecto,
      preapprovalId: args.preapprovalId,
      planId,
      origenUrl: new URL(args.origenUrl).origin,
    });
    const nuevo = await reclamarEventoMp(clave, args.preapprovalId, estado, prov.tenantId);
    if (!nuevo) {
      return {
        ok: true,
        preapprovalId: args.preapprovalId,
        estado,
        clave,
        duplicado: true,
        tenantId: prov.tenantId,
        pasoAActiva: false,
      };
    }
    try {
      await registrarConversionStartTrialMp({
        preapprovalId: args.preapprovalId,
        tenantId: prov.tenantId,
        prospecto,
        planId: prov.planId,
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) await liberarReclamoEventoMp(clave);
      throw e;
    }
    await enviarBienvenidaActivacionWa({
      prospecto,
      nombreComercio: prov.nombreComercio,
      planId: prov.planId,
      linkActivacion: prov.linkActivacion,
    });
    const monto = formatearMontoMp(
      datos.auto_recurring?.transaction_amount,
      datos.auto_recurring?.currency_id,
    );
    await notificarOperadorBestEffort(notificadores.activar, {
      tenantId: prov.tenantId,
      plan: prov.planId,
      referencia: args.preapprovalId,
      monto,
    });
    return {
      ok: true,
      preapprovalId: args.preapprovalId,
      estado,
      clave,
      duplicado: false,
      tenantId: prov.tenantId,
      pasoAActiva: true,
    };
  }

  const tenantId =
    prospecto?.tenantId ??
    (refExterna && !refExterna.startsWith("prospecto:") ? refExterna : undefined);
  const resultadoPreapproval = estado
    ? await aplicarEstadoPreapprovalMp({
        preapprovalId: args.preapprovalId,
        tenantId,
        planId: planDetectado,
        estado,
      })
    : { suscripcion: null, pasoAActiva: false, preapprovalAnterior: null };
  const tenantResuelto = resultadoPreapproval.suscripcion?.tenantId ?? tenantId ?? null;
  const clave = claveEventoMp("subscription_preapproval", args.preapprovalId, args.eventoId ?? null, estado);
  const nuevo = await reclamarEventoMp(clave, args.preapprovalId, estado ?? "desconocido", tenantId);
  if (!nuevo) {
    return {
      ok: true,
      preapprovalId: args.preapprovalId,
      estado: estado ?? "ignorado",
      clave,
      duplicado: true,
      tenantId: tenantResuelto,
      pasoAActiva: resultadoPreapproval.pasoAActiva,
    };
  }
  if (!estado) {
    return {
      ok: true,
      preapprovalId: args.preapprovalId,
      estado: "ignorado",
      clave,
      duplicado: false,
      tenantId: tenantResuelto,
      pasoAActiva: false,
    };
  }
  if (estado === "authorized") {
    try {
      await registrarConversionStartTrialMp({
        preapprovalId: args.preapprovalId,
        tenantId: tenantResuelto,
        prospecto,
        planId: resultadoPreapproval.suscripcion?.planId ?? planDetectado ?? null,
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) await liberarReclamoEventoMp(clave);
      throw e;
    }
    await cancelarPreapprovalAnteriorBestEffort(notificadores.cancelarPreaprobacion, {
      tenantId: tenantResuelto ?? "",
      preapprovalAnterior: resultadoPreapproval.preapprovalAnterior,
      preapprovalNuevo: args.preapprovalId,
    });
  }
  if (estado === "authorized" && resultadoPreapproval.pasoAActiva && resultadoPreapproval.suscripcion) {
    const monto = formatearMontoMp(
      datos.auto_recurring?.transaction_amount,
      datos.auto_recurring?.currency_id,
    );
    await notificarOperadorBestEffort(notificadores.activar, {
      tenantId: resultadoPreapproval.suscripcion.tenantId,
      plan: resultadoPreapproval.suscripcion.planId,
      referencia: args.preapprovalId,
      monto,
    });
  }
  return {
    ok: true,
    preapprovalId: args.preapprovalId,
    estado,
    clave,
    duplicado: false,
    tenantId: tenantResuelto,
    pasoAActiva: resultadoPreapproval.pasoAActiva,
  };
}

export interface FalloReconciliacionMp {
  readonly preapproval_id: string;
  readonly motivo: string;
}

export interface ResumenReconciliacionMp {
  readonly procesadas: number;
  readonly actualizadas: number;
  readonly sin_cambios: number;
  readonly fallos: FalloReconciliacionMp[];
}

export async function reconciliarPreapprovalsPendientesYGracia(args: {
  readonly origenUrl: string;
  readonly notificadores?: NotificadoresMp;
  readonly fetchImpl?: typeof fetch;
}): Promise<ResumenReconciliacionMp> {
  const pendientes = await listarPreapprovalsParaReconciliar();
  let actualizadas = 0;
  let sinCambios = 0;
  const fallos: FalloReconciliacionMp[] = [];

  for (const item of pendientes) {
    try {
      const r = await procesarPreapprovalMp({
        preapprovalId: item.preapprovalId,
        eventoId: null,
        origenUrl: args.origenUrl,
        ...(args.notificadores ? { notificadores: args.notificadores } : {}),
        ...(args.fetchImpl ? { fetchImpl: args.fetchImpl } : {}),
      });
      if (!r.ok) {
        fallos.push({ preapproval_id: item.preapprovalId, motivo: r.motivo });
        continue;
      }
      if (r.estado === "pending" || r.estado === "ignorado" || (r.duplicado && !r.pasoAActiva)) {
        sinCambios += 1;
      } else {
        actualizadas += 1;
      }
    } catch (error) {
      fallos.push({
        preapproval_id: item.preapprovalId,
        motivo: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    procesadas: pendientes.length,
    actualizadas,
    sin_cambios: sinCambios,
    fallos,
  };
}

export type ResultadoSincronizarTenantMp =
  | { readonly ok: false; readonly motivo: "sin_preapproval" | "sin_credenciales" | "red" | "http" }
  | {
      readonly ok: true;
      readonly preapprovalId: string;
      readonly estado: EstadoPreapprovalMp | "ignorado";
      readonly duplicado: boolean;
    };

export async function sincronizarPreapprovalTenant(args: {
  readonly tenantId: string;
  readonly origenUrl: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<ResultadoSincronizarTenantMp> {
  const preapprovalId = await obtenerPreapprovalMpDeTenant(args.tenantId);
  if (!preapprovalId) return { ok: false, motivo: "sin_preapproval" };
  const res = await procesarPreapprovalMp({
    preapprovalId,
    eventoId: null,
    origenUrl: args.origenUrl,
    ...(args.fetchImpl ? { fetchImpl: args.fetchImpl } : {}),
  });
  if (!res.ok) return { ok: false, motivo: res.motivo };
  return {
    ok: true,
    preapprovalId,
    estado: res.estado,
    duplicado: res.duplicado,
  };
}
