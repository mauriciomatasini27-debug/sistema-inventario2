import type { APIRoute } from "astro";
import { z } from "zod";
import {
  notificarSuscripcionActiva as notificarSuscripcionActivaDefault,
  notificarSuscripcionMora as notificarSuscripcionMoraDefault,
} from "../../../../lib/notificador-operador.js";
import { leerVarEntorno } from "../../../../lib/env.js";
import { BaseNoDisponible } from "../../../../lib/server-db.js";
import {
  dataIdDesdeCuerpoMp,
  permiteBypassTestMpWebhook,
  verificarFirmaMpWebhook,
} from "../../../../lib/mp-webhook-firma.js";
import { persistirAsientoAdmin } from "../../../../lib/admin-db.js";
import { adminStore } from "../../../../lib/admin-store.js";
import { asentar_cobro } from "../../../../modules/admin/ledger.js";
import { liberarReclamoEventoMp, reclamarEventoMp, registrarErrorWebhookMp } from "../../../../lib/repos/mp-webhooks.js";
import {
  aplicarEstadoPreapprovalMp,
  planIdDePreapproval,
  registrarCobroMpPorPreapproval,
  registrarEstadoCobroMp,
  tenantIdDePreapproval,
  type ResultadoEstadoCobroMp,
} from "../../../../lib/repos/planes.js";
import {
  cancelarPreaprobacionMercadoPago as cancelarPreaprobacionMercadoPagoDefault,
} from "../../../../modules/planes/cancelar-mp.js";
import {
  consultarPagoAutorizadoMp,
  consultarPagoMp,
  motivoRechazoPagoMp,
  normalizarEstadoPagoMp,
} from "../../../../modules/planes/proveedor.js";
import { reactivarTenantDeMora } from "../../../../modules/planes/estado-mora-tenant.js";
import { registrarConversionPrimerCobroMp } from "../../../../modules/ventas/registrar-conversion-mp.js";
import {
  cancelarPreapprovalAnteriorBestEffort,
  claveEventoMp,
  formatearMontoMp,
  notificarSegunResultadoCobro,
  procesarPreapprovalMp,
  resolverNotificadoresMp,
  type NotificadoresMp,
} from "../../../../modules/planes/reconciliar-mp.js";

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

function respuestaMpNoDisponible(
  motivo: "sin_credenciales" | "red" | "http",
  preapprovalId?: string | null,
): Response {
  const status = motivo === "sin_credenciales" ? 503 : 502;
  registrarErrorWebhookMp({
    clave: `mp:error:${Date.now()}`,
    preapprovalId: preapprovalId ?? null,
    estado: "mp_no_disponible",
    detalle: `Mercado Pago no disponible (${motivo}, HTTP ${status})`,
  });
  return Response.json({ error: "mp_no_disponible", motivo }, { status });
}

function montoArsValido(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) && valor > 0 ? valor : null;
}

async function procesarPreapproval(
  preapprovalId: string,
  eventoId: string | null,
  notificadores: NotificadoresMp,
  requestUrl: string,
): Promise<Response> {
  let ultimoStatus = 0;
  const fetchConStatus: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    ultimoStatus = res.status;
    return res;
  };
  const r = await procesarPreapprovalMp({
    preapprovalId,
    eventoId,
    origenUrl: requestUrl,
    notificadores,
    fetchImpl: fetchConStatus,
  });
  if (!r.ok) {
    if (r.motivo === "http" && ultimoStatus === 404) {
      return Response.json(
        { tipo: "subscription_preapproval", id: preapprovalId, estado: "no_encontrado" },
        { status: 200 },
      );
    }
    return respuestaMpNoDisponible(r.motivo, preapprovalId);
  }
  if (r.duplicado) return Response.json({ duplicado: true, key: r.clave }, { status: 200 });
  return Response.json({ tipo: "subscription_preapproval", id: r.preapprovalId, estado: r.estado });
}

