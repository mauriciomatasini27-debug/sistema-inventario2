// LANE planes — ProveedorCobro (PRD-PLAN-01 PLAN-S13, solo interfaz + fake).
//
// NINGÚN proveedor real: sin llamadas de red, sin credenciales, sin DB.
// El adaptador manual (transferencia, alta en panel admin) y Mercado Pago
// quedan pendientes de decisión; este fake en memoria sostiene los tests y
// el cableado hasta que exista la migración de subscriptions.

import type { EstadoCobroSuscripcion, OrigenSuscripcion } from "../../db/schema-planes.js";
import { leerVarEntorno } from "../../lib/env.js";
import { planDe, type Catalogo, type PlanId } from "./catalogo.js";

function resolverAccessToken(accessToken?: string): string {
  return (accessToken ?? leerVarEntorno("MP_ACCESS_TOKEN")).trim();
}

const MP_TIMEOUT_MS = 15_000;

function signalTimeoutMp(fetchImpl?: typeof fetch): AbortSignal | undefined {
  if (fetchImpl) return undefined;
  if (typeof AbortSignal === "undefined" || typeof AbortSignal.timeout !== "function") return undefined;
  return AbortSignal.timeout(MP_TIMEOUT_MS);
}

async function leerCuerpoErrorMp(res: Response): Promise<string> {
  try {
    if (typeof res.text !== "function") return "";
    return (await res.text()).slice(0, 500);
  } catch {
    return "";
  }
}

function logErrorRedMp(op: string, error: unknown, extra: Record<string, unknown> = {}): void {
  const detalle = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(`[mp] ${op} red`, { ...extra, error: detalle });
}

const MP_PREAPPROVAL_URL = "https://api.mercadopago.com/preapproval";
const MP_AUTHORIZED_PAYMENTS_URL = "https://api.mercadopago.com/authorized_payments";
const MP_PAYMENTS_URL = "https://api.mercadopago.com/v1/payments";

export type ResultadoPreaprobacionMp =
  | { readonly ok: true; readonly modo: "simulado"; readonly preapprovalId: string }
  | { readonly ok: true; readonly modo: "mercadopago"; readonly preapprovalId: string }
  | { readonly ok: false; readonly motivo: "sin_credenciales" | "red" | "http" };

// COBRO-EJEMPLO: con catálogo/plan en modo ejemplo no se llama a Mercado Pago.
export async function crearPreaprobacionMercadoPago(args: {
  readonly tenantId: string;
  readonly planId: PlanId;
  readonly catalogo: Catalogo;
  readonly accessToken?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<ResultadoPreaprobacionMp> {
  if (!args.tenantId) throw new Error("tenantId requerido");
  const plan = planDe(args.catalogo, args.planId);
  if (plan.ejemplo) {
    return {
      ok: true,
      modo: "simulado",
      preapprovalId: `sim-${args.tenantId.slice(0, 8)}-${args.planId}`,
    };
  }
  const token = resolverAccessToken(args.accessToken);
  if (!token) return { ok: false, motivo: "sin_credenciales" };
  const fetchFn = args.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(MP_PREAPPROVAL_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ reason: `plan ${args.planId}`, external_reference: args.tenantId }),
    });
    if (!res.ok) return { ok: false, motivo: "http" };
    const data = (await res.json()) as { id?: string };
    if (!data.id) return { ok: false, motivo: "http" };
    return { ok: true, modo: "mercadopago", preapprovalId: data.id };
  } catch {
    return { ok: false, motivo: "red" };
  }
}

// P1-91: contrato real de preaprobación (sin plan) y consultas del webhook.
// Los montos en ARS los define Mauri: acá se manda el monto del catálogo tal
// cual, sin conversión ni precio nuevo.
export type EstadoPreapprovalMp = "authorized" | "paused" | "cancelled" | "pending";

export interface CuerpoPreaprobacionMp {
  readonly tenantId?: string;
  readonly externalReference?: string;
  readonly planId: PlanId;
  readonly montoArs: number;
  readonly payerEmail: string;
  readonly backUrl: string;
  readonly freeTrialDays?: number;
}

