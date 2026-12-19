import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { payees, paymentOrderEvents, paymentOrders } from "../../db/schema-pagos.js";
import { supplierInvoices, supplierPayments } from "../../db/schema-proveedores.js";
import { utilityBills } from "../../db/schema-servicios.js";
import type { TxCaja } from "./movimientos-caja.js";
import { tenantActual } from "../tenant-mode.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import { dondeTenant, tenantIdFila } from "../tenant.js";
import { filaConTenant } from "../tenant-scope.js";
import {
  crearAlmacenFacturasProv,
  crearAlmacenFacturasServicio,
  crearAlmacenFacturasServicioPorMensaje,
  crearAlmacenPagosProv,
  crearAlmacenPayees,
  crearAlmacenPaymentOrders,
  crearAlmacenPaymentOrderVistos,
  crearAlmacenPaymentPagosVistos,
  crearContadorOrdenesPago,
  type AlmacenVivo,
  type ContadorAlmacen,
} from "./_almacen.js";
import type { Medio } from "../validation.js";
import type { Payee, PayeeTipo } from "../../modules/payments/beneficiarios.js";
import { crear_payee } from "../../modules/payments/beneficiarios.js";
import {
  cancelar_orden,
  categoria_caja_de_orden,
  confirmar_pago,
  normalizar_categoria_orden,
  preparar_orden,
  type EventoOrden,
  type InstruccionTipo,
  type PagoConfirmado,
  type PaymentOrder,
} from "../../modules/payments/ordenes.js";
import {
  matchear_notif,
  parsear_notif_bancaria,
} from "../../modules/payments/notifs-bancarias.js";
import { fechaAR } from "../fecha-ar.js";
import { registrarEgresoEnTx } from "./caja.js";

// PERS2-S15 (ADR-0057): preparar, cancelar, confirmar pagada y sugerir desde
// notificacion, con numeracion por tenant. DB primero via dbVivaTenant();
// solo en single sin base usa la memoria particionada. En multi sin base
// dbVivaTenant lanza BaseNoDisponible y se propaga (la ruta responde 503).
// Los egresos de caja van por el repo de caja.

export interface RespuestaRepo {
  status: number;
  body: Record<string, unknown>;
}