async function registrarCobroAprobadoEnLedger(args: {
  readonly tenantId: string;
  readonly pagoId: string;
  readonly monto: number | null | undefined;
}): Promise<void> {
  if (!args.tenantId || typeof args.monto !== "number" || !Number.isFinite(args.monto) || args.monto <= 0) {
    return;
  }
  const montoCentavos = BigInt(Math.round(args.monto * 100));
  if (montoCentavos <= 0n) return;
  const r = asentar_cobro({
    input: {
      tenantId: args.tenantId,
      montoCentavos,
      medio: "mercadopago",
      referenciaExterna: args.pagoId,
      idempotencyKey: `mp:cobro:${args.pagoId}`,
    },
    creadoPor: "mercadopago:webhook",
    vistos: new Set([...adminStore.asientos.values()].map((a) => a.idempotencyKey)),
  });
  if (!r.ok) return;
  adminStore.asientos.set(r.asiento.id, { ...r.asiento });
  void persistirAsientoAdmin({
    tenantId: args.tenantId,
    montoCentavos: r.asiento.montoCentavos,
    medio: r.asiento.medio,
    referenciaExterna: r.asiento.referenciaExterna,
    idempotencyKey: r.asiento.idempotencyKey,
    creadoPor: r.asiento.creadoPor,
  });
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
  notificadores: NotificadoresMp,
): Promise<Response> {
  const consulta = await consultarPagoAutorizadoMp(pagoId);
  if (!consulta.ok) return respuestaMpNoDisponible(consulta.motivo);
  const preapprovalId =
    typeof consulta.datos.preapproval_id === "string" ? consulta.datos.preapproval_id : "";
  const estado = normalizarEstadoPagoMp(consulta.datos);
  const clave = claveEventoMp("subscription_authorized_payment", pagoId, eventoId, estado);
  const tenantId = preapprovalId ? await tenantIdDePreapproval(preapprovalId) : undefined;
  const nuevo = await reclamarEventoMp(
    clave,
    preapprovalId || pagoId,
    estado ?? "desconocido",
    tenantId,
  );
  if (!nuevo) return Response.json({ duplicado: true, key: clave }, { status: 200 });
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
  const montoNumero = consulta.datos.payment?.transaction_amount ?? consulta.datos.transaction_amount;
  if (preapprovalId && estado === "aprobado") {
    await registrarCobroAprobadoEnLedger({
      tenantId: tenantResuelto,
      pagoId,
      monto: montoNumero,
    });
    try {
      await registrarConversionPrimerCobroMp({
        preapprovalId,
        tenantId: tenantResuelto || undefined,
        montoArs: montoArsValido(montoNumero),
        planId: resultadoCobro?.planId ?? null,
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) await liberarReclamoEventoMp(clave);
      throw e;
    }
  }
  await cancelarPreapprovalAnteriorBestEffort(notificadores.cancelarPreaprobacion, {
    tenantId: tenantResuelto,
    preapprovalAnterior,
    preapprovalNuevo: preapprovalId,
  });
  const monto = formatearMontoMp(
    montoNumero,
    consulta.datos.payment?.currency_id ?? consulta.datos.currency_id,
  );
  await notificarSegunResultadoCobro(notificadores, resultadoCobro, preapprovalId || pagoId, monto);
  return Response.json({ tipo: "subscription_authorized_payment", id: pagoId, estado });
}

async function procesarPago(
  pagoId: string,
  eventoId: string | null,
  notificadores: NotificadoresMp,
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
    await registrarCobroAprobadoEnLedger({
      tenantId: aprobado.tenantResuelto,
      pagoId,
      monto: consulta.datos.transaction_amount,
    });
    try {
      await registrarConversionPrimerCobroMp({
        preapprovalId,
        tenantId: aprobado.tenantResuelto || undefined,
        montoArs: montoArsValido(consulta.datos.transaction_amount),
        planId: resultadoCobro?.planId ?? null,
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) await liberarReclamoEventoMp(clave);
      throw e;
    }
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
  notificadores: NotificadoresMp,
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
      registrarErrorWebhookMp({
        clave: `mp:${tipo}:${dataId}`,
        preapprovalId: dataId || null,
        estado: "base_no_disponible",
        detalle: `Base no disponible al procesar ${tipo}`,
      });
      return Response.json({ error: "base_no_disponible" }, { status: 503 });
    }
    throw e;
  }
}

export function crearPostMpWebhook(deps?: DepsPostMpWebhook): APIRoute {
  const notificadores = resolverNotificadoresMp(deps);
  return async ({ request, url }) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "json invalido" }, { status: 422 });
    }

    const secreto = leerVarEntorno("MP_WEBHOOK_SECRET").trim();
    const esTest = request.headers.get("x-test") === "true";
    const bypassSinFirma = !secreto && permiteBypassTestMpWebhook() && esTest;
    const dataIdQuery = url.searchParams.get("data.id")?.trim() || undefined;
    const dataIdBody = idDesdeCuerpoMp(body) ?? dataIdDesdeCuerpoMp(body);
    const dataId = dataIdQuery ?? dataIdBody;

    if (!secreto && !bypassSinFirma) {
      console.error("[mp] webhook 401", { codigo: "sin_secreto", dataId: dataId ?? null });
      return Response.json({ error: "sin secreto configurado" }, { status: 401 });
    }
    if (secreto) {
      const xSignature = request.headers.get("x-signature");
      const xRequestId = request.headers.get("x-request-id");
      let verificacion = verificarFirmaMpWebhook({
        xSignature,
        xRequestId,
        dataId,
        secreto,
      });
      if (!verificacion.ok && verificacion.codigo === "firma_invalida" && !dataIdQuery && dataIdBody) {
        verificacion = verificarFirmaMpWebhook({
          xSignature,
          xRequestId,
          dataId: undefined,
          secreto,
        });
      }
      if (!verificacion.ok) {
        const error =
          verificacion.codigo === "ts_viejo"
            ? "firma expirada"
            : verificacion.codigo === "firma_ausente"
              ? "firma ausente"
              : verificacion.codigo === "sin_secreto"
                ? "sin secreto configurado"
                : "firma inválida";
        console.error("[mp] webhook 401", {
          codigo: verificacion.codigo,
          tieneSignature: Boolean(xSignature),
          tieneRequestId: Boolean(xRequestId),
          tieneDataIdQuery: Boolean(dataIdQuery),
          dataId: dataId ?? null,
        });
        registrarErrorWebhookMp({
          clave: `mp:firma:${dataId ?? "sin_id"}`,
          preapprovalId: dataId ?? null,
          estado: "firma_invalida",
          detalle: `Webhook MP rechazado: ${error}`,
        });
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
      if (e instanceof BaseNoDisponible) {
        registrarErrorWebhookMp({
          clave: k,
          preapprovalId: parsed.data.preapproval_id,
          estado: "base_no_disponible",
          detalle: "Base no disponible al registrar estado de cobro MP",
        });
        return Response.json({ error: "base_no_disponible" }, { status: 503 });
      }
      throw e;
    }
    await notificarSegunResultadoCobro(notificadores, resultadoCobro, parsed.data.preapproval_id);
    return Response.json({ preapproval_id: parsed.data.preapproval_id, estado: parsed.data.estado }, { status: 201 });
  };
}

export const POST: APIRoute = crearPostMpWebhook();
