import { and, eq } from "drizzle-orm";
import { serviceAccounts, utilityBills } from "../../db/schema-servicios.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import { dondeTenant, tenantIdFila } from "../tenant.js";
import {
  crearAlmacenCuentasServicio,
  crearAlmacenFacturasServicio,
  crearAlmacenFacturasServicioPorMensaje,
} from "./_almacen.js";
import type { Servicio } from "../../modules/utilities/cuentas.js";
import { crear_cuenta, es_cuenta_duplicada, type CuentaExistente, type CuentaServicio } from "../../modules/utilities/cuentas.js";
import type { Medio } from "../validation.js";
import {
  categoria_para,
  pagar_servicio,
  registrar_factura,
  type AdvertenciaFactura,
  type EstadoGuardado,
  type FacturaServicio,
  type OrigenExtraccion,
  type ConfianzaCampo,
} from "../../modules/utilities/facturas_servicios.js";
import { registrarEgresoEnTx } from "./caja.js";
import type { CategoriaCaja } from "../../modules/cash/caja.js";
import type { TxCaja } from "./movimientos-caja.js";

// PERS2-S16 (ADR-0058): facturas de servicios (alta idempotente por
// message-id, vencimientos, pago con su egreso). DB primero via
// dbVivaTenant(); solo en single sin base usa la memoria particionada. En
// multi sin base dbVivaTenant lanza BaseNoDisponible y se propaga (503).

function esConflictoUnico(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: unknown }).code === "23505";
}

export interface FacturaNueva {
  readonly accountId: string;
  readonly messageId: string;
  readonly periodo: string;
  readonly vencimiento: string;
  readonly montoCentavos: bigint;
  readonly necesitaRevision: boolean;
  readonly origen: OrigenExtraccion;
  readonly confianzaMonto: ConfianzaCampo;
  readonly confianzaVencimiento: ConfianzaCampo;
  readonly canal?: "manual" | "gmail" | "whatsapp" | "web" | "email_reenvio" | "reenvio";
  readonly gmailAttachmentId?: string | null;
  readonly attachmentSha256?: string | null;
}

export interface RegistrarFacturaOpciones {
  readonly requerirDb?: boolean;
}

export type RegistrarFacturaResultado =
  | { ok: true; factura: FacturaServicio; advertencias: ReadonlyArray<AdvertenciaFactura>; fuente: "db" | "memoria" }
  | { ok: false; codigo: "MENSAJE_REPETIDO"; error: string }
  | { ok: false; codigo: "NO_VALIDO"; status: 422; error: string };

function espejoFactura(factura: FacturaServicio): void {
  crearAlmacenFacturasServicio().guardar(factura.id, factura);
  // Sin tabla propia: el indice por message-id vive solo en memoria.
  crearAlmacenFacturasServicioPorMensaje().guardar(factura.messageId, factura);
}

