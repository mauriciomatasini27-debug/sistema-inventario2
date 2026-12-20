import { and, eq } from "drizzle-orm";
import { dondeTenant, filaConTenant } from "../tenant-scope.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import type { Medio } from "../validation.js";
import {
  crearAlmacenBorradores,
  crearAlmacenBorradorVistos,
  crearAlmacenFacturasProv,
  crearAlmacenOrderVistos,
  crearAlmacenPagosProv,
  crearAlmacenPurchaseOrders,
  crearListaSupplierMatchLog,
  type AlmacenVivo,
  type ListaAlmacen,
} from "./_almacen.js";
import type { Borrador } from "../../modules/purchases/facturas.js";
import {
  confirmarBorrador,
  descartarBorrador,
  editarBorrador,
  estadoCuenta,
  ingerirBorrador,
  registrarPago,
  type ConfianzaPorCampo,
  type Factura,
  type ItemBorrador,
  type PagoProveedor,
  type ParcheBorrador,
  type RegistrarPagoInput,
} from "../../modules/purchases/facturas.js";
import { cerrarOrden, type PurchaseOrder } from "../../modules/purchases/proveedores.js";
import {
  matchearBorrador,
  vincular_auto,
  type MatchLogEntry,
  type OrdenMatchable,
} from "../../modules/purchases/matching.js";
import { normalizarCuit } from "../../modules/purchases/proveedores.js";
import {
  facturaDeFila,
  itemsADb,
  leerBorradorPorId,
  leerBorradorPorKey,
  leerFacturasPorCuit,
  leerOrdenCompleta,
  leerOrdenesDb,
  leerPagosPorCuit,
  pagoDeFila,
  unionOrdenes,
} from "../compras-db.js";
import {
  purchaseOrders,
  supplierDrafts,
  supplierInvoices,
  supplierMatchLog,
  supplierPayments,
} from "../../db/schema-proveedores.js";
import { registrarEgresoEnTx } from "./caja.js";
import type { TxCaja } from "./movimientos-caja.js";
import { escribirCostosCompraEnTx, espejarCostosCompraEnMemoria, type CostoCompraEntrada } from "./precios.js";

// PERS2-S14 (ADR-0057): borradores, confirmacion, descarte, matching, cuenta
// corriente y pagos a proveedores. DB primero via dbVivaTenant(); solo en
// single sin base usa la memoria particionada. En multi sin base

export interface RespuestaRepo {
  status: number;
  body: Record<string, unknown>;
}

// Centinela: el borrador se resolvio entre la validacion y la tx (carrera o
// replay en frio). La tx revierte y la ruta responde 409.
const RESUELTO = { resuelto: true };

export interface IngestaBorradorInput {
  readonly key: string;
  readonly origen: Borrador["origen"];
  readonly bytesRef: string;
  readonly esComprobante: boolean;
  readonly cuitTexto?: string | undefined;
  readonly nombreProveedor?: string | undefined;
  readonly fechaTexto?: string | undefined;
  readonly totalTexto?: string | undefined;
  readonly items?: ReadonlyArray<ItemBorrador> | undefined;
  readonly fotoPendiente: boolean;
  readonly ahoraIso: string;
}

function costosDesdeFactura(factura: Factura): CostoCompraEntrada[] {
  if (factura.tipo !== "factura") return [];
  const out: CostoCompraEntrada[] = [];
  for (const it of factura.items) {
    if (it.sku === null || it.cantidad < 1 || it.subtotalCentavos <= 0n) continue;
    const costo = it.subtotalCentavos / BigInt(it.cantidad);
    if (costo <= 0n) continue;
    out.push({
      sku: it.sku,
      costoCentavos: costo,
      qty: it.cantidad,
      motivo: `factura ${factura.id}`,
    });
  }
  return out;
}

// Ingesta FP (foto bot -> OCR sugerencia). Borrador MUTABLE; clave repetida
// => 200 con existente. DB-first con pre-check por idempotency-key.
export async function ingerirBorradorRepo(input: IngestaBorradorInput): Promise<RespuestaRepo> {
  const borradores = crearAlmacenBorradores();
  const borradorVistos = crearAlmacenBorradorVistos();
  const r = ingerirBorrador({
    idempotencyKey: input.key,
    origen: input.origen,
    bytesRef: input.bytesRef,
    esComprobante: input.esComprobante,
    ...(input.cuitTexto !== undefined ? { cuitTexto: input.cuitTexto } : {}),
    ...(input.nombreProveedor !== undefined ? { nombreProveedor: input.nombreProveedor } : {}),
    ...(input.fechaTexto !== undefined ? { fechaTexto: input.fechaTexto } : {}),
    ...(input.totalTexto !== undefined ? { totalTexto: input.totalTexto } : {}),
    ...(input.items !== undefined ? { items: input.items } : {}),
    fotoPendiente: input.fotoPendiente,
    ahoraIso: input.ahoraIso,
    vistos: borradorVistos.comoMapaSoloLectura(),
  });
  if (r.status === 415 || r.status === 422) return { status: r.status, body: { error: r.error } };
  if (r.status === 200) {
    borradorVistos.guardar(input.key, r.borrador);
    borradores.guardar(r.borrador.id, r.borrador);
    return { status: 200, body: { draft_id: r.borrador.id, duplicado: true } };
  }

  const espejo = () => {
    borradorVistos.guardar(input.key, r.borrador);
    borradores.guardar(r.borrador.id, r.borrador);
  };

  const db = dbVivaTenant();
  if (!db) {
    espejo();
    return { status: 201, body: { draft_id: r.borrador.id, aviso_revisar: r.avisoRevisar } };
  }

  try {
    const previo = await leerBorradorPorKey(db, input.key);
    if (previo) {
      borradorVistos.guardar(input.key, previo.borrador);
      borradores.guardar(previo.borrador.id, previo.borrador);
      return { status: 200, body: { draft_id: previo.borrador.id, duplicado: true } };
    }
    await db
      .insert(supplierDrafts)
      .values(filaConTenant({
        idempotencyKey: input.key,
        origen: r.borrador.origen,
        bytesRef: r.borrador.bytesRef,
        cuit: r.borrador.cuit,
        nombreProveedor: r.borrador.nombreProveedor,
        fechaIso: r.borrador.fechaIso,
        totalCentavos: r.borrador.totalCentavos,
        items: itemsADb(r.borrador.items),
        confianza: { ...r.borrador.confianza },
        estado: r.borrador.estado,
        fotoPendiente: r.borrador.fotoPendiente,
        confirmadoPor: null,
        facturaId: null,
        createdAt: new Date(r.borrador.creadoEn),
        venceAt: new Date(r.borrador.venceAt),
      }))
      .onConflictDoNothing({ target: [supplierDrafts.tenantId, supplierDrafts.idempotencyKey] })
      .returning({ id: supplierDrafts.id });
    // Carrera entre pre-check e insert: si el rival gano, 200 con existente.
    const carrera = await leerBorradorPorKey(db, input.key);
    if (carrera && carrera.borrador.bytesRef !== r.borrador.bytesRef) {
      borradorVistos.guardar(input.key, carrera.borrador);
      borradores.guardar(carrera.borrador.id, carrera.borrador);
      return { status: 200, body: { draft_id: carrera.borrador.id, duplicado: true } };
    }
    espejo();
    return { status: 201, body: { draft_id: r.borrador.id, aviso_revisar: r.avisoRevisar, fuente: "db" } };
  } catch (e) {
    borradores.anteFalloPersistencia(e);
    espejo();
    return { status: 201, body: { draft_id: r.borrador.id, aviso_revisar: r.avisoRevisar } };
  }
}

