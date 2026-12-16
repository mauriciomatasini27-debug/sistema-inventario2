import type { APIRoute } from "astro";
import { z } from "zod";
import { buscarNombreComercioControl } from "../../../../lib/control-db.js";
import {
  notificarSuscripcionActiva as notificarSuscripcionActivaDefault,
  notificarSuscripcionMora as notificarSuscripcionMoraDefault,
  type DatosSuscripcionOperador,
} from "../../../../lib/notificador-operador.js";
import { leerVarEntorno } from "../../../../lib/env.js";
import { BaseNoDisponible } from "../../../../lib/server-db.js";
import { control } from "../../../../lib/store.js";
import {
  dataIdDesdeCuerpoMp,
  permiteBypassTestMpWebhook,
  verificarFirmaMpWebhook,
} from "../../../../lib/mp-webhook-firma.js";
import { reclamarEventoMp } from "../../../../lib/repos/mp-webhooks.js";
import {
  aplicarEstadoPreapprovalMp,
  marcarAvisoRechazoEnviado,
  planIdDePreapproval,
  planIdDeReasonMp,
  registrarCobroMpPorPreapproval,
  registrarEstadoCobroMp,
  tenantIdDePreapproval,
  type ResultadoEstadoCobroMp,
} from "../../../../lib/repos/planes.js";
import {
  obtenerProspectoPorId,
  obtenerProspectoPorPreapprovalId,
} from "../../../../lib/repos/prospectos.js";
import {
  enviarBienvenidaActivacionWa,
  provisionarProspectoPorPreapproval,
} from "../../../../modules/ventas/provision-prospecto.js";
import {
  cancelarPreaprobacionMercadoPago as cancelarPreaprobacionMercadoPagoDefault,
} from "../../../../modules/planes/cancelar-mp.js";
import {
  consultarPagoAutorizadoMp,
  consultarPagoMp,
  consultarPreapprovalMp,
  motivoRechazoPagoMp,
  normalizarEstadoPagoMp,
  normalizarEstadoPreapprovalMp,
} from "../../../../modules/planes/proveedor.js";
import { notificarCobroRechazadoWa } from "../../../../modules/planes/aviso-cobro-rechazado.js";
import { reactivarTenantDeMora } from "../../../../modules/planes/estado-mora-tenant.js";

export const prerender = false;

export interface DepsPostMpWebhook {
  readonly notificarSuscripcionActiva?: typeof notificarSuscripcionActivaDefault | undefined;
  readonly notificarSuscripcionMora?: typeof notificarSuscripcionMoraDefault | undefined;
  readonly cancelarPreaprobacion?: typeof cancelarPreaprobacionMercadoPagoDefault | undefined;
}

interface NotificadoresMpWebhook {
  readonly activar: typeof notificarSuscripcionActivaDefault;
  readonly mora: typeof notificarSuscripcionMoraDefault;
  readonly cancelarPreaprobacion: typeof cancelarPreaprobacionMercadoPagoDefault;
}

// POST /api/billing/webhooks/mercadopago — CH-S4 / P1-80 / P1-91.
// Firma Mercado Pago (x-signature + x-request-id + data.id) antes de tocar DB.
// Sin MP_WEBHOOK_SECRET: solo con MP_WEBHOOK_ALLOW_TEST=1, x-test:true y NODE_ENV !== production.
// Contrato real: el body trae type + data.id; el estado se consulta a MP y se
// persiste en subscriptions. El payload interno {preapproval_id, estado}
// sigue aceptándose para los tests y el corte anterior.

const esquemaCuerpo = z.object({
  preapproval_id: z.string().min(1).max(128),
  estado: z.enum(["activo", "gracia", "suspendido"]),
  occurred_at: z.string().datetime().optional(),
  data: z.object({ id: z.string().min(1).max(256) }).optional(),
});

const TOPICOS_CONSULTA = new Set([
  "subscription_preapproval",
  "subscription_authorized_payment",
  "payment",
]);

function tipoDesdeCuerpoMp(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const tipo = (body as { type?: unknown }).type;
  return typeof tipo === "string" && tipo.trim() ? tipo.trim() : null;
}