// Alta CS9.1: message-id UNIQUE. Retry identico => 409 con el original.
export async function registrarFactura(
  input: FacturaNueva,
  opciones: RegistrarFacturaOpciones = {},
): Promise<RegistrarFacturaResultado> {
  const facturasPorMensaje = crearAlmacenFacturasServicioPorMensaje();
  const r = registrar_factura(
    {
      accountId: input.accountId,
      messageId: input.messageId,
      periodo: input.periodo,
      vencimiento: input.vencimiento,
      montoCentavos: input.montoCentavos,
      necesitaRevision: input.necesitaRevision,
      origen: input.origen,
      confianzaMonto: input.confianzaMonto,
      confianzaVencimiento: input.confianzaVencimiento,
    },
    facturasPorMensaje.comoMapaSoloLectura(),
  );
  if (r.status === 409) return { ok: false, codigo: "MENSAJE_REPETIDO", error: r.error };
  if (r.status !== 201) return { ok: false, codigo: "NO_VALIDO", status: 422, error: r.error };

  const db = dbVivaTenant();
  if (!db) {
    if (opciones.requerirDb) throw new BaseNoDisponible();
    espejoFactura(r.factura);
    return { ok: true, factura: r.factura, advertencias: r.advertencias, fuente: "memoria" };
  }
  try {
    const previo = await db.select().from(utilityBills).where(dondeTenant(utilityBills.tenantId, eq(utilityBills.messageId, input.messageId))).limit(1);
    if (previo[0]) {
      const f = filaAFactura(previo[0]);
      espejoFactura(f);
      return { ok: false, codigo: "MENSAJE_REPETIDO", error: "message-id repetido" };
    }
    await db.insert(utilityBills).values({
        tenantId: tenantIdFila(),
      id: r.factura.id,
      accountId: r.factura.accountId,
      messageId: r.factura.messageId,
      periodo: r.factura.periodo,
      vencimiento: r.factura.vencimiento,
      montoCentavos: r.factura.montoCentavos,
      estado: "pendiente",
      necesitaRevision: r.factura.necesitaRevision,
      origen: r.factura.origen,
      confianza: { monto: r.factura.confianzaMonto, vencimiento: r.factura.confianzaVencimiento },
      canal: input.canal ?? "manual",
      gmailAttachmentId: input.gmailAttachmentId ?? null,
      attachmentSha256: input.attachmentSha256 ?? null,
    });
    espejoFactura(r.factura);
    return { ok: true, factura: r.factura, advertencias: r.advertencias, fuente: "db" };
  } catch (e) {
    if (opciones.requerirDb) {
      if (esConflictoUnico(e)) {
        try {
          const previo = await db.select().from(utilityBills).where(dondeTenant(utilityBills.tenantId, eq(utilityBills.messageId, input.messageId))).limit(1);
          if (previo[0]) {
            const f = filaAFactura(previo[0]);
            espejoFactura(f);
            return { ok: false, codigo: "MENSAJE_REPETIDO", error: "message-id repetido" };
          }
        } catch {
          throw new BaseNoDisponible();
        }
      }
      throw new BaseNoDisponible();
    }
    if (esConflictoUnico(e)) {
      try {
        const previo = await db.select().from(utilityBills).where(dondeTenant(utilityBills.tenantId, eq(utilityBills.messageId, input.messageId))).limit(1);
        if (previo[0]) {
          const f = filaAFactura(previo[0]);
          espejoFactura(f);
          return { ok: false, codigo: "MENSAJE_REPETIDO", error: "message-id repetido" };
        }
      } catch (e2) {
        facturasPorMensaje.anteFalloPersistencia(e2);
      }
      facturasPorMensaje.anteFalloPersistencia(e);
    } else {
      facturasPorMensaje.anteFalloPersistencia(e);
    }
    espejoFactura(r.factura);
    return { ok: true, factura: r.factura, advertencias: r.advertencias, fuente: "memoria" };
  }
}

type FilaFactura = typeof utilityBills.$inferSelect;

function filaAFactura(f: FilaFactura): FacturaServicio {
  const confianza = (f.confianza ?? {}) as { monto?: ConfianzaCampo; vencimiento?: ConfianzaCampo };
  return {
    id: f.id,
    accountId: f.accountId,
    messageId: f.messageId,
    periodo: f.periodo,
    vencimiento: f.vencimiento,
    montoCentavos: BigInt(f.montoCentavos),
    estado: f.estado as EstadoGuardado,
    necesitaRevision: f.necesitaRevision,
    origen: f.origen as OrigenExtraccion,
    confianzaMonto: confianza.monto ?? "alta",
    confianzaVencimiento: confianza.vencimiento ?? "alta",
  };
}