// Confirma 1 toque. UNICO camino que registra factura. DB-first: factura +
// actualizacion del borrador + match log + cierre de la OC vinculada entran
// en 1 tx; sin DB o ante error, la via memoria historica.
export async function confirmarBorradorRepo(input: {
  draftId: string;
  quien: string;
  ahoraIso: string;
}): Promise<RespuestaRepo> {
  const borradores = crearAlmacenBorradores();
  const borradorVistos = crearAlmacenBorradorVistos();
  const facturasProv = crearAlmacenFacturasProv();
  const ocs = crearAlmacenPurchaseOrders();
  const ocsVistos = crearAlmacenOrderVistos();
  const matchLog = crearListaSupplierMatchLog();
  const mem = { borradores, borradorVistos, facturasProv, purchaseOrders: ocs, supplierMatchLog: matchLog };
  const db = dbVivaTenant();
  const enMemoria = borradores.obtener(input.draftId);
  const base: Borrador | null =
    enMemoria ?? (db ? ((await leerBorradorPorId(db, input.draftId))?.borrador ?? null) : null);
  if (!base) return { status: 404, body: { error: "borrador inexistente" } };
  const r = confirmarBorrador(base, { quien: input.quien, ahoraIso: input.ahoraIso });
  if (r.status !== 201) return { status: r.status, body: { error: r.error } };

  if (!db) {
    return confirmarEnMemoria(r.borrador, r.factura, r.avisoRevisar, input.quien, input.ahoraIso, mem);
  }

  try {
    const filaDraft = await asegurarFilaBorrador(db, base);
    const ordenesDb = await leerOrdenesDb(db);
    const ordenes = unionOrdenes(ocs.comoMapaSoloLectura().values(), ordenesDb);
    const uuidPorOrden = new Map(ordenesDb.map((o) => [o.matchable.id, o.uuid]));
    const m =
      r.borrador.cuit !== null && r.borrador.totalCentavos !== null
        ? vincular_auto({
            draftId: r.borrador.id,
            cuit: r.borrador.cuit,
            totalCentavos: r.borrador.totalCentavos,
            ordenes,
            ahoraIso: input.ahoraIso,
          })
        : null;

    let vinculadaId: string | null = null;
    let vinculoMotivo = "borrador sin cuit o total";
    if (m) {
      vinculoMotivo = m.motivo;
      const candidato = m.vinculado?.orderId ?? null;
      const uuid = candidato ? (uuidPorOrden.get(candidato) ?? null) : null;
      if (candidato && !uuid) {
        // OC solo en memoria (alta durante un corte): cierre historico.
        const oc = ocs.obtener(candidato);
        if (oc !== undefined && oc.estado === "abierta") {
          const c = cerrarOrden(oc, input.quien, input.ahoraIso);
          if (c.ok) {
            ocs.guardar(oc.id, c.orden);
            vinculadaId = oc.id;
          } else {
            vinculoMotivo = "orden ya no abierta";
          }
        } else {
          vinculoMotivo = "orden ya no abierta";
        }
      }
    }

    await db.transaction(async (tx) => {
      const bloq = await tx
        .select()
        .from(supplierDrafts)
        .where(dondeTenant(supplierDrafts.tenantId, eq(supplierDrafts.idempotencyKey, r.borrador.idempotencyKey)))
        .for("update")
        .limit(1);
      if (!bloq[0] || bloq[0].estado !== "pendiente") throw RESUELTO;
      const ins = await tx
        .insert(supplierInvoices)
        .values(filaConTenant({
          idempotencyKey: r.factura.idempotencyKey,
          draftId: filaDraft.id,
          supplierCuit: r.factura.supplierCuit,
          nombreProveedor: r.factura.nombreProveedor,
          tipo: r.factura.tipo,
          fechaIso: r.factura.fechaIso,
          totalCentavos: r.factura.totalCentavos,
          items: itemsADb(r.factura.items),
          compensatoriaDe: null,
          creadoPor: r.factura.creadoPor,
          createdAt: new Date(r.factura.creadoEn),
        }))
        .onConflictDoNothing({ target: [supplierInvoices.tenantId, supplierInvoices.idempotencyKey] })
        .returning({ id: supplierInvoices.id });
      const fila = ins[0];
      if (!fila) throw RESUELTO;
      await tx
        .update(supplierDrafts)
        .set({ estado: "confirmada", confirmadoPor: input.quien, facturaId: fila.id })
        .where(dondeTenant(supplierDrafts.tenantId, eq(supplierDrafts.idempotencyKey, r.borrador.idempotencyKey)));
      await escribirCostosCompraEnTx(tx, costosDesdeFactura(r.factura), input.quien, new Date(input.ahoraIso));
      // Cierre durable dentro de la misma tx: solo si sigue abierta. Si la
      // cerro otro camino entre el matching y aca, la factura queda igual y
      // el motivo lo dice (el perdedor de una carrera revierte todo: ve el
      // borrador ya resuelto en el bloqueo de arriba).
      if (m?.vinculado && vinculadaId === null && vinculoMotivo !== "orden ya no abierta") {
        const candidato = m.vinculado.orderId;
        if (uuidPorOrden.has(candidato) && candidato.startsWith("oc-")) {
          const tocadas = await tx
            .update(purchaseOrders)
            .set({ estado: "cerrada", cerradoEn: new Date(input.ahoraIso) })
            .where(
              dondeTenant(
                purchaseOrders.tenantId,
                and(eq(purchaseOrders.idempotencyKey, candidato.slice(3)), eq(purchaseOrders.estado, "abierta")),
              ),
            )
            .returning({ id: purchaseOrders.id });
          if (tocadas[0]) {
            vinculadaId = candidato;
          } else {
            vinculoMotivo = "orden ya no abierta";
          }
        }
      }
      if (m) {
        for (const e of m.log) {
          const orderUuid = uuidPorOrden.get(e.orderId);
          if (!orderUuid) continue;
          await tx.insert(supplierMatchLog).values(filaConTenant({
            draftId: r.borrador.id,
            orderId: orderUuid,
            coincide: e.coincide,
            motivo:
              e.orderId === vinculadaId && e.coincide
                ? "auto-exacto: OC cerrada al confirmar"
                : e.motivo,
            createdAt: new Date(e.creadoEn),
          }));
        }
      }
    });

    // Espejo memoria (identico estado al historico).
    borradores.guardar(r.borrador.id, r.borrador);
    borradorVistos.guardar(r.borrador.idempotencyKey, r.borrador);
    facturasProv.guardar(r.factura.id, r.factura);
    espejarCostosCompraEnMemoria(costosDesdeFactura(r.factura), input.quien, input.ahoraIso);
    if (m) escribirLogMemoria(m.log, vinculadaId, matchLog);
    if (vinculadaId) {
      const cerrada = ocs.obtener(vinculadaId) ?? (await leerOrdenCompleta(db, vinculadaId));
      if (cerrada && cerrada.estado !== "cerrada") {
        const c = cerrarOrden(cerrada, input.quien, input.ahoraIso);
        if (c.ok) {
          ocs.guardar(c.orden.id, c.orden);
          ocsVistos.guardar(c.orden.idempotencyKey, c.orden);
        }
      } else if (cerrada) {
        ocs.guardar(cerrada.id, cerrada);
        ocsVistos.guardar(cerrada.idempotencyKey, cerrada);
      }
    }
    return {
      status: 201,
      body: {
        factura_id: r.factura.id,
        total_centavos: r.factura.totalCentavos.toString(),
        aviso_revisar: r.avisoRevisar,
        vinculo: vinculadaId !== null ? { order_id: vinculadaId } : null,
        vinculo_motivo: vinculoMotivo,
        match_intentos: m ? m.log.length : 0,
        fuente: "db",
      },
    };
  } catch (e) {
    if (e === RESUELTO) {
      return { status: 409, body: { error: "borrador ya resuelto (confirmado o descartado)" } };
    }
    borradores.anteFalloPersistencia(e);
    // Caida de DB: la tx revirtio; via memoria como antes.
    if (!enMemoria) return { status: 404, body: { error: "borrador inexistente" } };
    const r2 = confirmarBorrador(enMemoria, { quien: input.quien, ahoraIso: input.ahoraIso });
    if (r2.status !== 201) return { status: r2.status, body: { error: r2.error } };
    return confirmarEnMemoria(r2.borrador, r2.factura, r2.avisoRevisar, input.quien, input.ahoraIso, mem);
  }
}