export function cuerpoPreaprobacionMp(args: CuerpoPreaprobacionMp): Record<string, unknown> {
  const externalReference = args.externalReference ?? args.tenantId;
  if (!externalReference) throw new Error("tenantId o externalReference requerido");
  const tienePrueba = typeof args.freeTrialDays === "number" && Number.isFinite(args.freeTrialDays) && args.freeTrialDays > 0;
  return {
    reason: `Plan ${args.planId}`,
    external_reference: externalReference,
    payer_email: args.payerEmail,
    auto_recurring: {
      frequency: 1,
      frequency_type: "months",
      transaction_amount: args.montoArs,
      currency_id: "ARS",
      ...(tienePrueba
        ? {
            free_trial: {
              frequency: Math.floor(args.freeTrialDays!),
              frequency_type: "days",
            },
          }
        : {}),
    },
    back_url: args.backUrl,
    status: "pending",
  };
}

export type ResultadoSuscripcionMp =
  | { readonly ok: true; readonly preapprovalId: string; readonly initPoint: string }
  | { readonly ok: false; readonly motivo: "sin_credenciales" | "red" | "http" };

export async function crearPreaprobacionSuscripcionMp(
  args: CuerpoPreaprobacionMp & {
    readonly accessToken?: string | undefined;
    readonly fetchImpl?: typeof fetch | undefined;
  },
): Promise<ResultadoSuscripcionMp> {
  const token = resolverAccessToken(args.accessToken);
  if (!token) return { ok: false, motivo: "sin_credenciales" };
  const fetchFn = args.fetchImpl ?? fetch;
  const signal = signalTimeoutMp(args.fetchImpl);
  try {
    const res = await fetchFn(MP_PREAPPROVAL_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(cuerpoPreaprobacionMp(args)),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      const body = await leerCuerpoErrorMp(res);
      console.error("[mp] crear_preapproval http", {
        status: res.status,
        planId: args.planId,
        backUrl: args.backUrl,
        body,
      });
      return { ok: false, motivo: "http" };
    }
    const data = (await res.json()) as { id?: unknown; init_point?: unknown };
    if (typeof data.id !== "string" || typeof data.init_point !== "string") {
      console.error("[mp] crear_preapproval respuesta_incompleta", {
        planId: args.planId,
        tieneId: typeof data.id === "string",
        tieneInitPoint: typeof data.init_point === "string",
      });
      return { ok: false, motivo: "http" };
    }
    return { ok: true, preapprovalId: data.id, initPoint: data.init_point };
  } catch (error) {
    logErrorRedMp("crear_preapproval", error, { planId: args.planId, backUrl: args.backUrl });
    return { ok: false, motivo: "red" };
  }
}

export type ResultadoActualizacionMp =
  | { readonly ok: true; readonly modo: "simulado" | "mercadopago"; readonly preapprovalId: string }
  | { readonly ok: false; readonly motivo: "sin_credenciales" | "red" | "http"; readonly preapprovalId: string };