function idDesdeCuerpoMp(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const data = (body as { data?: unknown }).data;
  if (!data || typeof data !== "object") return null;
  const id = (data as { id?: unknown }).id;
  if (typeof id === "string" && id.trim()) return id.trim();
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

function idEventoDesdeCuerpoMp(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const id = (body as { id?: unknown }).id;
  if (typeof id === "string" && id.trim()) return id.trim();
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

// P1-91: MP reintenta el mismo aviso (mismo id) y manda avisos distintos para el mismo
// preapproval (authorized, paused, cancelled): la clave lleva el id del aviso.
function claveEventoMp(tipo: string, dataId: string, eventoId: string | null, estado: string | null): string {
  return eventoId ? `${tipo}:${eventoId}` : `${tipo}:${dataId}:${estado ?? "desconocido"}`;
}

function respuestaMpNoDisponible(motivo: "sin_credenciales" | "red" | "http"): Response {
  const status = motivo === "sin_credenciales" ? 503 : 502;
  return Response.json({ error: "mp_no_disponible", motivo }, { status });
}

function formatearMontoMp(monto?: number | null, moneda?: string | null): string | undefined {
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

async function notificarOperadorBestEffort(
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

async function notificarSegunResultadoCobro(
  notificadores: NotificadoresMpWebhook,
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

async function cancelarPreapprovalAnteriorBestEffort(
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

async function procesarPreapproval(
  preapprovalId: string,
  eventoId: string | null,
  notificadores: NotificadoresMpWebhook,
  requestUrl: string,
): Promise<Response> {
  const consulta = await consultarPreapprovalMp(preapprovalId);
  if (!consulta.ok) return respuestaMpNoDisponible(consulta.motivo);
  const datos = consulta.datos;
  const estado = normalizarEstadoPreapprovalMp(datos.status);
  const refExterna =
    typeof datos.external_reference === "string" && datos.external_reference.trim()
      ? datos.external_reference.trim()
      : undefined;
  const planDetectado = (await planIdDePreapproval(preapprovalId)) ?? planIdDeReasonMp(datos.reason);
  const prospecto =
    (await obtenerProspectoPorPreapprovalId(preapprovalId)) ??
    (refExterna?.startsWith("prospecto:")
      ? await obtenerProspectoPorId(refExterna.slice("prospecto:".length))
      : null);

  if (prospecto && !prospecto.tenantId) {
    const clave = claveEventoMp("subscription_preapproval", preapprovalId, eventoId, estado);
    if (estado !== "authorized") {
      const nuevo = await reclamarEventoMp(clave, preapprovalId, estado ?? "desconocido", undefined);
      if (!nuevo) return Response.json({ duplicado: true, key: clave }, { status: 200 });
      return Response.json({ tipo: "subscription_preapproval", id: preapprovalId, estado: estado ?? "ignorado" });
    }
    const planId = prospecto.planElegido ?? planDetectado ?? "basico";
    const prov = await provisionarProspectoPorPreapproval({
      prospecto,
      preapprovalId,
      planId,
      origenUrl: new URL(requestUrl).origin,
    });
    const nuevo = await reclamarEventoMp(clave, preapprovalId, estado, prov.tenantId);
    if (!nuevo) return Response.json({ duplicado: true, key: clave }, { status: 200 });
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
      referencia: preapprovalId,
      monto,
    });
    return Response.json({ tipo: "subscription_preapproval", id: preapprovalId, estado });
  }

  const tenantId =
    prospecto?.tenantId ??
    (refExterna && !refExterna.startsWith("prospecto:") ? refExterna : undefined);
  // P1-91: el estado se aplica antes del reclamo: si la base falla, el evento no
  // queda marcado y MP puede reintentarlo. Las escrituras son idempotentes.
  const resultadoPreapproval = estado
    ? await aplicarEstadoPreapprovalMp({
        preapprovalId,
        tenantId,
        planId: planDetectado,
        estado,
      })
    : { suscripcion: null, pasoAActiva: false, preapprovalAnterior: null };
  const clave = claveEventoMp("subscription_preapproval", preapprovalId, eventoId, estado);
  const nuevo = await reclamarEventoMp(clave, preapprovalId, estado ?? "desconocido", tenantId);
  if (!nuevo) return Response.json({ duplicado: true, key: clave }, { status: 200 });
  if (!estado) {
    return Response.json({ tipo: "subscription_preapproval", id: preapprovalId, estado: "ignorado" });
  }
  if (estado === "authorized") {
    await cancelarPreapprovalAnteriorBestEffort(notificadores.cancelarPreaprobacion, {
      tenantId: resultadoPreapproval.suscripcion?.tenantId ?? tenantId ?? "",
      preapprovalAnterior: resultadoPreapproval.preapprovalAnterior,
      preapprovalNuevo: preapprovalId,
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
      referencia: preapprovalId,
      monto,
    });
  }
  return Response.json({ tipo: "subscription_preapproval", id: preapprovalId, estado });
}

async function procesarPagoAprobadoMp(args: {
  readonly preapprovalId: string;
  readonly tenantId: string | undefined;
}): Promise<{
  readonly resultadoCobro: ResultadoEstadoCobroMp | null;
  readonly preapprovalAnterior: string | null;
  readonly tenantResuelto: string;
}> {
  let preapprovalAnterior: string | null = null;
  let tenantResuelto = args.tenantId ?? "";
  const planId = await planIdDePreapproval(args.preapprovalId);
  if (planId) {
    const resPre = await aplicarEstadoPreapprovalMp({
      preapprovalId: args.preapprovalId,
      tenantId: args.tenantId,
      planId,
      estado: "authorized",
    });
    preapprovalAnterior = resPre.preapprovalAnterior;
    tenantResuelto = resPre.suscripcion?.tenantId ?? tenantResuelto;
  }
  const resultadoCobro = await registrarCobroMpPorPreapproval({
    preapprovalId: args.preapprovalId,
    estado: "activo",
  });
  if (resultadoCobro?.estadoCobro === "activa") {
    await reactivarTenantDeMora(resultadoCobro.tenantId, resultadoCobro.anteriorEstadoCobro);
  }
  return { resultadoCobro, preapprovalAnterior, tenantResuelto };
}

async function procesarPagoAutorizado(
  pagoId: string,
  eventoId: string | null,
  notificadores: NotificadoresMpWebhook,
): Promise<Response> {
  const consulta = await consultarPagoAutorizadoMp(pagoId);
  if (!consulta.ok) return respuestaMpNoDisponible(consulta.motivo);
  const preapprovalId =
    typeof consulta.datos.preapproval_id === "string" ? consulta.datos.preapproval_id : "";
  const estado = normalizarEstadoPagoMp(consulta.datos);
  const clave = claveEventoMp("subscription_authorized_payment", pagoId, eventoId, estado);
  const tenantId = preapprovalId ? await tenantIdDePreapproval(preapprovalId) : undefined;
  let resultadoCobro: ResultadoEstadoCobroMp | null = null;
  let preapprovalAnterior: string | null = null;
  let tenantResuelto = tenantId ?? "";
  if (preapprovalId && estado === "rechazado") {
    resultadoCobro = await registrarCobroMpPorPreapproval({
      preapprovalId,
      estado: "gracia",
      motivoRechazo: motivoRechazoPagoMp(consulta.datos),
    });
  } else if (preapprovalId && estado === "aprobado") {
    const aprobado = await procesarPagoAprobadoMp({ preapprovalId, tenantId });
    resultadoCobro = aprobado.resultadoCobro;
    preapprovalAnterior = aprobado.preapprovalAnterior;
    tenantResuelto = aprobado.tenantResuelto;
  }
  const nuevo = await reclamarEventoMp(
    clave,
    preapprovalId || pagoId,
    estado ?? "desconocido",
    tenantId,
  );
  if (!nuevo) return Response.json({ duplicado: true, key: clave }, { status: 200 });
  await cancelarPreapprovalAnteriorBestEffort(notificadores.cancelarPreaprobacion, {
    tenantId: tenantResuelto,
    preapprovalAnterior,
    preapprovalNuevo: preapprovalId,
  });
  const monto = formatearMontoMp(
    consulta.datos.payment?.transaction_amount ?? consulta.datos.transaction_amount,
    consulta.datos.payment?.currency_id ?? consulta.datos.currency_id,
  );
  await notificarSegunResultadoCobro(notificadores, resultadoCobro, preapprovalId || pagoId, monto);
  return Response.json({ tipo: "subscription_authorized_payment", id: pagoId, estado });
}

async function procesarPago(
  pagoId: string,
  eventoId: string | null,
  notificadores: NotificadoresMpWebhook,
): Promise<Response> {
  const consulta = await consultarPagoMp(pagoId);
  if (!consulta.ok) return respuestaMpNoDisponible(consulta.motivo);
  const preapprovalId =
    typeof consulta.datos.preapproval_id === "string" ? consulta.datos.preapproval_id : "";
  const estado = normalizarEstadoPagoMp(consulta.datos);
  const clave = claveEventoMp("payment", pagoId, eventoId, estado);
  const tenantId = preapprovalId ? await tenantIdDePreapproval(preapprovalId) : undefined;
  const nuevo = await reclamarEventoMp(
    clave,
    preapprovalId || pagoId,
    estado ?? "desconocido",
    tenantId,
  );
  if (!nuevo) return Response.json({ duplicado: true, key: clave }, { status: 200 });
  let resultadoCobro: ResultadoEstadoCobroMp | null = null;
  if (preapprovalId && estado === "rechazado") {
    resultadoCobro = await registrarCobroMpPorPreapproval({
      preapprovalId,
      estado: "gracia",
      motivoRechazo: motivoRechazoPagoMp(consulta.datos),
    });
  } else if (preapprovalId && estado === "aprobado") {
    const aprobado = await procesarPagoAprobadoMp({ preapprovalId, tenantId });
    resultadoCobro = aprobado.resultadoCobro;
    await cancelarPreapprovalAnteriorBestEffort(notificadores.cancelarPreaprobacion, {
      tenantId: aprobado.tenantResuelto,
      preapprovalAnterior: aprobado.preapprovalAnterior,
      preapprovalNuevo: preapprovalId,
    });
  }
  const monto = formatearMontoMp(consulta.datos.transaction_amount, consulta.datos.currency_id);
  await notificarSegunResultadoCobro(notificadores, resultadoCobro, preapprovalId || pagoId, monto);
  return Response.json({ tipo: "payment", id: pagoId, estado });
}

async function procesarEventoMp(
  tipo: string,
  dataId: string,
  eventoId: string | null,
  notificadores: NotificadoresMpWebhook,
  requestUrl: string,
): Promise<Response> {
  if (!TOPICOS_CONSULTA.has(tipo)) return Response.json({ ignorado: true, tipo });
  if (!dataId) return Response.json({ error: "data.id requerido" }, { status: 422 });
  try {
    if (tipo === "subscription_preapproval") {
      return await procesarPreapproval(dataId, eventoId, notificadores, requestUrl);
    }
    if (tipo === "subscription_authorized_payment") {
      return await procesarPagoAutorizado(dataId, eventoId, notificadores);
    }
    return await procesarPago(dataId, eventoId, notificadores);
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return Response.json({ error: "base_no_disponible" }, { status: 503 });
    }
    throw e;
  }
}

export function crearPostMpWebhook(deps?: DepsPostMpWebhook): APIRoute {
  const notificadores: NotificadoresMpWebhook = {
    activar: deps?.notificarSuscripcionActiva ?? notificarSuscripcionActivaDefault,
    mora: deps?.notificarSuscripcionMora ?? notificarSuscripcionMoraDefault,
    cancelarPreaprobacion: deps?.cancelarPreaprobacion ?? cancelarPreaprobacionMercadoPagoDefault,
  };
  return async ({ request, url }) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "json invalido" }, { status: 422 });
    }

    const secreto = leerVarEntorno("MP_WEBHOOK_SECRET");
    const esTest = request.headers.get("x-test") === "true";
    const bypassSinFirma = !secreto && permiteBypassTestMpWebhook() && esTest;
    const dataId =
      url.searchParams.get("data.id") ?? idDesdeCuerpoMp(body) ?? dataIdDesdeCuerpoMp(body);

    if (!secreto && !bypassSinFirma) {
      return Response.json({ error: "sin secreto configurado" }, { status: 401 });
    }
    if (secreto) {
      const verificacion = verificarFirmaMpWebhook({
        xSignature: request.headers.get("x-signature"),
        xRequestId: request.headers.get("x-request-id"),
        dataId,
        secreto,
      });
      if (!verificacion.ok) {
        const error =
          verificacion.codigo === "ts_viejo"
            ? "firma expirada"
            : verificacion.codigo === "firma_ausente"
              ? "firma ausente"
              : verificacion.codigo === "sin_secreto"
                ? "sin secreto configurado"
                : "firma inválida";
        return Response.json({ error }, { status: 401 });
      }
    }

    const tipo = url.searchParams.get("type") ?? tipoDesdeCuerpoMp(body);
    if (tipo) return procesarEventoMp(tipo, dataId ?? "", idEventoDesdeCuerpoMp(body), notificadores, request.url);

    const parsed = esquemaCuerpo.safeParse(body);
    if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });

    const k = `${parsed.data.preapproval_id}:${parsed.data.estado}`;
    let resultadoCobro: ResultadoEstadoCobroMp | null = null;
    try {
      const nuevo = await reclamarEventoMp(k, parsed.data.preapproval_id, parsed.data.estado);
      if (!nuevo) return Response.json({ error: "duplicado", key: k }, { status: 409 });
      resultadoCobro = await registrarEstadoCobroMp({
        preapprovalId: parsed.data.preapproval_id,
        estado: parsed.data.estado,
        occurredAt: parsed.data.occurred_at,
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
      throw e;
    }
    await notificarSegunResultadoCobro(notificadores, resultadoCobro, parsed.data.preapproval_id);
    return Response.json({ preapproval_id: parsed.data.preapproval_id, estado: parsed.data.estado }, { status: 201 });
  };
}

export const POST: APIRoute = crearPostMpWebhook();