// La fila del borrador siempre existe en DB-first: si el alta fue durante un
// corte de DB se rellena pendiente (el dominio ya valido el pase a confirmada).
async function asegurarFilaBorrador(db: TenantDb, base: Borrador): Promise<{ id: string }> {
  const previo = await leerBorradorPorKey(db, base.idempotencyKey);
  if (previo) return { id: previo.fila.id };
  await db
    .insert(supplierDrafts)
    .values(filaConTenant({
      idempotencyKey: base.idempotencyKey,
      origen: base.origen,
      bytesRef: base.bytesRef,
      cuit: base.cuit,
      nombreProveedor: base.nombreProveedor,
      fechaIso: base.fechaIso,
      totalCentavos: base.totalCentavos,
      items: itemsADb(base.items),
      confianza: { ...base.confianza },
      estado: "pendiente",
      fotoPendiente: base.fotoPendiente,
      confirmadoPor: null,
      facturaId: null,
      createdAt: new Date(base.creadoEn),
      venceAt: new Date(base.venceAt),
    }))
    .onConflictDoNothing({ target: [supplierDrafts.tenantId, supplierDrafts.idempotencyKey] });
  const fila = await leerBorradorPorKey(db, base.idempotencyKey);
  if (!fila) throw new Error("borrador sin fila");
  return { id: fila.fila.id };
}

function escribirLogMemoria(
  log: ReadonlyArray<MatchLogEntry>,
  vinculadaId: string | null,
  matchLog: ListaAlmacen<MatchLogEntry>,
): void {
  const vivas = matchLog.listar();
  for (const e of log) {
    if (vivas.some((x) => x.id === e.id)) continue;
    matchLog.agregar(
      e.orderId === vinculadaId && e.coincide
        ? { ...e, motivo: "auto-exacto: OC cerrada al confirmar" }
        : e,
    );
  }
}

interface MemoriaConfirmar {
  borradores: AlmacenVivo<Borrador>;
  borradorVistos: AlmacenVivo<Borrador>;
  facturasProv: AlmacenVivo<Factura>;
  purchaseOrders: AlmacenVivo<PurchaseOrder>;
  supplierMatchLog: ListaAlmacen<MatchLogEntry>;
}