function esUuid(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

// notifVistos has no table: las sugerencias desde notif viven en memoria del repo.
const notifVistos = new Map<string, unknown>();

export function limpiarVistosNotif(): void {
  notifVistos.clear();
}

function claveNotif(notifId: string): string {
  const t = tenantActual();
  return t === undefined ? notifId : `${t}:${notifId}`;
}

function payeeDeFila(f: typeof payees.$inferSelect): Payee {
  return {
    id: f.id,
    nombre: f.nombre,
    tipo: (f.tipo ?? "proveedor") as Payee["tipo"],
    medioPreferido: (f.medioPreferido ?? "Transferencia") as Medio,
    ...(f.alias !== null ? { alias: f.alias } : {}),
    ...(f.cbu !== null ? { cbu: f.cbu } : {}),
    ...(f.cuit !== null ? { cuit: f.cuit } : {}),
    ...(f.linkPagoUrl !== null ? { linkPagoUrl: f.linkPagoUrl } : {}),
    activo: f.activo ?? true,
  };
}

async function payeesVivos(db: TenantDb, payeesAlm: AlmacenVivo<Payee>): Promise<Map<string, Payee>> {
  const vivos = new Map<string, Payee>(payeesAlm.comoMapaSoloLectura());
  try {
    const filas = await db.select().from(payees).where(dondeTenant(payees.tenantId, eq(payees.activo, true)));
    for (const f of filas) {
      if (!vivos.has(f.id)) vivos.set(f.id, payeeDeFila(f));
    }
  } catch (e) {
    console.warn("[ordenes-pago] no se pudieron leer los beneficiarios de la base", { error: e });
    payeesAlm.anteFalloPersistencia(e);
  }
  return vivos;
}

export async function listarPayeesActivos(): Promise<Payee[]> {
  const payeesAlm = crearAlmacenPayees();
  const db = dbVivaTenant();
  const vivos = db ? await payeesVivos(db, payeesAlm) : payeesAlm.comoMapaSoloLectura();
  return [...vivos.values()].filter((p) => p.activo);
}

function eventoDeFila(f: typeof paymentOrderEvents.$inferSelect): EventoOrden {
  const detalle = f.detalle ?? { motivo: null };
  return {
    de: (f.deEstado ?? null) as EventoOrden["de"],
    a: f.aEstado as EventoOrden["a"],
    actor: f.actor,
    origen: (f.origen ?? "web") as EventoOrden["origen"],
    ...(typeof detalle.motivo === "string" ? { motivo: detalle.motivo } : {}),
    atMs: f.createdAt ? f.createdAt.getTime() : Date.now(),
  };
}

async function eventosDeOrden(db: TenantDb, ordenId: string): Promise<EventoOrden[]> {
  const filas = await db
    .select()
    .from(paymentOrderEvents)
    .where(eq(paymentOrderEvents.paymentOrderId, ordenId));
  return filas.map(eventoDeFila);
}

function ordenDeFila(
  f: typeof paymentOrders.$inferSelect,
  eventos: ReadonlyArray<EventoOrden>,
): PaymentOrder {
  const snap = f.instruccionSnapshot;
  return {
    id: f.id,
    numero: f.numero,
    payeeId: f.payeeId,
    tipo: (f.tipo ?? "proveedor") as PayeeTipo,
    concepto: f.concepto,
    montoCentavos: f.montoCentavos,
    venceElMs: f.venceEl.getTime(),
    medioSugerido: f.metodoSugerido as Medio,
    instruccion: f.instruccionTipo as InstruccionTipo,
    ...(typeof snap.linkUrl === "string" ? { linkUrl: snap.linkUrl } : {}),
    ...(typeof snap.referencia === "string"
      ? { referencia: snap.referencia }
      : f.referencia !== null
        ? { referencia: f.referencia }
        : {}),
    ...(f.supplierInvoiceId !== null ? { supplierInvoiceId: f.supplierInvoiceId } : {}),
    ...(f.servicioId !== null ? { servicioId: f.servicioId } : {}),
    categoria: normalizar_categoria_orden(f.categoria ?? "pago_proveedores"),
    estado: (f.estado ?? "preparada") as PaymentOrder["estado"],
    version: f.version ?? 1,
    idempotencyKey: f.idempotencyKey,
    ...(f.nota !== null ? { nota: f.nota } : {}),
    ...(f.comprobanteRef !== null ? { comprobanteRef: f.comprobanteRef } : {}),
    ...(f.paidAmountCentavos !== null ? { montoPagadoCentavos: f.paidAmountCentavos } : {}),
    ...(f.paidMethod !== null ? { medioPagado: f.paidMethod as Medio } : {}),
    ...(f.cancelMotivo !== null ? { motivoCancelacion: f.cancelMotivo } : {}),
    eventos: [...eventos],
  };
}

async function leerOrdenFria(db: TenantDb, orderId: string): Promise<PaymentOrder | null> {
  if (!esUuid(orderId)) return null;
  const filas = await db.select().from(paymentOrders).where(dondeTenant(paymentOrders.tenantId, eq(paymentOrders.id, orderId))).limit(1);
  const fila = filas[0];
  if (!fila) return null;
  return ordenDeFila(fila, await eventosDeOrden(db, fila.id));
}

async function leerOrdenPorKey(db: TenantDb, key: string): Promise<PaymentOrder | null> {
  const filas = await db
    .select()
    .from(paymentOrders)
    .where(dondeTenant(paymentOrders.tenantId, eq(paymentOrders.idempotencyKey, key)))
    .limit(1);
  const fila = filas[0];
  if (!fila) return null;
  return ordenDeFila(fila, await eventosDeOrden(db, fila.id));
}

export async function ordenRivalTrasConflicto(db: TenantDb, key: string): Promise<PaymentOrder | null> {
  try {
    return await leerOrdenPorKey(db, key);
  } catch (error) {
    console.warn("[ordenes-pago] no se pudo leer la orden rival tras el conflicto", { key, error });
    return null;
  }
}

function maxSufijo(numeros: ReadonlyArray<string>): number {
  let max = 0;
  for (const n of numeros) {
    const m = /^OP-(\d+)$/.exec(n);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

async function siguienteNumero(
  db: TenantDb,
  ordenes: AlmacenVivo<PaymentOrder>,
  vistos: AlmacenVivo<PaymentOrder>,
): Promise<{ numero: string; n: number }> {
  // ADR-0123 [tenant]: correlativo propio de cada comercio; sin el filtro, el
  // máximo de otro comercio avanzaría la serie de este. Los almacenes en memoria
  // son globales pero están particionados por comercio, así que no mezclan series.
  const filas = await db
    .select({ numero: paymentOrders.numero })
    .from(paymentOrders)
    .where(dondeTenant(paymentOrders.tenantId));
  const numeros = filas.map((f) => f.numero);
  for (const o of ordenes.comoMapaSoloLectura().values()) numeros.push(o.numero);
  for (const o of vistos.comoMapaSoloLectura().values()) numeros.push(o.numero);
  const n = maxSufijo(numeros) + 1;
  return { numero: `OP-${String(n).padStart(4, "0")}`, n };
}

export interface PrepararOrdenInput {
  readonly key: string;
  readonly payeeId: string;
  readonly concepto: string;
  readonly montoCentavos: bigint;
  readonly venceElMs: number;
  readonly medioSugerido: Medio;
  readonly instruccion: InstruccionTipo;
  readonly linkUrl?: string | undefined;
  readonly referencia?: string | undefined;
  readonly categoria?: PaymentOrder["categoria"] | undefined;
  readonly nota?: string | undefined;
  readonly creadoPor: string;
}

// El bot prepara, el comerciante paga. La plata NUNCA se mueve aca.
export async function prepararOrdenRepo(input: PrepararOrdenInput): Promise<RespuestaRepo> {
  const ordenes = crearAlmacenPaymentOrders();
  const vistos = crearAlmacenPaymentOrderVistos();
  const payees = crearAlmacenPayees();
  const contador: ContadorAlmacen = crearContadorOrdenesPago();
  const db = dbVivaTenant();
  if (!db) {
    const n = contador.leer();
    const r = preparar_orden({
      id: randomUUID(),
      idempotencyKey: input.key,
      numero: `OP-${String(n).padStart(4, "0")}`,
      payeeId: input.payeeId,
      payees: payees.comoMapaSoloLectura(),
      concepto: input.concepto,
      montoCentavos: input.montoCentavos,
      venceElMs: input.venceElMs,
      medioSugerido: input.medioSugerido,
      instruccion: input.instruccion,
      ...(input.linkUrl !== undefined ? { linkUrl: input.linkUrl } : {}),
      ...(input.referencia !== undefined ? { referencia: input.referencia } : {}),
      ...(input.categoria !== undefined ? { categoria: input.categoria } : {}),
      ...(input.nota !== undefined ? { nota: input.nota } : {}),
      creadoPor: input.creadoPor,
      origen: "web",
      ahoraMs: Date.now(),
      vistos: vistos.mapaVivo(),
    });
    if (!r.ok) return mapearFalloOrden(r);
    contador.fijar(n + 1);
    ordenes.guardar(r.orden.id, r.orden);
    return { status: 201, body: { order_id: r.orden.id, numero: r.orden.numero, estado: r.orden.estado } };
  }

  try {
    const previo = await leerOrdenPorKey(db, input.key);
    if (previo) {
      ordenes.guardar(previo.id, previo);
      vistos.guardar(input.key, previo);
      return { status: 409, body: { error: "idempotency-key repetida" } };
    }
    const visto = vistos.obtener(input.key);
    if (visto) return { status: 409, body: { error: "idempotency-key repetida" } };
    const { numero, n } = await siguienteNumero(db, ordenes, vistos);
    const r = preparar_orden({
      id: randomUUID(),
      idempotencyKey: input.key,
      numero,
      payeeId: input.payeeId,
      payees: await payeesVivos(db, payees),
      concepto: input.concepto,
      montoCentavos: input.montoCentavos,
      venceElMs: input.venceElMs,
      medioSugerido: input.medioSugerido,
      instruccion: input.instruccion,
      ...(input.linkUrl !== undefined ? { linkUrl: input.linkUrl } : {}),
      ...(input.referencia !== undefined ? { referencia: input.referencia } : {}),
      ...(input.categoria !== undefined ? { categoria: input.categoria } : {}),
      ...(input.nota !== undefined ? { nota: input.nota } : {}),
      creadoPor: input.creadoPor,
      origen: "web",
      ahoraMs: Date.now(),
      vistos: new Map(),
    });
    if (!r.ok) return mapearFalloOrden(r);
    const payee = (await payeesVivos(db, payees)).get(input.payeeId);
    try {
      await db.transaction(async (tx) => {
        await tx.insert(paymentOrders).values({
        tenantId: tenantIdFila(),
          id: r.orden.id,
          idempotencyKey: input.key,
          numero: r.orden.numero,
          payeeId: esUuid(input.payeeId) ? input.payeeId : (payee && esUuid(payee.id) ? payee.id : r.orden.id),
          tipo: r.orden.tipo,
          concepto: r.orden.concepto,
          categoria: r.orden.categoria,
          montoCentavos: r.orden.montoCentavos,
          venceEl: new Date(r.orden.venceElMs),
          metodoSugerido: r.orden.medioSugerido,
          instruccionTipo: r.orden.instruccion,
          instruccionSnapshot: {
            ...(input.linkUrl !== undefined ? { linkUrl: input.linkUrl } : {}),
            ...(input.referencia !== undefined ? { referencia: input.referencia } : {}),
            medioSugerido: r.orden.medioSugerido,
          },
          referencia: r.orden.referencia ?? null,
          estado: r.orden.estado,
          version: r.orden.version,
          creadoPor: input.creadoPor,
        });
        await tx.insert(paymentOrderEvents).values({
          paymentOrderId: r.orden.id,
          deEstado: null,
          aEstado: r.orden.estado,
          version: r.orden.version,
          actor: input.creadoPor,
          origen: "web",
        });
      });
    } catch (e) {
      const rival = await ordenRivalTrasConflicto(db, input.key);
      if (rival) {
        ordenes.guardar(rival.id, rival);
        vistos.guardar(input.key, rival);
        return { status: 409, body: { error: "idempotency-key repetida" } };
      }
      throw e;
    }
    contador.fijar(Math.max(contador.leer(), n + 1));
    ordenes.guardar(r.orden.id, r.orden);
    vistos.guardar(input.key, r.orden);
    return {
      status: 201,
      body: { order_id: r.orden.id, numero: r.orden.numero, estado: r.orden.estado, fuente: "db" },
    };
  } catch (e) {
    ordenes.anteFalloPersistencia(e);
    const n = contador.leer();
    const r = preparar_orden({
      id: randomUUID(),
      idempotencyKey: input.key,
      numero: `OP-${String(n).padStart(4, "0")}`,
      payeeId: input.payeeId,
      payees: payees.comoMapaSoloLectura(),
      concepto: input.concepto,
      montoCentavos: input.montoCentavos,
      venceElMs: input.venceElMs,
      medioSugerido: input.medioSugerido,
      instruccion: input.instruccion,
      ...(input.linkUrl !== undefined ? { linkUrl: input.linkUrl } : {}),
      ...(input.referencia !== undefined ? { referencia: input.referencia } : {}),
      ...(input.categoria !== undefined ? { categoria: input.categoria } : {}),
      ...(input.nota !== undefined ? { nota: input.nota } : {}),
      creadoPor: input.creadoPor,
      origen: "web",
      ahoraMs: Date.now(),
      vistos: vistos.mapaVivo(),
    });
    if (!r.ok) return mapearFalloOrden(r);
    contador.fijar(n + 1);
    ordenes.guardar(r.orden.id, r.orden);
    return { status: 201, body: { order_id: r.orden.id, numero: r.orden.numero, estado: r.orden.estado } };
  }
}

function mapearFalloOrden(r: { codigo: string; status: number; error?: string }): RespuestaRepo {
  if (r.codigo === "YA_VISTA") return { status: 409, body: { error: "idempotency-key repetida" } };
  if (r.codigo === "SOLO_DUENO") return { status: 403, body: { error: r.error ?? "solo dueno" } };
  if (r.codigo === "VERSION_DESACTUALIZADA")
    return { status: 409, body: { error: "version desactualizada" } };
  return { status: r.status, body: { error: r.error ?? "dato invalido" } };
}

// Cancelacion auditada. Rol fijo dueno: la ruta ya verificó la membership dueño.
export async function cancelarOrdenRepo(input: {
  orderId: string;
  versionEsperada: number;
  motivo: string;
  actor: string;
}): Promise<RespuestaRepo> {
  const ordenes = crearAlmacenPaymentOrders();
  const enMemoria = ordenes.obtener(input.orderId);
  const db = dbVivaTenant();
  if (!db) {
    if (!enMemoria) return { status: 404, body: { error: "orden inexistente" } };
    return cancelarEnMemoria(ordenes, enMemoria, input);
  }

  try {
    const orden = enMemoria ?? (await leerOrdenFria(db, input.orderId));
    if (!orden) return { status: 404, body: { error: "orden inexistente" } };
    const r = cancelar_orden({
      orden,
      versionEsperada: input.versionEsperada,
      motivo: input.motivo,
      rol: "dueno",
      actor: input.actor,
      origen: "web",
      ahoraMs: Date.now(),
    });
    if (!r.ok) return mapearFalloOrden(r);
    const tocadas = await db
      .update(paymentOrders)
      .set({ estado: r.orden.estado, version: r.orden.version, cancelMotivo: r.orden.motivoCancelacion ?? null })
      .where(dondeTenant(paymentOrders.tenantId, eq(paymentOrders.id, r.orden.id)))
      .returning({ id: paymentOrders.id });
    if (!tocadas[0]) return { status: 409, body: { error: "version desactualizada" } };
    await db.insert(paymentOrderEvents).values({
      paymentOrderId: r.orden.id,
      deEstado: orden.estado,
      aEstado: r.orden.estado,
      version: r.orden.version,
      actor: input.actor,
      origen: "web",
      detalle: { motivo: r.orden.motivoCancelacion ?? null },
    });
    ordenes.guardar(r.orden.id, r.orden);
    return { status: 200, body: { order_id: r.orden.id, estado: r.orden.estado, fuente: "db" } };
  } catch (e) {
    ordenes.anteFalloPersistencia(e);
    if (!enMemoria) return { status: 404, body: { error: "orden inexistente" } };
    return cancelarEnMemoria(ordenes, enMemoria, input);
  }
}

function cancelarEnMemoria(
  ordenes: AlmacenVivo<PaymentOrder>,
  orden: PaymentOrder,
  input: { orderId: string; versionEsperada: number; motivo: string; actor: string },
): RespuestaRepo {
  const r = cancelar_orden({
    orden,
    versionEsperada: input.versionEsperada,
    motivo: input.motivo,
    rol: "dueno",
    actor: input.actor,
    origen: "web",
    ahoraMs: Date.now(),
  });
  if (!r.ok) return mapearFalloOrden(r);
  ordenes.guardar(input.orderId, r.orden);
  return { status: 200, body: { order_id: r.orden.id, estado: r.orden.estado } };
}

const VERSION_CONFLICT = Symbol("VERSION_CONFLICT");

export function clavePagoOrden(orderId: string): string {
  return `op-pago:${orderId}`;
}

export interface ConfirmarPagoOrdenInput {
  readonly key: string;
  readonly orderId: string;
  readonly versionEsperada: number;
  readonly montoPagadoCentavos?: bigint | undefined;
  readonly medio: Medio;
  readonly nota?: string | undefined;
  readonly comprobanteRef?: string | undefined;
  readonly actor: string;
}

export interface ConfirmarPagoOrdenOpciones {
  readonly requerirDb?: boolean;
  readonly tx?: TxCaja;
}

async function ejecutarConfirmarPagoOrdenEnTx(
  tx: TxCaja,
  input: ConfirmarPagoOrdenInput,
): Promise<RespuestaRepo> {
  if (!esUuid(input.orderId)) return { status: 404, body: { error: "orden inexistente" } };

  const filasOrden = await tx
    .select()
    .from(paymentOrders)
    .where(dondeTenant(paymentOrders.tenantId, eq(paymentOrders.id, input.orderId)))
    .for("update")
    .limit(1);
  const filaOrden = filasOrden[0];
  if (!filaOrden) return { status: 404, body: { error: "orden inexistente" } };

  const orden = ordenDeFila(filaOrden, []);
  if (orden.estado === "pagada") {
    return {
      status: 409,
      body: {
        error: "orden ya pagada",
        order_id: orden.id,
        estado: orden.estado,
        cash_movement_id: filaOrden.cashMovementId ?? null,
        fuente: "db",
      },
    };
  }
  const r = confirmar_pago({
    idempotencyKey: input.key,
    orden,
    versionEsperada: input.versionEsperada,
    ...(input.montoPagadoCentavos !== undefined ? { montoPagadoCentavos: input.montoPagadoCentavos } : {}),
    medio: input.medio,
    ...(input.nota !== undefined ? { nota: input.nota } : {}),
    ...(input.comprobanteRef !== undefined ? { comprobanteRef: input.comprobanteRef } : {}),
    rol: "dueno",
    actor: input.actor,
    origen: "web",
    ahoraMs: Date.now(),
    vistosPagos: new Map<string, PagoConfirmado>(),
  });
  if (!r.ok) return mapearFalloOrden(r);

  const montoEfectivo = r.efecto.egreso.monto_centavos;
  const categoriaCaja = categoria_caja_de_orden(orden.categoria);
  const claveOrden = clavePagoOrden(r.efecto.orden.id);

  if (orden.servicioId !== undefined) {
    if (!esUuid(orden.servicioId)) return { status: 422, body: { error: "servicio_id invalido" } };
    const filasBill = await tx
      .select()
      .from(utilityBills)
      .where(dondeTenant(utilityBills.tenantId, eq(utilityBills.id, orden.servicioId)))
      .for("update")
      .limit(1);
    const filaBill = filasBill[0];
    if (!filaBill) return { status: 404, body: { error: "factura de servicio inexistente" } };
    if (filaBill.estado === "pagada") return { status: 409, body: { error: "factura ya pagada" } };
    if (montoEfectivo !== BigInt(filaBill.montoCentavos)) {
      return { status: 422, body: { error: "la factura de servicio exige pago total" } };
    }
    const billAct = await tx
      .update(utilityBills)
      .set({ estado: "pagada" })
      .where(dondeTenant(utilityBills.tenantId, and(eq(utilityBills.id, filaBill.id), eq(utilityBills.estado, "pendiente"))))
      .returning({ id: utilityBills.id });
    if (!billAct[0]) return { status: 409, body: { error: "factura ya pagada" } };
  }

  if (orden.supplierInvoiceId !== undefined) {
    if (!esUuid(orden.supplierInvoiceId)) return { status: 422, body: { error: "supplier_invoice_id invalido" } };
    const filasFac = await tx
      .select()
      .from(supplierInvoices)
      .where(dondeTenant(supplierInvoices.tenantId, eq(supplierInvoices.id, orden.supplierInvoiceId)))
      .for("update")
      .limit(1);
    const filaFac = filasFac[0];
    if (!filaFac) return { status: 404, body: { error: "factura de proveedor inexistente" } };
    if (filaFac.tipo !== "factura") return { status: 422, body: { error: "no se paga una nota" } };

    const pagosFac = await tx
      .select({ montoCentavos: supplierPayments.montoCentavos })
      .from(supplierPayments)
      .where(dondeTenant(supplierPayments.tenantId, eq(supplierPayments.facturaId, filaFac.id)));
    const compFac = await tx
      .select({ totalCentavos: supplierInvoices.totalCentavos })
      .from(supplierInvoices)
      .where(dondeTenant(supplierInvoices.tenantId, eq(supplierInvoices.compensatoriaDe, filaFac.id)));

    let pagadoPrevio = 0n;
    for (const p of pagosFac) pagadoPrevio += BigInt(p.montoCentavos);
    let compensado = 0n;
    for (const nc of compFac) compensado += BigInt(nc.totalCentavos);

    const saldoPendiente = BigInt(filaFac.totalCentavos) - pagadoPrevio - compensado;
    if (saldoPendiente <= 0n) return { status: 409, body: { error: "factura ya saldada" } };
    if (montoEfectivo > saldoPendiente) {
      return { status: 409, body: { error: "pago excede saldo de la factura" } };
    }

    const pagoIns = await tx
      .insert(supplierPayments)
      .values(filaConTenant({
        idempotencyKey: claveOrden,
        facturaId: filaFac.id,
        supplierCuit: filaFac.supplierCuit,
        montoCentavos: montoEfectivo,
        metodo: r.efecto.egreso.metodo,
        categoriaId: categoriaCaja,
        creadoPor: input.actor,
        createdAt: new Date(),
      }))
      .onConflictDoNothing({ target: [supplierPayments.tenantId, supplierPayments.idempotencyKey] })
      .returning({ id: supplierPayments.id });
    if (!pagoIns[0]) return { status: 409, body: { error: "orden ya pagada" } };
  }

  const egresoRes = await registrarEgresoEnTx(tx, {
    key: claveOrden,
    montoCentavos: montoEfectivo,
    metodo: r.efecto.egreso.metodo,
    origen: "retiro",
    categoriaId: categoriaCaja,
  });

  const tocadas = await tx
    .update(paymentOrders)
    .set({
      estado: r.efecto.orden.estado,
      version: r.efecto.orden.version,
      cashMovementId: egresoRes.movimiento.id,
      paidAt: new Date(),
      paidAmountCentavos: r.efecto.orden.montoPagadoCentavos ?? null,
      paidMethod: r.efecto.orden.medioPagado ?? null,
      nota: r.efecto.orden.nota ?? null,
      comprobanteRef: r.efecto.orden.comprobanteRef ?? null,
      confirmadoPor: input.actor,
    })
    .where(
      dondeTenant(
        paymentOrders.tenantId,
        and(eq(paymentOrders.id, r.efecto.orden.id), eq(paymentOrders.version, input.versionEsperada)),
      ),
    )
    .returning({ id: paymentOrders.id });
  if (!tocadas[0]) throw VERSION_CONFLICT;

  await tx.insert(paymentOrderEvents).values({
    paymentOrderId: r.efecto.orden.id,
    deEstado: orden.estado,
    aEstado: r.efecto.orden.estado,
    version: r.efecto.orden.version,
    actor: input.actor,
    origen: "web",
  });

  return {
    status: 200,
    body: {
      order_id: r.efecto.orden.id,
      estado: r.efecto.orden.estado,
      cash_movement_id: egresoRes.movimiento.id,
      fuente: "db",
    },
  };
}

// ADR-0153 [plataforma]: confirmacion atomica en una tx con via unica de egreso, cash_movement_id y sin espejo con DB viva.
export async function confirmarPagoOrdenRepo(
  input: ConfirmarPagoOrdenInput,
  opciones: ConfirmarPagoOrdenOpciones = {},
): Promise<RespuestaRepo> {
  const db = dbVivaTenant();
  if (!db) {
    if (opciones.requerirDb) throw new BaseNoDisponible();
    const ordenes = crearAlmacenPaymentOrders();
    const pagosVistos = crearAlmacenPaymentPagosVistos();
    const enMemoria = ordenes.obtener(input.orderId);
    if (!enMemoria) return { status: 404, body: { error: "orden inexistente" } };
    if (enMemoria.estado === "pagada") {
      return { status: 409, body: { error: "orden ya pagada", order_id: enMemoria.id, estado: enMemoria.estado } };
    }

    const vistosTmp = new Map(pagosVistos.mapaVivo());
    const r = confirmar_pago({
      idempotencyKey: input.key,
      orden: enMemoria,
      versionEsperada: input.versionEsperada,
      ...(input.montoPagadoCentavos !== undefined ? { montoPagadoCentavos: input.montoPagadoCentavos } : {}),
      medio: input.medio,
      ...(input.nota !== undefined ? { nota: input.nota } : {}),
      ...(input.comprobanteRef !== undefined ? { comprobanteRef: input.comprobanteRef } : {}),
      rol: "dueno",
      actor: input.actor,
      origen: "web",
      ahoraMs: Date.now(),
      vistosPagos: vistosTmp,
    });
    if (!r.ok) return mapearFalloOrden(r);

    const montoEfectivo = r.efecto.egreso.monto_centavos;
    const categoriaCaja = categoria_caja_de_orden(enMemoria.categoria);
    const claveOrden = clavePagoOrden(r.efecto.orden.id);

    if (enMemoria.servicioId !== undefined) {
      if (!esUuid(enMemoria.servicioId)) return { status: 422, body: { error: "servicio_id invalido" } };
      const facturasServ = crearAlmacenFacturasServicio();
      const bill = facturasServ.obtener(enMemoria.servicioId);
      if (!bill) return { status: 404, body: { error: "factura de servicio inexistente" } };
      if (bill.estado === "pagada") return { status: 409, body: { error: "factura ya pagada" } };
      if (montoEfectivo !== bill.montoCentavos) {
        return { status: 422, body: { error: "la factura de servicio exige pago total" } };
      }
      const pagada = Object.freeze({ ...bill, estado: "pagada" as const });
      facturasServ.guardar(pagada.id, pagada);
      crearAlmacenFacturasServicioPorMensaje().guardar(pagada.messageId, pagada);
    }

    if (enMemoria.supplierInvoiceId !== undefined) {
      if (!esUuid(enMemoria.supplierInvoiceId)) return { status: 422, body: { error: "supplier_invoice_id invalido" } };
      const facturasProv = crearAlmacenFacturasProv();
      const pagosProv = crearAlmacenPagosProv();
      const fac = facturasProv.obtener(enMemoria.supplierInvoiceId);
      if (!fac) return { status: 404, body: { error: "factura de proveedor inexistente" } };
      if (fac.tipo !== "factura") return { status: 422, body: { error: "no se paga una nota" } };
      let pagadoPrevio = 0n;
      for (const p of pagosProv.comoMapaSoloLectura().values()) {
        if (p.facturaId === fac.id) pagadoPrevio += p.montoCentavos;
      }
      let compensado = 0n;
      for (const f of facturasProv.comoMapaSoloLectura().values()) {
        if (f.compensatoriaDe === fac.id) compensado += f.totalCentavos;
      }
      const saldoPendiente = fac.totalCentavos - pagadoPrevio - compensado;
      if (saldoPendiente <= 0n) return { status: 409, body: { error: "factura ya saldada" } };
      if (montoEfectivo > saldoPendiente) {
        return { status: 409, body: { error: "pago excede saldo de la factura" } };
      }
      const ahoraIso = new Date().toISOString();
      pagosProv.guardar(claveOrden, {
        id: `pag-${claveOrden}`,
        idempotencyKey: claveOrden,
        facturaId: fac.id,
        supplierCuit: fac.supplierCuit,
        montoCentavos: montoEfectivo,
        metodo: r.efecto.egreso.metodo,
        creadoPor: input.actor,
        fechaIso: fechaAR(new Date()),
        creadoEn: ahoraIso,
      });
    }

    const egresoRes = await registrarEgresoEnTx(null, {
      key: claveOrden,
      montoCentavos: montoEfectivo,
      metodo: r.efecto.egreso.metodo,
      origen: "retiro",
      categoriaId: categoriaCaja,
    });
    pagosVistos.guardar(input.key, r.efecto);
    ordenes.guardar(input.orderId, r.efecto.orden);
    return {
      status: 200,
      body: {
        order_id: r.efecto.orden.id,
        estado: r.efecto.orden.estado,
        cash_movement_id: egresoRes.movimiento.id,
      },
    };
  }

  try {
    if (opciones.tx) return await ejecutarConfirmarPagoOrdenEnTx(opciones.tx, input);
    return await db.transaction((tx) => ejecutarConfirmarPagoOrdenEnTx(tx, input));
  } catch (e) {
    if (e === VERSION_CONFLICT) return { status: 409, body: { error: "version desactualizada" } };
    throw e;
  }
}

export interface SugerirNotifInput {
  readonly texto: string;
  readonly notifId: string;
  readonly hoyIso?: string | undefined;
  readonly ventanaDias?: number | undefined;
}

// Dado el texto de una notificacion bancaria sugiere ordenes en
// preparada|vencida con monto exacto y vencimiento ±2 dias. SOLO sugiere:
// jamas confirma ni paga.
export async function sugerirDesdeNotifRepo(input: {
  texto: unknown;
  notifId: unknown;
  hoyIso: unknown;
  ventanaDias: unknown;
}): Promise<RespuestaRepo> {
  const { texto, notifId, hoyIso: hoyIsoRaw, ventanaDias: ventanaRaw } = input;
  if (typeof texto !== "string" || texto.trim().length === 0 || texto.length > 2000) {
    return { status: 422, body: { error: "texto requerido (1-2000)" } };
  }
  if (typeof notifId !== "string" || notifId.length === 0 || notifId.length > 128) {
    return { status: 422, body: { error: "notif_id requerido (1-128)" } };
  }
  const hoyIso = typeof hoyIsoRaw === "string" ? hoyIsoRaw : fechaAR(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hoyIso)) {
    return { status: 422, body: { error: "hoy_iso YYYY-MM-DD" } };
  }
  const ventana = ventanaRaw === undefined ? 2 : ventanaRaw;
  if (typeof ventana !== "number" || !Number.isInteger(ventana) || ventana < 0 || ventana > 30) {
    return { status: 422, body: { error: "ventana_dias 0-30" } };
  }
  const clave = claveNotif(notifId);
  const previo = notifVistos.get(clave);
  if (previo !== undefined) {
    return { status: 409, body: { error: "notif_id repetida", original: previo } };
  }
  const p = parsear_notif_bancaria(texto, hoyIso);
  if (!p.ok) return { status: 422, body: { error: p.error } };
  const ordenes = await listarOrdenesSugerencia();
  const m = matchear_notif(p.notif, ordenes, ventana);
  const respuesta = {
    notif: {
      banco: p.notif.banco,
      monto_centavos: p.notif.montoCentavos.toString(),
      fecha_iso: p.notif.fechaIso,
      referencia: p.notif.referencia,
    },
    candidatos: m.candidatos,
    evaluadas: m.evaluadas,
  };
  notifVistos.set(clave, respuesta);
  return { status: 200, body: respuesta as unknown as Record<string, unknown> };
}

async function listarOrdenesSugerencia(): Promise<PaymentOrder[]> {
  const ordenes = crearAlmacenPaymentOrders();
  const db = dbVivaTenant();
  if (!db) return [...ordenes.comoMapaSoloLectura().values()];
  try {
    const filas = await db.select().from(paymentOrders).where(dondeTenant(paymentOrders.tenantId));
    const union = new Map<string, PaymentOrder>();
    for (const o of ordenes.comoMapaSoloLectura().values()) union.set(o.id, o);
    for (const f of filas) {
      if (!union.has(f.id)) union.set(f.id, ordenDeFila(f, []));
    }
    return [...union.values()];
  } catch (e) {
    ordenes.anteFalloPersistencia(e);
    return [...ordenes.comoMapaSoloLectura().values()];
  }
}

// Órdenes para el job de vencimientos (PERS2-S19, OP11): payment_orders del
// tenant con DB viva (con sus eventos), memoria particionada solo en single
// sin base. En multi sin base propaga BaseNoDisponible.
export async function listarOrdenesJob(): Promise<PaymentOrder[]> {
  const ordenes = crearAlmacenPaymentOrders();
  const db = dbVivaTenant();
  if (!db) return [...ordenes.comoMapaSoloLectura().values()];
  try {
    const filas = await db.select().from(paymentOrders).where(dondeTenant(paymentOrders.tenantId));
    const union = new Map<string, PaymentOrder>();
    for (const o of ordenes.comoMapaSoloLectura().values()) union.set(o.id, o);
    for (const f of filas) {
      if (!union.has(f.id)) union.set(f.id, ordenDeFila(f, await eventosDeOrden(db, f.id)));
    }
    return [...union.values()];
  } catch (e) {
    ordenes.anteFalloPersistencia(e);
    return [...ordenes.comoMapaSoloLectura().values()];
  }
}

// Persiste el paso a vencida que calcula el job (PERS2-S19, OP11): estado y
// versión en payment_orders + evento en payment_order_events, con espejo en
// memoria. En multi sin base propaga BaseNoDisponible.
export async function persistirOrdenesVencidas(input: {
  actualizadas: ReadonlyArray<PaymentOrder>;
  vencidasIds: ReadonlyArray<string>;
  hoyMs: number;
}): Promise<void> {
  const marcadas = new Set(input.vencidasIds);
  const ordenes = crearAlmacenPaymentOrders();
  const db = dbVivaTenant();
  if (!db) {
    for (const o of input.actualizadas) {
      if (marcadas.has(o.id)) ordenes.guardar(o.id, o);
    }
    return;
  }
  try {
    for (const o of input.actualizadas) {
      if (!marcadas.has(o.id)) continue;
      ordenes.guardar(o.id, o);
      if (!esUuid(o.id)) continue;
      await db
        .update(paymentOrders)
        .set({ estado: "vencida", version: o.version })
        .where(dondeTenant(paymentOrders.tenantId, eq(paymentOrders.id, o.id)));
      await db.insert(paymentOrderEvents).values({
        paymentOrderId: o.id,
        deEstado: "preparada",
        aEstado: "vencida",
        version: o.version,
        actor: "sistema",
        origen: "sistema",
      });
    }
  } catch (e) {
    ordenes.anteFalloPersistencia(e);
    for (const o of input.actualizadas) {
      if (marcadas.has(o.id)) ordenes.guardar(o.id, o);
    }
  }
}

export interface AltaPayeeInput {
  readonly id: string;
  readonly nombre: string;
  readonly tipo: Payee["tipo"];
  readonly medioPreferido: Payee["medioPreferido"];
  readonly alias?: string | undefined;
  readonly cbu?: string | undefined;
  readonly cuit?: string | undefined;
  readonly linkPagoUrl?: string | undefined;
}

export type AltaPayeeResultado =
  | { ok: true; payeeId: string; nombre: string; fuente: "db" | "memoria" }
  | { ok: false; codigo: "DUPLICADO" | "NO_VALIDO"; status: number; error: string };

// Alta de beneficiario OP6 (anti-duplicado alias/CBU/CUIT). DB primero via
// dbVivaTenant() con union del espejo en memoria para el anti-duplicado;
// solo en single sin base usa la memoria particionada. En multi sin base
// dbVivaTenant lanza BaseNoDisponible y se propaga (la ruta responde 503).
export async function altaPayee(input: AltaPayeeInput): Promise<AltaPayeeResultado> {
  const payeesAlm = crearAlmacenPayees();
  const db = dbVivaTenant();
  const existentes = async (): Promise<Payee[]> => {
    const vivos = [...payeesAlm.comoMapaSoloLectura().values()];
    if (!db) return vivos;
    try {
      const filas = await db.select().from(payees).where(dondeTenant(payees.tenantId, eq(payees.activo, true)));
      const union = new Map<string, Payee>();
      for (const p of vivos) union.set(p.id, p);
      for (const f of filas) {
        if (!union.has(f.id)) union.set(f.id, payeeDeFila(f));
      }
      return [...union.values()];
    } catch (e) {
      payeesAlm.anteFalloPersistencia(e);
      return vivos;
    }
  };
  const r = crear_payee({
    id: input.id,
    nombre: input.nombre,
    tipo: input.tipo,
    medioPreferido: input.medioPreferido,
    ...(input.alias !== undefined ? { alias: input.alias } : {}),
    ...(input.cbu !== undefined ? { cbu: input.cbu } : {}),
    ...(input.cuit !== undefined ? { cuit: input.cuit } : {}),
    ...(input.linkPagoUrl !== undefined ? { linkPagoUrl: input.linkPagoUrl } : {}),
    existentes: await existentes(),
  });
  if (!r.ok) {
    return { ok: false, codigo: r.codigo === "DUPLICADO" ? "DUPLICADO" : "NO_VALIDO", status: r.status, error: r.error };
  }
  if (!db) {
    payeesAlm.guardar(r.payee.id, r.payee);
    return { ok: true, payeeId: r.payee.id, nombre: r.payee.nombre, fuente: "memoria" };
  }
  try {
    await db
      .insert(payees)
      .values({
        tenantId: tenantIdFila(),
        id: r.payee.id,
        nombre: r.payee.nombre,
        tipo: r.payee.tipo,
        ...(r.payee.cuit !== undefined ? { cuit: r.payee.cuit } : {}),
        ...(r.payee.cbu !== undefined ? { cbu: r.payee.cbu } : {}),
        ...(r.payee.alias !== undefined ? { alias: r.payee.alias } : {}),
        medioPreferido: r.payee.medioPreferido,
        ...(r.payee.linkPagoUrl !== undefined ? { linkPagoUrl: r.payee.linkPagoUrl } : {}),
      })
      .onConflictDoNothing();
    payeesAlm.guardar(r.payee.id, r.payee);
    return { ok: true, payeeId: r.payee.id, nombre: r.payee.nombre, fuente: "db" };
  } catch (e) {
    payeesAlm.anteFalloPersistencia(e);
    payeesAlm.guardar(r.payee.id, r.payee);
    return { ok: true, payeeId: r.payee.id, nombre: r.payee.nombre, fuente: "memoria" };
  }
}