// Vencimientos: todas las facturas del tenant con DB viva, memoria
// particionada solo en single sin base. En multi sin base propaga.
export async function listarFacturas(): Promise<FacturaServicio[]> {  const db = dbVivaTenant();
  const facturas = crearAlmacenFacturasServicio();
  if (!db) return [...facturas.comoMapaSoloLectura().values()];
  try {
    const filas = await db.select().from(utilityBills).where(dondeTenant(utilityBills.tenantId));
    return filas.map(filaAFactura);
  } catch (e) {
    facturas.anteFalloPersistencia(e);
    return [...facturas.comoMapaSoloLectura().values()];
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esUuid(valor: string): boolean {
  return UUID_RE.test(valor);
}

export function clavePagoServicio(billId: string): string {
  return `servicio-pago:${billId}`;
}

export interface PagoServicioInput {
  readonly billId: string;
  readonly servicio: Servicio;
  readonly proveedor: string;
  readonly numeroCuenta: string | null;
  readonly medio: Medio;
  readonly notaExtra?: string | undefined;
}

export interface PagarFacturaOpciones {
  readonly requerirDb?: boolean;
  readonly tx?: TxCaja;
}

export type PagarFacturaResultado =
  | { ok: true; billId: string; estado: EstadoGuardado }
  | { ok: false; codigo: "NO_ENCONTRADA"; error: string }
  | { ok: false; codigo: "YA_PAGADA"; error: string }
  | { ok: false; codigo: "NO_VALIDO"; status: 422; error: string };

async function ejecutarPagoEnTx(tx: TxCaja, input: PagoServicioInput): Promise<PagarFacturaResultado> {
  const filas = await tx
    .select()
    .from(utilityBills)
    .where(dondeTenant(utilityBills.tenantId, eq(utilityBills.id, input.billId)))
    .for("update")
    .limit(1);
  const fila = filas[0];
  if (!fila) return { ok: false, codigo: "NO_ENCONTRADA", error: "factura inexistente" };
  const factura = filaAFactura(fila);
  const r = pagar_servicio(factura, {
    servicio: input.servicio,
    proveedor: input.proveedor,
    numeroCuenta: input.numeroCuenta,
    medio: input.medio,
    ...(input.notaExtra !== undefined ? { notaExtra: input.notaExtra } : {}),
  });
  if (r.status === 409) return { ok: false, codigo: "YA_PAGADA", error: r.error };
  if (r.status !== 200) return { ok: false, codigo: "NO_VALIDO", status: 422, error: r.error };

  const actualizadas = await tx
    .update(utilityBills)
    .set({ estado: "pagada" })
    .where(dondeTenant(utilityBills.tenantId, and(eq(utilityBills.id, r.factura.id), eq(utilityBills.estado, "pendiente"))))
    .returning({ id: utilityBills.id });
  if (!actualizadas[0]) return { ok: false, codigo: "YA_PAGADA", error: "factura ya pagada" };

  await registrarEgresoEnTx(tx, {
    key: clavePagoServicio(r.factura.id),
    montoCentavos: r.egreso.monto_centavos,
    metodo: r.egreso.metodo,
    origen: r.egreso.origen,
    categoriaId: categoria_para(input.servicio) as CategoriaCaja,
  });
  return { ok: true, billId: r.factura.id, estado: r.factura.estado };
}

// ADR-0153 [plataforma]: pago total en una tx con clave determinista y sin espejo en memoria con DB viva.
export async function pagarFactura(
  input: PagoServicioInput,
  opciones: PagarFacturaOpciones = {},
): Promise<PagarFacturaResultado> {
  const db = dbVivaTenant();
  if (!db) {
    if (opciones.requerirDb) throw new BaseNoDisponible();
    const facturas = crearAlmacenFacturasServicio();
    const factura = facturas.obtener(input.billId) ?? null;
    if (!factura) return { ok: false, codigo: "NO_ENCONTRADA", error: "factura inexistente" };
    const r = pagar_servicio(factura, {
      servicio: input.servicio,
      proveedor: input.proveedor,
      numeroCuenta: input.numeroCuenta,
      medio: input.medio,
      ...(input.notaExtra !== undefined ? { notaExtra: input.notaExtra } : {}),
    });
    if (r.status === 409) return { ok: false, codigo: "YA_PAGADA", error: r.error };
    if (r.status !== 200) return { ok: false, codigo: "NO_VALIDO", status: 422, error: r.error };
    await registrarEgresoEnTx(null, {
      key: clavePagoServicio(r.factura.id),
      montoCentavos: r.egreso.monto_centavos,
      metodo: r.egreso.metodo,
      origen: r.egreso.origen,
      categoriaId: categoria_para(input.servicio) as CategoriaCaja,
    });
    espejoFactura(r.factura);
    return { ok: true, billId: r.factura.id, estado: r.factura.estado };
  }
  if (!esUuid(input.billId)) return { ok: false, codigo: "NO_ENCONTRADA", error: "factura inexistente" };
  if (opciones.tx) return ejecutarPagoEnTx(opciones.tx, input);
  return db.transaction((tx) => ejecutarPagoEnTx(tx, input));
}

// Cuentas para el job de vencimientos (PERS2-S19): service_accounts del
// tenant con DB viva, memoria particionada solo en single sin base. En
// multi sin base propaga BaseNoDisponible.
export async function listarCuentas(): Promise<Map<string, { proveedor: string; servicio: string }>> {
  const db = dbVivaTenant();
  const cuentas = crearAlmacenCuentasServicio();
  if (!db) {
    return new Map([...cuentas.comoMapaSoloLectura().values()].map((c) => [c.id, { proveedor: c.proveedor, servicio: c.servicio }]));
  }
  try {
    const filas = await db.select({ id: serviceAccounts.id, proveedor: serviceAccounts.proveedor, servicio: serviceAccounts.servicio }).from(serviceAccounts).where(dondeTenant(serviceAccounts.tenantId));
    return new Map(filas.map((f) => [f.id, { proveedor: f.proveedor, servicio: f.servicio }]));
  } catch (e) {
    cuentas.anteFalloPersistencia(e);
    return new Map([...cuentas.comoMapaSoloLectura().values()].map((c) => [c.id, { proveedor: c.proveedor, servicio: c.servicio }]));
  }
}

export interface AltaCuentaInput {
  readonly servicio: Servicio;
  readonly proveedor: string;
  readonly titular: string;
  readonly numeroCuenta?: string | undefined;
  readonly alias?: string | undefined;
  readonly vencimientoTipicoDia?: number | undefined;
  readonly emailOrigen?: string | undefined;
  readonly medioHabitual?: "Efectivo" | "Debito" | "Mercado Pago" | "QR" | "Transferencia" | undefined;
  readonly debitoAutomatico: boolean;
}

export type AltaCuentaResultado =
  | { ok: true; accountId: string; servicio: Servicio; fuente: "db" | "memoria" }
  | { ok: false; codigo: "DUPLICADA" | "NO_VALIDA"; status: number; error: string };

// Alta de cuenta de servicio CS8 (anti-duplicada). DB primero via
// dbVivaTenant() con union del espejo en memoria para el anti-duplicado;
// solo en single sin base usa la memoria particionada. En multi sin base
// dbVivaTenant lanza BaseNoDisponible y se propaga (la ruta responde 503).
export async function altaCuenta(input: AltaCuentaInput): Promise<AltaCuentaResultado> {
  const db = dbVivaTenant();
  const cuentas = crearAlmacenCuentasServicio();
  const existentes = async (): Promise<CuentaExistente[]> => {
    const vivas = [...cuentas.comoMapaSoloLectura().values()].map((c) => ({
      servicio: c.servicio,
      proveedor: c.proveedor,
      titular: c.titular,
      numeroCuenta: c.numeroCuenta,
    }));
    if (!db) return vivas;
    try {
      const filas = await db
        .select({ servicio: serviceAccounts.servicio, proveedor: serviceAccounts.proveedor, titular: serviceAccounts.titular, numeroCuenta: serviceAccounts.numeroCuenta })
        .from(serviceAccounts).where(dondeTenant(serviceAccounts.tenantId));
      const union = new Map<string, CuentaExistente>();
      for (const e of vivas) union.set(`${e.servicio}|${e.proveedor}|${e.titular}|${e.numeroCuenta ?? ""}`, e);
      for (const f of filas) {
        union.set(`${f.servicio}|${f.proveedor}|${f.titular}|${f.numeroCuenta ?? ""}`, {
          servicio: f.servicio,
          proveedor: f.proveedor,
          titular: f.titular,
          numeroCuenta: f.numeroCuenta,
        });
      }
      return [...union.values()];
    } catch (e) {
      cuentas.anteFalloPersistencia(e);
      return vivas;
    }
  };
  const r = crear_cuenta(
    {
      servicio: input.servicio,
      proveedor: input.proveedor,
      titular: input.titular,
      ...(input.numeroCuenta !== undefined ? { numeroCuenta: input.numeroCuenta } : {}),
      ...(input.alias !== undefined ? { alias: input.alias } : {}),
      ...(input.vencimientoTipicoDia !== undefined ? { vencimientoTipicoDia: input.vencimientoTipicoDia } : {}),
      ...(input.emailOrigen !== undefined ? { emailOrigen: input.emailOrigen } : {}),
      ...(input.medioHabitual !== undefined ? { medioHabitual: input.medioHabitual } : {}),
      debitoAutomatico: input.debitoAutomatico,
    },
    await existentes(),
  );
  if (!r.ok) {
    return { ok: false, codigo: r.codigo === "DUPLICADA" ? "DUPLICADA" : "NO_VALIDA", status: r.status, error: r.error };
  }
  if (!db) {
    cuentas.guardar(r.cuenta.id, r.cuenta);
    return { ok: true, accountId: r.cuenta.id, servicio: r.cuenta.servicio, fuente: "memoria" };
  }
  try {
    if (await esCuentaDuplicadaEnDb(db, r.cuenta)) {
      return { ok: false, codigo: "DUPLICADA", status: 409, error: "cuenta de servicio duplicada" };
    }
    await db
      .insert(serviceAccounts)
      .values({
        tenantId: tenantIdFila(),
        id: r.cuenta.id,
        servicio: r.cuenta.servicio,
        proveedor: r.cuenta.proveedor,
        titular: r.cuenta.titular,
        numeroCuenta: r.cuenta.numeroCuenta,
        alias: r.cuenta.alias,
        vencimientoTipicoDia: r.cuenta.vencimientoTipicoDia,
        emailOrigen: r.cuenta.emailOrigen,
        medioHabitual: r.cuenta.medioHabitual,
        debitoAutomatico: r.cuenta.debitoAutomatico,
      })
      .onConflictDoNothing();
    cuentas.guardar(r.cuenta.id, r.cuenta);
    return { ok: true, accountId: r.cuenta.id, servicio: r.cuenta.servicio, fuente: "db" };
  } catch (e) {
    cuentas.anteFalloPersistencia(e);
    cuentas.guardar(r.cuenta.id, r.cuenta);
    return { ok: true, accountId: r.cuenta.id, servicio: r.cuenta.servicio, fuente: "memoria" };
  }
}

async function esCuentaDuplicadaEnDb(db: TenantDb, cuenta: CuentaServicio): Promise<boolean> {
  const filas = await db
    .select({ servicio: serviceAccounts.servicio, proveedor: serviceAccounts.proveedor, titular: serviceAccounts.titular, numeroCuenta: serviceAccounts.numeroCuenta })
    .from(serviceAccounts).where(dondeTenant(serviceAccounts.tenantId));
  return es_cuenta_duplicada(
    { servicio: cuenta.servicio, proveedor: cuenta.proveedor, titular: cuenta.titular, numeroCuenta: cuenta.numeroCuenta },
    filas.map((f) => ({ servicio: f.servicio, proveedor: f.proveedor, titular: f.titular, numeroCuenta: f.numeroCuenta })),
  );
}

export interface CuentaVista {
  account_id: string;
  servicio: string;
  proveedor: string;
  titular: string;
  alias: string | null;
  activa: boolean;
}

// Lista CS7 para el panel (sin emails ni montos): union del espejo en
// memoria y service_accounts con DB viva; memoria solo en single sin base.
export async function listarCuentasDetalle(): Promise<CuentaVista[]> {
  const db = dbVivaTenant();
  const cuentas = crearAlmacenCuentasServicio();
  if (!db) return [...cuentas.comoMapaSoloLectura().values()].map(aVista);
  try {
    const filas = await db.select().from(serviceAccounts).where(dondeTenant(serviceAccounts.tenantId));
    const union = new Map<string, CuentaVista>();
    for (const c of cuentas.comoMapaSoloLectura().values()) union.set(c.id, aVista(c));
    for (const f of filas) {
      if (!union.has(f.id)) {
        union.set(f.id, { account_id: f.id, servicio: f.servicio, proveedor: f.proveedor, titular: f.titular, alias: f.alias, activa: f.activa ?? true });
      }
    }
    return [...union.values()];
  } catch (e) {
    cuentas.anteFalloPersistencia(e);
    return [...cuentas.comoMapaSoloLectura().values()].map(aVista);
  }
}

function aVista(c: CuentaServicio): CuentaVista {
  return { account_id: c.id, servicio: c.servicio, proveedor: c.proveedor, titular: c.titular, alias: c.alias, activa: c.activa };
}

export interface MetadatosFacturaServicio {
  readonly billId: string;
  readonly servicio: string;
  readonly proveedor: string;
  readonly cuenta: string | null;
  readonly vencimiento: string;
  readonly montoCentavos: bigint;
  readonly periodo: string;
}

export async function obtenerMetadatosFacturaServicio(
  billId: string,
): Promise<MetadatosFacturaServicio | null> {
  const db = dbVivaTenant();
  if (db) {
    const [factura] = await db
      .select()
      .from(utilityBills)
      .where(dondeTenant(utilityBills.tenantId, eq(utilityBills.id, billId)))
      .limit(1);
    if (!factura) return null;
    const [cuenta] = await db
      .select()
      .from(serviceAccounts)
      .where(dondeTenant(serviceAccounts.tenantId, eq(serviceAccounts.id, factura.accountId)))
      .limit(1);
    if (!cuenta) return null;
    return {
      billId: factura.id,
      servicio: cuenta.servicio,
      proveedor: cuenta.proveedor,
      cuenta: cuenta.numeroCuenta ?? cuenta.alias ?? cuenta.titular,
      vencimiento: factura.vencimiento,
      montoCentavos: BigInt(factura.montoCentavos),
      periodo: factura.periodo,
    };
  }
  const factura = crearAlmacenFacturasServicio().obtener(billId);
  if (!factura) return null;
  const cuenta = crearAlmacenCuentasServicio().obtener(factura.accountId);
  if (!cuenta) return null;
  return {
    billId: factura.id,
    servicio: cuenta.servicio,
    proveedor: cuenta.proveedor,
    cuenta: cuenta.numeroCuenta ?? cuenta.alias ?? cuenta.titular,
    vencimiento: factura.vencimiento,
    montoCentavos: factura.montoCentavos,
    periodo: factura.periodo,
  };
}