// Via historica exacta (sin DB o fallback): matching sobre memoria, cierre en
// memoria y log en memoria.
function confirmarEnMemoria(
  borrador: Borrador,
  factura: Factura,
  avisoRevisar: boolean,
  quien: string,
  ahoraIso: string,
  mem: MemoriaConfirmar,
): RespuestaRepo {
  mem.borradores.guardar(borrador.id, borrador);
  mem.borradorVistos.guardar(borrador.idempotencyKey, borrador);
  mem.facturasProv.guardar(factura.id, factura);
  espejarCostosCompraEnMemoria(costosDesdeFactura(factura), quien, ahoraIso);
  let vinculo: { order_id: string } | null = null;
  let vinculoMotivo = "borrador sin cuit o total";
  let matchIntentos = 0;
  if (borrador.cuit !== null && borrador.totalCentavos !== null) {
    const m = vincular_auto({
      draftId: borrador.id,
      cuit: borrador.cuit,
      totalCentavos: borrador.totalCentavos,
      ordenes: [...mem.purchaseOrders.comoMapaSoloLectura().values()].map((o) => ({
        id: o.id,
        supplierCuit: o.supplierCuit,
        estado: o.estado,
        totalCentavos: o.totalCentavos,
      })),
      ahoraIso,
    });
    matchIntentos = m.log.length;
    vinculoMotivo = m.motivo;
    let vinculadaId: string | null = null;
    if (m.vinculado !== null) {
      const oc = mem.purchaseOrders.obtener(m.vinculado.orderId);
      if (oc !== undefined && oc.estado === "abierta") {
        const c = cerrarOrden(oc, quien, ahoraIso);
        if (c.ok) {
          mem.purchaseOrders.guardar(oc.id, c.orden);
          vinculadaId = oc.id;
        } else {
          vinculoMotivo = "orden ya no abierta";
        }
      } else {
        vinculoMotivo = "orden ya no abierta";
      }
    }
    escribirLogMemoria(m.log, vinculadaId, mem.supplierMatchLog);
    if (vinculadaId !== null) vinculo = { order_id: vinculadaId };
  }
  return {
    status: 201,
    body: {
      factura_id: factura.id,
      total_centavos: factura.totalCentavos.toString(),
      aviso_revisar: avisoRevisar,
      vinculo,
      vinculo_motivo: vinculoMotivo,
      match_intentos: matchIntentos,
    },
  };
}

// Descarta borrador pendiente. DB-first con espejo; sin DB o ante error,
// memoria como antes.
export async function descartarBorradorRepo(input: {
  draftId: string;
  ahoraIso: string;
}): Promise<RespuestaRepo> {
  const borradores = crearAlmacenBorradores();
  const borradorVistos = crearAlmacenBorradorVistos();
  const enMemoria = borradores.obtener(input.draftId);
  const db = dbVivaTenant();
  if (!db) {
    if (!enMemoria) return { status: 404, body: { error: "borrador inexistente" } };
    const r = descartarBorrador(enMemoria, input.ahoraIso);
    if (r.status !== 200) return { status: r.status, body: { error: r.error } };
    borradores.guardar(input.draftId, r.borrador);
    return { status: 200, body: { draft_id: r.borrador.id, estado: r.borrador.estado } };
  }

  try {
    const base = enMemoria ?? (await leerBorradorPorId(db, input.draftId))?.borrador ?? null;
    if (!base) return { status: 404, body: { error: "borrador inexistente" } };
    const r = descartarBorrador(base, input.ahoraIso);
    if (r.status !== 200) return { status: r.status, body: { error: r.error } };
    await db
      .update(supplierDrafts)
      .set({ estado: r.borrador.estado })
        .where(dondeTenant(supplierDrafts.tenantId, eq(supplierDrafts.idempotencyKey, r.borrador.idempotencyKey)));
    borradores.guardar(r.borrador.id, r.borrador);
    borradorVistos.guardar(r.borrador.idempotencyKey, r.borrador);
    return { status: 200, body: { draft_id: r.borrador.id, estado: r.borrador.estado, fuente: "db" } };
  } catch (e) {
    borradores.anteFalloPersistencia(e);
    if (!enMemoria) return { status: 404, body: { error: "borrador inexistente" } };
    const r = descartarBorrador(enMemoria, input.ahoraIso);
    if (r.status !== 200) return { status: r.status, body: { error: r.error } };
    borradores.guardar(input.draftId, r.borrador);
    return { status: 200, body: { draft_id: r.borrador.id, estado: r.borrador.estado } };
  }
}

// Matching borrador vs OCs (tolerancia 1%). Solo lectura: el log durable lo
// escribe el confirm al vincular. DB-first con union memoria + DB.
export async function matchearBorradorRepo(input: { draftId: string }): Promise<RespuestaRepo> {
  const responder = (
    draftId: string,
    cuit: string,
    totalCentavos: bigint,
    ordenes: ReadonlyArray<OrdenMatchable>,
  ): RespuestaRepo => {
    const r = matchearBorrador({ draftId, cuit, totalCentavos, ordenes, ahoraIso: new Date().toISOString() });
    return {
      status: 200,
      body: {
        candidatos: r.candidatos.map((c) => ({
          order_id: c.orderId,
          diferencia_centavos: c.diferenciaCentavos.toString(),
        })),
        intentos: r.log.length,
      },
    };
  };

  const borradores = crearAlmacenBorradores();
  const ocs = crearAlmacenPurchaseOrders();
  const aMatchables = (memoria: AlmacenVivo<PurchaseOrder>): OrdenMatchable[] =>
    [...memoria.comoMapaSoloLectura().values()].map((o) => ({
      id: o.id,
      supplierCuit: o.supplierCuit,
      estado: o.estado,
      totalCentavos: o.totalCentavos,
    }));
  const enMemoria = borradores.obtener(input.draftId);
  const db = dbVivaTenant();
  if (!db) {
    if (!enMemoria) return { status: 404, body: { error: "borrador inexistente" } };
    if (enMemoria.cuit === null || enMemoria.totalCentavos === null) {
      return { status: 422, body: { error: "borrador sin cuit o total" } };
    }
    return responder(enMemoria.id, enMemoria.cuit, enMemoria.totalCentavos, aMatchables(ocs));
  }

  try {
    const borrador = enMemoria ?? (await leerBorradorPorId(db, input.draftId))?.borrador ?? null;
    if (!borrador) return { status: 404, body: { error: "borrador inexistente" } };
    if (borrador.cuit === null || borrador.totalCentavos === null) {
      return { status: 422, body: { error: "borrador sin cuit o total" } };
    }
    return responder(
      borrador.id,
      borrador.cuit,
      borrador.totalCentavos,
      unionOrdenes(ocs.comoMapaSoloLectura().values(), await leerOrdenesDb(db)),
    );
  } catch (e) {
    borradores.anteFalloPersistencia(e);
    if (!enMemoria) return { status: 404, body: { error: "borrador inexistente" } };
    if (enMemoria.cuit === null || enMemoria.totalCentavos === null) {
      return { status: 422, body: { error: "borrador sin cuit o total" } };
    }
    return responder(enMemoria.id, enMemoria.cuit, enMemoria.totalCentavos, aMatchables(ocs));
  }
}