export async function actualizarMontoPreaprobacionMp(args: {
  readonly preapprovalId: string;
  readonly planId: PlanId;
  readonly montoArs: number;
  readonly accessToken?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<ResultadoActualizacionMp> {
  const id = args.preapprovalId;
  if (id.startsWith("sim-")) return { ok: true, modo: "simulado", preapprovalId: id };
  const token = resolverAccessToken(args.accessToken);
  if (!token) return { ok: false, motivo: "sin_credenciales", preapprovalId: id };
  const fetchFn = args.fetchImpl ?? fetch;
  const signal = signalTimeoutMp(args.fetchImpl);
  try {
    const res = await fetchFn(`${MP_PREAPPROVAL_URL}/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        reason: `Plan ${args.planId}`,
        auto_recurring: {
          transaction_amount: args.montoArs,
        },
      }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      const body = await leerCuerpoErrorMp(res);
      console.error("[mp] actualizar_preapproval http", {
        status: res.status,
        preapprovalId: id,
        planId: args.planId,
        body,
      });
      return { ok: false, motivo: "http", preapprovalId: id };
    }
    return { ok: true, modo: "mercadopago", preapprovalId: id };
  } catch (error) {
    logErrorRedMp("actualizar_preapproval", error, { preapprovalId: id, planId: args.planId });
    return { ok: false, motivo: "red", preapprovalId: id };
  }
}

export interface PreapprovalMp {
  readonly id?: string;
  readonly status?: string;
  readonly external_reference?: string;
  readonly reason?: string;
  readonly auto_recurring?: {
    readonly transaction_amount?: number;
    readonly currency_id?: string;
  } | null;
}

export interface PagoAutorizadoMp {
  readonly id?: string | number;
  readonly status?: string;
  readonly status_detail?: string;
  readonly preapproval_id?: string;
  readonly transaction_amount?: number;
  readonly currency_id?: string;
  readonly payment?: {
    readonly status?: string;
    readonly status_detail?: string;
    readonly transaction_amount?: number;
    readonly currency_id?: string;
  } | null;
}

export interface PagoMp {
  readonly id?: string | number;
  readonly status?: string;
  readonly status_detail?: string;
  readonly preapproval_id?: string;
  readonly transaction_amount?: number;
  readonly currency_id?: string;
}

export type ResultadoConsultaMp<T> =
  | { readonly ok: true; readonly datos: T }
  | { readonly ok: false; readonly motivo: "sin_credenciales" | "red" | "http" };

async function consultarMp<T>(
  url: string,
  args: { readonly accessToken?: string | undefined; readonly fetchImpl?: typeof fetch | undefined },
): Promise<ResultadoConsultaMp<T>> {
  const token = resolverAccessToken(args.accessToken);
  if (!token) return { ok: false, motivo: "sin_credenciales" };
  const fetchFn = args.fetchImpl ?? fetch;
  const signal = signalTimeoutMp(args.fetchImpl);
  try {
    const res = await fetchFn(url, {
      headers: { Authorization: `Bearer ${token}` },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      const body = await leerCuerpoErrorMp(res);
      console.error("[mp] consultar http", { status: res.status, url, body });
      return { ok: false, motivo: "http" };
    }
    return { ok: true, datos: (await res.json()) as T };
  } catch (error) {
    // P1-91: MP no disponible; el webhook responde 502 para que MP reintente.
    logErrorRedMp("consultar", error, { url });
    return { ok: false, motivo: "red" };
  }
}

export function consultarPreapprovalMp(
  preapprovalId: string,
  args: { readonly accessToken?: string | undefined; readonly fetchImpl?: typeof fetch | undefined } = {},
): Promise<ResultadoConsultaMp<PreapprovalMp>> {
  return consultarMp<PreapprovalMp>(`${MP_PREAPPROVAL_URL}/${encodeURIComponent(preapprovalId)}`, args);
}

export function consultarPagoAutorizadoMp(
  pagoId: string,
  args: { readonly accessToken?: string | undefined; readonly fetchImpl?: typeof fetch | undefined } = {},
): Promise<ResultadoConsultaMp<PagoAutorizadoMp>> {
  return consultarMp<PagoAutorizadoMp>(
    `${MP_AUTHORIZED_PAYMENTS_URL}/${encodeURIComponent(pagoId)}`,
    args,
  );
}

export function consultarPagoMp(
  pagoId: string,
  args: { readonly accessToken?: string | undefined; readonly fetchImpl?: typeof fetch | undefined } = {},
): Promise<ResultadoConsultaMp<PagoMp>> {
  return consultarMp<PagoMp>(`${MP_PAYMENTS_URL}/${encodeURIComponent(pagoId)}`, args);
}

export function normalizarEstadoPreapprovalMp(status: unknown): EstadoPreapprovalMp | null {
  if (typeof status !== "string") return null;
  const s = status.trim().toLowerCase();
  if (s === "authorized" || s === "paused" || s === "cancelled" || s === "pending") return s;
  return null;
}

export type EstadoPagoMp = "aprobado" | "rechazado";

export function normalizarEstadoPagoMp(datos: {
  readonly status?: string;
  readonly payment?: { readonly status?: string } | null;
}): EstadoPagoMp | null {
  const crudo = datos.payment?.status ?? datos.status;
  if (typeof crudo !== "string") return null;
  const s = crudo.trim().toLowerCase();
  if (s === "rejected" || s === "cancelled") return "rechazado";
  if (s === "processed" || s === "approved") return "aprobado";
  return null;
}

export function motivoRechazoPagoMp(datos: {
  readonly status?: string;
  readonly status_detail?: string;
  readonly payment?: { readonly status?: string; readonly status_detail?: string } | null;
}): string | null {
  const crudo =
    datos.payment?.status_detail ??
    datos.status_detail ??
    datos.payment?.status ??
    datos.status;
  if (typeof crudo !== "string") return null;
  const limpio = crudo.trim();
  return limpio.length > 0 ? limpio : null;
}

export type EstadoSuscripcion = "activa" | "cancelada";

export interface Suscripcion {
  readonly id: string;
  readonly tenantId: string;
  readonly planId: PlanId;
  readonly estado: EstadoSuscripcion;
  // PLAN-S4: ciclo de facturación y cambio programado (null = sin cambio).
  readonly desde?: Date | null;
  readonly hasta?: Date | null;
  readonly planProgramado?: PlanId | null;
  readonly estadoCobro?: EstadoCobroSuscripcion;
  readonly origen?: OrigenSuscripcion;
  readonly proximoCobro?: Date | null;
  readonly fechaPrimerRechazo?: Date | null;
  readonly motivoRechazo?: string | null;
  readonly avisoRechazoEnviado?: boolean;
  readonly proveedorRef?: string | null;
  readonly precioMensualArsCustom?: number | null;
  readonly cupoEmpleadosCustom?: number | null;
  readonly mpInitPointPendiente?: string | null;
}

export interface CrearSuscripcionArgs {
  readonly tenantId: string;
  readonly planId: PlanId;
  readonly origen?: OrigenSuscripcion;
  readonly estadoCobro?: EstadoCobroSuscripcion;
  readonly proximoCobro?: Date | null;
  readonly proveedorRef?: string | null;
  readonly mpInitPointPendiente?: string | null;
}

export interface ProveedorCobro {
  crearSuscripcion(args: CrearSuscripcionArgs): Promise<Suscripcion>;
  cancelar(suscripcionId: string): Promise<Suscripcion>;
  estado(suscripcionId: string): Promise<Suscripcion>;
}

// PLAN-S3: cobro del prorrateo. "confirmado" habilita el upgrade inmediato;
// "pendiente" no toca la suscripción (la ruta responde 409 requiere_cobro).
// El body del pedido no puede fabricar un confirmado: solo este puerto.
export type EstadoCobro = "confirmado" | "pendiente";

export type CobroProrrateo =
  | { readonly estado: "pendiente"; readonly montoCentavos: bigint }
  | { readonly estado: "confirmado"; readonly montoCentavos: bigint; readonly referencia: string };

export interface PedidoCobroProrrateo {
  readonly tenantId: string;
  readonly suscripcionId: string;
  readonly planDestino: PlanId;
  readonly montoCentavos: bigint;
}

export interface BillingProvider {
  cobrarProrrateo(args: PedidoCobroProrrateo): Promise<CobroProrrateo>;
}

export class BillingProviderFalso implements BillingProvider {
  private confirmar = false;
  private seq = 0;
  readonly llamados: PedidoCobroProrrateo[] = [];

  fijarConfirmacion(confirmado: boolean): void {
    this.confirmar = confirmado;
  }

  reiniciar(): void {
    this.confirmar = false;
    this.seq = 0;
    this.llamados.length = 0;
  }

  async cobrarProrrateo(args: PedidoCobroProrrateo): Promise<CobroProrrateo> {
    if (!args.tenantId) throw new Error("tenantId requerido");
    if (args.montoCentavos < 0n) throw new Error("monto inválido");
    this.llamados.push(args);
    if (!this.confirmar) return { estado: "pendiente", montoCentavos: args.montoCentavos };
    this.seq += 1;
    return {
      estado: "confirmado",
      montoCentavos: args.montoCentavos,
      referencia: `fake-${args.suscripcionId}-${this.seq}`,
    };
  }
}

const billingPorDefecto = new BillingProviderFalso();
let billingActual: BillingProvider = billingPorDefecto;

export function billingProviderActual(): BillingProvider {
  return billingActual;
}

export function tieneBillingProviderPersonalizado(): boolean {
  return billingActual !== billingPorDefecto;
}

export function usarBillingProvider(provider: BillingProvider): void {
  billingActual = provider;
}

export function reiniciarBillingProvider(): void {
  billingPorDefecto.reiniciar();
  billingActual = billingPorDefecto;
}

export class ProveedorCobroFake implements ProveedorCobro {
  private readonly subs = new Map<string, Suscripcion>();
  private proximo = 1;

  async crearSuscripcion(args: { tenantId: string; planId: PlanId }): Promise<Suscripcion> {
    if (!args.tenantId) throw new Error("tenantId requerido");
    const sub: Suscripcion = Object.freeze({
      id: `sub-${this.proximo++}`,
      tenantId: args.tenantId,
      planId: args.planId,
      estado: "activa" as const,
    });
    this.subs.set(sub.id, sub);
    return sub;
  }

  async cancelar(suscripcionId: string): Promise<Suscripcion> {
    const actual = await this.estado(suscripcionId);
    const cancelada: Suscripcion = Object.freeze({ ...actual, estado: "cancelada" as const });
    this.subs.set(suscripcionId, cancelada);
    return cancelada;
  }

  async estado(suscripcionId: string): Promise<Suscripcion> {
    const sub = this.subs.get(suscripcionId);
    if (!sub) throw new Error(`suscripción desconocida: ${suscripcionId}`);
    return sub;
  }
}