// Estado de cuenta (facturado/pagado/saldo). Solo lectura. DB-first con union
// memoria (altas durante cortes) + DB.
export async function estadoCuentaRepo(input: { cuit: string }): Promise<{
  totalFacturadoCentavos: string;
  totalPagadoCentavos: string;
  saldoCentavos: string;
}> {
  const facturasProv = crearAlmacenFacturasProv();
  const pagosProv = crearAlmacenPagosProv();
  const ncuit = normalizarCuit(input.cuit);
  const soloMemoria = () =>
    estadoCuenta(
      ncuit,
      [...facturasProv.comoMapaSoloLectura().values()],
      [...pagosProv.comoMapaSoloLectura().values()],
    );

  const db = dbVivaTenant();
  if (!db) return aJson(soloMemoria());

  try {
    const facturas = [...facturasProv.comoMapaSoloLectura().values()];
    const vistosF = new Set(facturas.map((f) => f.id));
    for (const f of await leerFacturasPorCuit(db, ncuit)) {
      if (!vistosF.has(f.id)) facturas.push(f);
    }
    const pagos = [...pagosProv.comoMapaSoloLectura().values()];
    const vistosP = new Set(pagos.map((p) => p.id));
    for (const p of await leerPagosPorCuit(db, ncuit)) {
      if (!vistosP.has(p.id)) pagos.push(p);
    }
    return aJson(estadoCuenta(ncuit, facturas, pagos));
  } catch (e) {
    facturasProv.anteFalloPersistencia(e);
    return aJson(soloMemoria());
  }
}

function aJson(cuenta: { totalFacturadoCentavos: bigint; totalPagadoCentavos: bigint; saldoCentavos: bigint }): {
  totalFacturadoCentavos: string;
  totalPagadoCentavos: string;
  saldoCentavos: string;
} {
  return {
    totalFacturadoCentavos: cuenta.totalFacturadoCentavos.toString(),
    totalPagadoCentavos: cuenta.totalPagadoCentavos.toString(),
    saldoCentavos: cuenta.saldoCentavos.toString(),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esUuid(valor: string): boolean {
  return UUID_RE.test(valor);
}

export function clavePagoProveedor(key: string): string {
  return `prov-pago:${key}`;
}

export interface PagoProveedorInput {
  readonly key: string;
  readonly facturaId?: string | undefined;
  readonly supplierCuit: string;
  readonly montoCentavos: bigint;
  readonly metodo: Medio;
  readonly fechaIso: string;
  readonly creadoPor: string;
  readonly ahoraIso: string;
}

export interface RegistrarPagoProveedorOpciones {
  readonly requerirDb?: boolean;
  readonly tx?: TxCaja;
}

async function ejecutarPagoProveedorEnTx(
  tx: TxCaja,
  input: PagoProveedorInput,
  cuit: string,
): Promise<RespuestaRepo> {
  const previosKey = await tx
    .select()
    .from(supplierPayments)
    .where(dondeTenant(supplierPayments.tenantId, eq(supplierPayments.idempotencyKey, input.key)))
    .limit(1);
  if (previosKey[0]) {
    const pagoPrevio = pagoDeFila(previosKey[0], input.facturaId ?? null);
    const r2 = registrarPago({
      idempotencyKey: input.key,
      supplierCuit: cuit,
      montoCentavos: input.montoCentavos,
      metodo: input.metodo,
      fechaIso: input.fechaIso,
      creadoPor: input.creadoPor,
      ahoraIso: input.ahoraIso,
      vistos: new Map([[input.key, pagoPrevio]]),
      pagosPrevios: [],
    });
    return {
      status: 409,
      body: { error: r2.status !== 201 ? r2.error : "idempotency-key repetida" },
    };
  }

  let factura: Factura | null = null;
  let facturaRowUuid: string | null = null;
  if (input.facturaId !== undefined) {
    const whereFactura = input.facturaId.startsWith("fac-")
      ? dondeTenant(supplierInvoices.tenantId, eq(supplierInvoices.idempotencyKey, input.facturaId.slice(4)))
      : esUuid(input.facturaId)
        ? dondeTenant(supplierInvoices.tenantId, eq(supplierInvoices.id, input.facturaId))
        : null;
    if (!whereFactura) return { status: 404, body: { error: "factura inexistente" } };

    const filasFactura = await tx
      .select()
      .from(supplierInvoices)
      .where(whereFactura)
      .for("update")
      .limit(1);
    const filaFactura = filasFactura[0];
    if (!filaFactura) return { status: 404, body: { error: "factura inexistente" } };

    facturaRowUuid = filaFactura.id;
    factura = facturaDeFila(filaFactura, `borr-${filaFactura.idempotencyKey}`, null);
    if (factura.supplierCuit !== cuit) return { status: 422, body: { error: "pago de otro proveedor" } };
    if (factura.tipo !== "factura") return { status: 422, body: { error: "no se paga una nota" } };

    const pagosFactura = await tx
      .select({ montoCentavos: supplierPayments.montoCentavos })
      .from(supplierPayments)
      .where(dondeTenant(supplierPayments.tenantId, eq(supplierPayments.facturaId, filaFactura.id)));
    const compensatorias = await tx
      .select({ totalCentavos: supplierInvoices.totalCentavos })
      .from(supplierInvoices)
      .where(dondeTenant(supplierInvoices.tenantId, eq(supplierInvoices.compensatoriaDe, filaFactura.id)));

    let pagadoPrevio = 0n;
    for (const p of pagosFactura) pagadoPrevio += BigInt(p.montoCentavos);
    let compensado = 0n;
    for (const nc of compensatorias) compensado += BigInt(nc.totalCentavos);

    const saldoPendiente = BigInt(filaFactura.totalCentavos) - pagadoPrevio - compensado;
    if (saldoPendiente <= 0n) return { status: 409, body: { error: "factura ya saldada" } };
    if (input.montoCentavos > saldoPendiente) {
      return { status: 409, body: { error: "pago excede saldo de la factura" } };
    }
  }

  const comando: RegistrarPagoInput = {
    idempotencyKey: input.key,
    ...(factura ? { factura } : {}),
    supplierCuit: cuit,
    montoCentavos: input.montoCentavos,
    metodo: input.metodo,
    fechaIso: input.fechaIso,
    creadoPor: input.creadoPor,
    ahoraIso: input.ahoraIso,
    vistos: new Map(),
    pagosPrevios: [],
  };
  const r = registrarPago(comando);
  if (r.status !== 201) return { status: r.status, body: { error: r.error } };

  const filas = await tx
    .insert(supplierPayments)
    .values(filaConTenant({
      idempotencyKey: input.key,
      facturaId: facturaRowUuid,
      supplierCuit: r.pago.supplierCuit,
      montoCentavos: r.pago.montoCentavos,
      metodo: r.pago.metodo,
      categoriaId: "pago_proveedor",
      creadoPor: r.pago.creadoPor,
      createdAt: new Date(r.pago.creadoEn),
    }))
    .onConflictDoNothing({ target: [supplierPayments.tenantId, supplierPayments.idempotencyKey] })
    .returning({ id: supplierPayments.id });
  if (!filas[0]) {
    return { status: 409, body: { error: "idempotency-key repetida" } };
  }

  await registrarEgresoEnTx(tx, {
    key: clavePagoProveedor(input.key),
    montoCentavos: r.egresoCaja.montoCentavos,
    metodo: r.egresoCaja.metodo,
    origen: "retiro",
    categoriaId: "pago_proveedor",
  });

  return {
    status: 201,
    body: { pago_id: r.pago.id, monto_centavos: r.pago.montoCentavos.toString(), fuente: "db" },
  };
}

// ADR-0153 [plataforma]: pago a proveedor y egreso en una tx con FOR UPDATE, saldo neto de NC y sin espejo con DB viva.
export async function registrarPagoProveedorRepo(
  input: PagoProveedorInput,
  opciones: RegistrarPagoProveedorOpciones = {},
): Promise<RespuestaRepo> {
  const cuit = normalizarCuit(input.supplierCuit);
  const db = dbVivaTenant();
  if (!db) {
    if (opciones.requerirDb) throw new BaseNoDisponible();
    const facturasProv = crearAlmacenFacturasProv();
    const pagosProv = crearAlmacenPagosProv();
    return viaMemoria(
      input.facturaId,
      input.key,
      cuit,
      input,
      [...pagosProv.comoMapaSoloLectura().values()],
      facturasProv,
      pagosProv,
    );
  }
  if (opciones.tx) return ejecutarPagoProveedorEnTx(opciones.tx, input, cuit);
  return db.transaction((tx) => ejecutarPagoProveedorEnTx(tx, input, cuit));
}

async function viaMemoria(
  facturaId: string | undefined,
  key: string,
  cuit: string,
  input: PagoProveedorInput,
  pagosPrevios: PagoProveedor[],
  facturasProv: AlmacenVivo<Factura>,
  pagosProv: AlmacenVivo<PagoProveedor>,
): Promise<RespuestaRepo> {
  const factura = facturaId !== undefined ? (facturasProv.obtener(facturaId) ?? null) : null;
  if (facturaId !== undefined && !factura) {
    return { status: 404, body: { error: "factura inexistente" } };
  }
  if (factura && !pagosProv.obtener(key)) {
    let pagado = 0n;
    for (const p of pagosPrevios) {
      if (p.facturaId === factura.id) pagado += p.montoCentavos;
    }
    let compensado = 0n;
    for (const f of facturasProv.comoMapaSoloLectura().values()) {
      if (f.compensatoriaDe === factura.id) compensado += f.totalCentavos;
    }
    const saldoPendiente = factura.totalCentavos - pagado - compensado;
    if (saldoPendiente <= 0n) return { status: 409, body: { error: "factura ya saldada" } };
    if (input.montoCentavos > saldoPendiente) {
      return { status: 409, body: { error: "pago excede saldo de la factura" } };
    }
  }
  const r = registrarPago({
    idempotencyKey: key,
    ...(factura ? { factura } : {}),
    supplierCuit: cuit,
    montoCentavos: input.montoCentavos,
    metodo: input.metodo,
    fechaIso: input.fechaIso,
    creadoPor: input.creadoPor,
    ahoraIso: input.ahoraIso,
    vistos: pagosProv.comoMapaSoloLectura(),
    pagosPrevios,
  });
  if (r.status !== 201) return { status: r.status, body: { error: r.error } };
  await registrarEgresoEnTx(null, {
    key: clavePagoProveedor(r.pago.idempotencyKey),
    montoCentavos: r.egresoCaja.montoCentavos,
    metodo: r.egresoCaja.metodo,
    origen: "retiro",
    categoriaId: "pago_proveedor",
  });
  pagosProv.guardar(r.pago.idempotencyKey, r.pago);
  return { status: 201, body: { pago_id: r.pago.id, monto_centavos: r.pago.montoCentavos.toString() } };
}

// PERS2-S20 (ADR-0060): ciclo del borrador del canal OCR (clave `ocr-<jobId>`).
// Mismo contrato que el lane puro mas persistencia DB-first; sin DB o ante
// error, memoria como antes. En multi sin base dbVivaTenant lanza y se propaga.

export interface IngestaOcrInput {
  readonly key: string;
  readonly origen: Borrador["origen"];
  readonly bytesRef: string;
  readonly cuitTexto?: string | undefined;
  readonly nombreProveedor?: string | undefined;
  readonly fechaTexto?: string | undefined;
  readonly totalTexto?: string | undefined;
  readonly items?: ReadonlyArray<ItemBorrador> | undefined;
  readonly confianza: ConfianzaPorCampo;
  readonly fotoPendiente: boolean;
  readonly ahoraIso: string;
}

export type IngestaOcrResultado =
  | { status: 201; borrador: Borrador; avisoRevisar: boolean }
  | { status: 200; borrador: Borrador; duplicado: true }
  | { status: 415; error: string }
  | { status: 422; error: string };

export async function ingerirBorradorOcrRepo(input: IngestaOcrInput): Promise<IngestaOcrResultado> {
  const borradores = crearAlmacenBorradores();
  const borradorVistos = crearAlmacenBorradorVistos();
  const r = ingerirBorrador({
    idempotencyKey: input.key,
    origen: input.origen,
    bytesRef: input.bytesRef,
    esComprobante: true,
    ...(input.cuitTexto !== undefined ? { cuitTexto: input.cuitTexto } : {}),
    ...(input.nombreProveedor !== undefined ? { nombreProveedor: input.nombreProveedor } : {}),
    ...(input.fechaTexto !== undefined ? { fechaTexto: input.fechaTexto } : {}),
    ...(input.totalTexto !== undefined ? { totalTexto: input.totalTexto } : {}),
    ...(input.items !== undefined ? { items: input.items } : {}),
    confianza: { ...input.confianza },
    fotoPendiente: input.fotoPendiente,
    ahoraIso: input.ahoraIso,
    vistos: borradorVistos.comoMapaSoloLectura(),
  });
  if (r.status === 415 || r.status === 422) return { status: r.status, error: r.error };
  if (r.status === 200) {
    borradorVistos.guardar(input.key, r.borrador);
    borradores.guardar(r.borrador.id, r.borrador);
    return { status: 200, borrador: r.borrador, duplicado: true };
  }

  const espejo = () => {
    borradorVistos.guardar(input.key, r.borrador);
    borradores.guardar(r.borrador.id, r.borrador);
  };

  const db = dbVivaTenant();
  if (!db) {
    espejo();
    return { status: 201, borrador: r.borrador, avisoRevisar: r.avisoRevisar };
  }

  try {
    const previo = await leerBorradorPorKey(db, input.key);
    if (previo) {
      borradorVistos.guardar(input.key, previo.borrador);
      borradores.guardar(previo.borrador.id, previo.borrador);
      return { status: 200, borrador: previo.borrador, duplicado: true };
    }
    await db
      .insert(supplierDrafts)
      .values(filaConTenant({
        idempotencyKey: input.key,
        origen: r.borrador.origen,
        bytesRef: r.borrador.bytesRef,
        cuit: r.borrador.cuit,
        nombreProveedor: r.borrador.nombreProveedor,
        fechaIso: r.borrador.fechaIso,
        totalCentavos: r.borrador.totalCentavos,
        items: itemsADb(r.borrador.items),
        confianza: { ...r.borrador.confianza },
        estado: r.borrador.estado,
        fotoPendiente: r.borrador.fotoPendiente,
        confirmadoPor: null,
        facturaId: null,
        createdAt: new Date(r.borrador.creadoEn),
        venceAt: new Date(r.borrador.venceAt),
      }))
      .onConflictDoNothing({ target: [supplierDrafts.tenantId, supplierDrafts.idempotencyKey] });
    espejo();
    return { status: 201, borrador: r.borrador, avisoRevisar: r.avisoRevisar };
  } catch (e) {
    borradores.anteFalloPersistencia(e);
    espejo();
    return { status: 201, borrador: r.borrador, avisoRevisar: r.avisoRevisar };
  }
}

// Lectura de borrador para el canal OCR: memoria primero, DB despues.
export async function leerBorradorOcrRepo(draftId: string): Promise<Borrador | null> {
  const borradores = crearAlmacenBorradores();
  const borradorVistos = crearAlmacenBorradorVistos();
  const enMemoria = borradores.obtener(draftId);
  if (enMemoria) return enMemoria;
  const db = dbVivaTenant();
  if (!db) return null;
  try {
    const fila = await leerBorradorPorId(db, draftId);
    if (fila) {
      borradores.guardar(fila.borrador.id, fila.borrador);
      borradorVistos.guardar(fila.borrador.idempotencyKey, fila.borrador);
      return fila.borrador;
    }
    return null;
  } catch (e) {
    borradores.anteFalloPersistencia(e);
    return null;
  }
}

export type EdicionOcrResultado =
  | { status: 200; borrador: Borrador }
  | { status: 404; error: string }
  | { status: 409; error: string }
  | { status: 410; error: string }
  | { status: 422; error: string };

export async function editarBorradorOcrRepo(input: {
  draftId: string;
  parche: ParcheBorrador;
  ahoraIso: string;
}): Promise<EdicionOcrResultado> {
  const borradores = crearAlmacenBorradores();
  const borradorVistos = crearAlmacenBorradorVistos();
  const base = await leerBorradorOcrRepo(input.draftId);
  if (!base) return { status: 404, error: "borrador inexistente" };
  const r = editarBorrador(base, input.parche, input.ahoraIso);
  if (r.status !== 200) return r;
  borradores.guardar(r.borrador.id, r.borrador);
  borradorVistos.guardar(r.borrador.idempotencyKey, r.borrador);
  const db = dbVivaTenant();
  if (!db) return r;
  try {
    const previo = await leerBorradorPorKey(db, r.borrador.idempotencyKey);
    const valores = {
      cuit: r.borrador.cuit,
      nombreProveedor: r.borrador.nombreProveedor,
      fechaIso: r.borrador.fechaIso,
      totalCentavos: r.borrador.totalCentavos,
      items: itemsADb(r.borrador.items),
      confianza: { ...r.borrador.confianza },
      fotoPendiente: r.borrador.fotoPendiente,
    };
    if (previo) {
      await db
        .update(supplierDrafts)
        .set(valores)
        .where(dondeTenant(supplierDrafts.tenantId, eq(supplierDrafts.idempotencyKey, r.borrador.idempotencyKey)));
    } else {
      await db
        .insert(supplierDrafts)
        .values(filaConTenant({
          idempotencyKey: r.borrador.idempotencyKey,
          origen: r.borrador.origen,
          bytesRef: r.borrador.bytesRef,
          estado: r.borrador.estado,
          confirmadoPor: null,
          facturaId: null,
          createdAt: new Date(r.borrador.creadoEn),
          venceAt: new Date(r.borrador.venceAt),
          ...valores,
        }))
        .onConflictDoNothing({ target: [supplierDrafts.tenantId, supplierDrafts.idempotencyKey] });
    }
    return r;
  } catch (e) {
    borradores.anteFalloPersistencia(e);
    return r;
  }
}

export type ConfirmacionOcrResultado =
  | { status: 201; borrador: Borrador; factura: Factura; avisoRevisar: boolean }
  | { status: 404; error: string }
  | { status: 409; error: string }
  | { status: 410; error: string }
  | { status: 422; error: string };

export async function confirmarBorradorOcrRepo(input: {
  draftId: string;
  quien: string;
  ahoraIso: string;
}): Promise<ConfirmacionOcrResultado> {
  const borradores = crearAlmacenBorradores();
  const borradorVistos = crearAlmacenBorradorVistos();
  const facturasProv = crearAlmacenFacturasProv();
  const base = await leerBorradorOcrRepo(input.draftId);
  if (!base) return { status: 404, error: "borrador inexistente" };
  const r = confirmarBorrador(base, { quien: input.quien, ahoraIso: input.ahoraIso });
  if (r.status !== 201) return { status: r.status, error: r.error };
  const espejo = () => {
    borradores.guardar(r.borrador.id, r.borrador);
    borradorVistos.guardar(r.borrador.idempotencyKey, r.borrador);
    facturasProv.guardar(r.factura.id, r.factura);
    espejarCostosCompraEnMemoria(costosDesdeFactura(r.factura), input.quien, input.ahoraIso);
  };
  const db = dbVivaTenant();
  if (!db) {
    espejo();
    return { status: 201, borrador: r.borrador, factura: r.factura, avisoRevisar: r.avisoRevisar };
  }
  try {
    const filaDraft = await asegurarFilaBorrador(db, base);
    await db.transaction(async (tx) => {
      const bloq = await tx
        .select()
        .from(supplierDrafts)
        .where(dondeTenant(supplierDrafts.tenantId, eq(supplierDrafts.idempotencyKey, r.borrador.idempotencyKey)))
        .for("update")
        .limit(1);
      if (!bloq[0] || bloq[0].estado !== "pendiente") throw RESUELTO;
      const ins = await tx
        .insert(supplierInvoices)
        .values(filaConTenant({
          idempotencyKey: r.factura.idempotencyKey,
          draftId: filaDraft.id,
          supplierCuit: r.factura.supplierCuit,
          nombreProveedor: r.factura.nombreProveedor,
          tipo: r.factura.tipo,
          fechaIso: r.factura.fechaIso,
          totalCentavos: r.factura.totalCentavos,
          items: itemsADb(r.factura.items),
          compensatoriaDe: null,
          creadoPor: r.factura.creadoPor,
          createdAt: new Date(r.factura.creadoEn),
        }))
        .onConflictDoNothing({ target: [supplierInvoices.tenantId, supplierInvoices.idempotencyKey] })
        .returning({ id: supplierInvoices.id });
      const fila = ins[0];
      if (!fila) throw RESUELTO;
      await tx
        .update(supplierDrafts)
        .set({ estado: "confirmada", confirmadoPor: input.quien, facturaId: fila.id })
        .where(dondeTenant(supplierDrafts.tenantId, eq(supplierDrafts.idempotencyKey, r.borrador.idempotencyKey)));
      await escribirCostosCompraEnTx(tx, costosDesdeFactura(r.factura), input.quien, new Date(input.ahoraIso));
    });
    espejo();
    return { status: 201, borrador: r.borrador, factura: r.factura, avisoRevisar: r.avisoRevisar };
  } catch (e) {
    if (e === RESUELTO) {
      return { status: 409, error: "borrador ya resuelto (confirmado o descartado)" };
    }
    borradores.anteFalloPersistencia(e);
    espejo();
    return { status: 201, borrador: r.borrador, factura: r.factura, avisoRevisar: r.avisoRevisar };
  }
}

export type DescarteOcrResultado =
  | { status: 200; borrador: Borrador }
  | { status: 404; error: string }
  | { status: 409; error: string }
  | { status: 410; error: string };

export async function descartarBorradorOcrRepo(input: {
  draftId: string;
  ahoraIso: string;
}): Promise<DescarteOcrResultado> {
  const borradores = crearAlmacenBorradores();
  const borradorVistos = crearAlmacenBorradorVistos();
  const base = await leerBorradorOcrRepo(input.draftId);
  if (!base) return { status: 404, error: "borrador inexistente" };
  const r = descartarBorrador(base, input.ahoraIso);
  if (r.status !== 200) return r;
  borradores.guardar(r.borrador.id, r.borrador);
  borradorVistos.guardar(r.borrador.idempotencyKey, r.borrador);
  const db = dbVivaTenant();
  if (!db) return r;
  try {
    await db
      .update(supplierDrafts)
      .set({ estado: r.borrador.estado })
        .where(dondeTenant(supplierDrafts.tenantId, eq(supplierDrafts.idempotencyKey, r.borrador.idempotencyKey)));
    return r;
  } catch (e) {
    borradores.anteFalloPersistencia(e);
    return r;
  }
}
