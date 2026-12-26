import { eq } from "drizzle-orm";
import { fiscalSettings } from "../../db/schema-fiscal.js";
import { listarMovimientosCaja } from "./movimientos-caja.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import {
  crearAlmacenFiscalDocs,
  crearAlmacenFiscalWizard,
  crearListaMovimientos,
  type StoredFiscalDoc,
} from "./_almacen.js";
import {
  asegurarFiscalDoc,
  leerFiscalDocPorId,
  leerFiscalDocPorKey,
  leerFiscalDocs,
  leerNdPorHeaderKey,
  leerWizardPorTenant,
  guardarWizard,
  reencolarFiscalDoc,
  soloDelTenant,
  unionFiscalDocs,
  type ReintentoCorrecciones,
} from "../fiscal-db.js";
import { puertoMemoria, puertoPostgres, type PuertoFiscalDurable } from "../fiscal-emitir.js";
import { esModoAisladoPorTenant, tenantActual } from "../tenant-mode.js";
import { validar_cuit } from "../../modules/fiscal/fiscal.js";
import {
  esCondicionIvaEmisor,
  esModoFacturacion,
  leerCadenaFiscal,
} from "../../modules/fiscal/version-settings.js";
import { wizard_inicial, type WizardEstado } from "../../modules/fiscal/wizard.js";

function aBaseNoDisponible(e: unknown): BaseNoDisponible {
  return e instanceof BaseNoDisponible ? e : new BaseNoDisponible();
}

function memoriaDelTenant(tenantId: string): StoredFiscalDoc[] {
  const fiscalDocs = crearAlmacenFiscalDocs();
  return soloDelTenant([...fiscalDocs.comoMapaSoloLectura().values()], tenantId);
}

function dbActual(tenantId?: string): TenantDb | null {
  try {
    return dbVivaTenant(tenantId);
  } catch (e) {
    if (e instanceof BaseNoDisponible) return null;
    throw e;
  }
}

function perteneceAlTenant(doc: StoredFiscalDoc, tenantId?: string): boolean {
  if (!esModoAisladoPorTenant()) return true;
  const dueno = tenantId ?? tenantActual();
  if (!dueno) return false;
  return doc.tenant_id === dueno;
}

/** Lectura: union memoria caliente + DB fria filtrada por tenant. Ante BaseNoDisponible cae a memoria (excepcion ADR-0052 en el repo). */
export async function listarFiscalDocs(tenantId: string): Promise<StoredFiscalDoc[]> {
  const memoria = memoriaDelTenant(tenantId);
  const db = dbActual();
  if (!db) return memoria;
  try {
    const dbDocs = await leerFiscalDocs(tenantId);
    if (!dbDocs) return memoria;
    return unionFiscalDocs(memoria, dbDocs);
  } catch {
    return memoria;
  }
}

/** Lookup por id en union (memoria primero, luego DB). Sin espejo: igual que la via historica. */
export async function buscarFiscalDocPorId(docId: string, tenantId?: string): Promise<StoredFiscalDoc | null> {
  const fiscalDocs = crearAlmacenFiscalDocs();
  for (const d of fiscalDocs.comoMapaSoloLectura().values()) {
    if (d.id === docId && perteneceAlTenant(d, tenantId)) return d;
  }
  const db = dbActual(tenantId);
  if (!db) return null;
  try {
    const doc = await leerFiscalDocPorId(db, docId);
    return doc && perteneceAlTenant(doc, tenantId) ? doc : null;
  } catch {
    return null;
  }
}

/** Pre-check ND por prefijo `nd:<key>:%`. Espeja a memoria el hit de DB como hacia la ruta. */
export async function buscarNdPrevio(headerKey: string): Promise<StoredFiscalDoc | null> {
  const prefijo = `nd:${headerKey}:`;
  const fiscalDocs = crearAlmacenFiscalDocs();
  const memPrevio =
    [...fiscalDocs.comoMapaSoloLectura().values()].find(
      (d) => d.idempotency_key.startsWith(prefijo) && perteneceAlTenant(d),
    ) ?? null;
  if (memPrevio) return memPrevio;
  const db = dbActual();
  if (!db) return null;
  try {
    const previoDb = await leerNdPorHeaderKey(db, headerKey);
    if (previoDb) fiscalDocs.guardar(previoDb.idempotency_key, previoDb);
    return previoDb;
  } catch {
    return null;
  }
}

/** Factura 11/6/1 por sale_id en union (memoria + DB). */
export async function buscarFacturaParaNd(saleId: string, tenantId?: string): Promise<StoredFiscalDoc | null> {
  const esFactura = (d: StoredFiscalDoc) =>
    d.sale_id === saleId && (d.cbte_tipo === "11" || d.cbte_tipo === "6" || d.cbte_tipo === "1");
  const fiscalDocs = crearAlmacenFiscalDocs();
  const memDocs = [...fiscalDocs.comoMapaSoloLectura().values()].filter((d) =>
    perteneceAlTenant(d, tenantId),
  );
  const enMemoria = memDocs.find(esFactura) ?? null;
  if (enMemoria) return enMemoria;
  const db = dbActual();
  if (!db) return null;
  try {
    const dbDocs = await leerFiscalDocs(tenantId);
    if (!dbDocs) return null;
    return unionFiscalDocs(memDocs, dbDocs).find(esFactura) ?? null;
  } catch {
    return enMemoria;
  }
}

/** Lookup por idempotency_key en union (memoria primero, luego DB con espejo). Lectura con fallback a memoria. */
export async function buscarDocPorKey(key: string): Promise<StoredFiscalDoc | null> {
  const fiscalDocs = crearAlmacenFiscalDocs();
  const mem = fiscalDocs.obtener(key);
  if (mem && perteneceAlTenant(mem)) return mem;
  const db = dbActual();
  if (!db) return null;
  try {
    const doc = await leerFiscalDocPorKey(db, key);
    if (doc) fiscalDocs.guardar(doc.idempotency_key, doc);
    return doc;
  } catch {
    return null;
  }
}

/** NC acumuladas (13/8/3) por sale_id en union (memoria del tenant + DB). Para el tope de decidir_nc. */
export async function acumuladoNcParaVenta(saleId: string, tenantId?: string): Promise<bigint> {
  const fiscalDocs = crearAlmacenFiscalDocs();
  const memBase = tenantId
    ? memoriaDelTenant(tenantId)
    : [...fiscalDocs.comoMapaSoloLectura().values()].filter((d) => perteneceAlTenant(d));
  let docs = memBase;
  const db = dbActual();
  if (db) {
    try {
      const dbDocs = await leerFiscalDocs(tenantId);
      if (dbDocs) docs = unionFiscalDocs(memBase, dbDocs);
    } catch {
      docs = memBase;
    }
  }
  let acumulado = 0n;
  for (const d of docs) {
    if (d.sale_id === saleId && (d.cbte_tipo === "13" || d.cbte_tipo === "8" || d.cbte_tipo === "3")) {
      acumulado += BigInt(d.imp_total_centavos ?? "0");
    }
  }
  return acumulado;
}

/** Cobro asociado a la venta: memoria + cash_movements. Lectura con fallback a memoria. */
export async function hayCobroParaVenta(saleId: string): Promise<boolean> {
  const movimientos = crearListaMovimientos();
  const enMemoria = movimientos.listar().some((m) => m.sale_id === saleId);
  if (enMemoria) return true;
  const db = dbActual();
  if (!db) return enMemoria;
  try {
    const cobros = await listarMovimientosCaja(db, { tipo: "venta", saleId });
    return cobros.length > 0;
  } catch {
    return enMemoria;
  }
}

export type AsegurarDocResultado = { doc: StoredFiscalDoc; fuente: "db" | "existe" | "memoria" };

/** Alta idempotente por idempotency_key con espejo memoria (igual que la ruta historica). */
export async function asegurarDoc(doc: StoredFiscalDoc, tenantId?: string): Promise<AsegurarDocResultado> {
  const r = await asegurarFiscalDoc(doc, tenantId);
  crearAlmacenFiscalDocs().guardar(r.doc.idempotency_key, r.doc);
  return r;
}

export type ReencolarDocResultado =
  | { ok: true; doc: StoredFiscalDoc }
  | { ok: false; codigo: "inexistente" | "no-facturar" | "no-reintentable"; doc: StoredFiscalDoc | null };

function buscarEnMemoriaPorId(docId: string, tenantId?: string): StoredFiscalDoc | null {
  for (const d of crearAlmacenFiscalDocs().comoMapaSoloLectura().values()) {
    if (d.id === docId && perteneceAlTenant(d, tenantId)) return d;
  }
  return null;
}

function docNormalizadoDesdeNro(docNro: string): { readonly nro: string; readonly tipo: "80" | "96" } | null {
  const digitos = docNro.replace(/\D/g, "");
  if (digitos.length === 11) return { nro: digitos, tipo: "80" };
  if (digitos.length === 7 || digitos.length === 8) return { nro: digitos, tipo: "96" };
  return null;
}

function esReintentable(estado: StoredFiscalDoc["estado"]): boolean {
  return estado === "rechazado" || estado === "pendiente" || estado === "en_espera_de_datos";
}

function reencolarEnMemoria(doc: StoredFiscalDoc, corr: ReintentoCorrecciones, tenantId?: string): ReencolarDocResultado {
  const fiscalDocs = crearAlmacenFiscalDocs();
  const docNorm = corr.docNro !== undefined ? docNormalizadoDesdeNro(corr.docNro) : null;
  const actualizado: StoredFiscalDoc = {
    ...doc,
    estado: "pendiente",
    intentos: (doc.intentos ?? 0) + 1,
    proximo_intento: null,
    ultimo_error_codigo: null,
    motivo_castellano: null,
    ...(docNorm ? { doc_nro: docNorm.nro, doc_tipo: docNorm.tipo } : {}),
    ...(corr.condIva !== undefined ? { cond_iva_receptor: corr.condIva } : {}),
  };
  fiscalDocs.guardar(doc.idempotency_key, actualizado);
  void asegurarFiscalDoc(actualizado, tenantId).then(
    (r) => fiscalDocs.guardar(r.doc.idempotency_key, r.doc),
    () => {},
  );
  return { ok: true, doc: actualizado };
}

/** Reencolado DB-first con backfill desde memoria y via memoria ante caida (igual que la ruta historica). */
export async function reencolarDoc(
  docId: string,
  corr: ReintentoCorrecciones,
  tenantId?: string,
): Promise<ReencolarDocResultado> {
  const fiscalDocs = crearAlmacenFiscalDocs();
  const memDoc = buscarEnMemoriaPorId(docId, tenantId);
  const db = dbActual(tenantId);
  if (!db) {
    const doc = memDoc ?? null;
    if (!doc) return { ok: false, codigo: "inexistente", doc: null };
    if (doc.no_facturar) return { ok: false, codigo: "no-facturar", doc };
    if (!esReintentable(doc.estado)) {
      return { ok: false, codigo: "no-reintentable", doc };
    }
    return reencolarEnMemoria(doc, corr, tenantId);
  }
  try {
    let doc = memDoc;
    if (!doc) {
      try {
        const leido = await leerFiscalDocPorId(db, docId);
        doc = leido && perteneceAlTenant(leido, tenantId) ? leido : null;
      } catch {
        doc = null;
      }
    }
    if (!doc) return { ok: false, codigo: "inexistente", doc: null };
    if (doc.no_facturar) return { ok: false, codigo: "no-facturar", doc };
    if (!esReintentable(doc.estado)) {
      return { ok: false, codigo: "no-reintentable", doc };
    }
    let r = await reencolarFiscalDoc(db, docId, corr);
    if (!r.ok && r.codigo === "inexistente" && memDoc) {
      await asegurarFiscalDoc(memDoc, tenantId);
      r = await reencolarFiscalDoc(db, docId, corr);
    }
    if (!r.ok) {
      if (r.doc) fiscalDocs.guardar(r.doc.idempotency_key, r.doc);
      return r;
    }
    fiscalDocs.guardar(r.doc.idempotency_key, r.doc);
    return r;
  } catch (err) {
    if (err instanceof Error && err.message.includes("Falta tenant")) throw err;
    const doc = memDoc ?? (await buscarFiscalDocPorId(docId, tenantId));
    if (!doc) return { ok: false, codigo: "inexistente", doc: null };
    if (doc.no_facturar) return { ok: false, codigo: "no-facturar", doc };
    if (!esReintentable(doc.estado)) {
      return { ok: false, codigo: "no-reintentable", doc };
    }
    return reencolarEnMemoria(doc, corr, tenantId);
  }
}

/** Wizard actual: memoria, luego DB, luego inicial. Lectura con fallback a memoria. */
export async function leerWizard(tenantId: string): Promise<WizardEstado> {
  const mem = crearAlmacenFiscalWizard().obtener(tenantId);
  if (mem) return { ...mem };
  const db = dbActual();
  if (!db) return { ...wizard_inicial() };
  try {
    return (await leerWizardPorTenant(db, tenantId)) ?? { ...wizard_inicial() };
  } catch {
    return { ...wizard_inicial() };
  }
}

/** Persiste el wizard (DB-first) con espejo memoria. Sin DB queda en memoria como hoy. */
export async function guardarWizardEstado(tenantId: string, estado: WizardEstado): Promise<WizardEstado> {
  const db = dbActual();
  const guardado = await guardarWizard(db, tenantId, estado);
  const final = guardado ?? estado;
  crearAlmacenFiscalWizard().guardar(tenantId, { ...final });
  return { ...final };
}

/** Puerto de emision: Postgres del tenant o memoria sin base (igual que la ruta historica). */
export function obtenerPuertoFiscal(): PuertoFiscalDurable {
  const db = dbActual();
  return db ? puertoPostgres(db) : puertoMemoria();
}

/** CUIT para emitir: body, luego fiscal_settings del tenant actual, luego env. Sin tenant en multi no lee filas ajenas. */
export async function resolverCuitFiscal(bodyCuit: string | undefined): Promise<number | null> {
  const db = dbActual();
  let crudo = bodyCuit ?? "";
  if (!crudo && db) {
    try {
      const dueno = tenantActual();
      if (dueno) {
        const filas = await db
          .select({ cuit: fiscalSettings.cuit })
          .from(fiscalSettings)
          .where(eq(fiscalSettings.tenantId, dueno))
          .limit(1);
        crudo = filas[0]?.cuit ?? "";
      } else {
        // Sin dueño y con base viva solo ocurre en single: en multi la
        // falta de tenant ya devolvió null en dbActual.
        const filas = await db.select({ cuit: fiscalSettings.cuit }).from(fiscalSettings).limit(1);
        crudo = filas[0]?.cuit ?? "";
      }
    } catch {
      crudo = "";
    }
  }
  if (!crudo) {
    const duenoMem = tenantActual();
    if (duenoMem) {
      crudo = leerCadenaFiscal(duenoMem).versiones.at(-1)?.ficha.cuit ?? "";
    }
  }
  if (!crudo && !esModoAisladoPorTenant()) crudo = process.env["ARCA_CUIT_PROVEEDOR"] ?? "";
  const digitos = crudo.replace(/\D/g, "");
  if (!digitos || !validar_cuit(digitos)) return null;
  return Number(digitos);
}

export interface ConfigFiscalMostrador {
  readonly configurado: boolean;
  readonly delegacionActiva: boolean;
  readonly modo: "automatico" | "manual" | "desactivado";
  readonly condicionIva: "monotributo" | "exento" | "responsable_inscripto";
  readonly ptoVta: string;
  readonly cuit: string | null;
}

function normalizarModoFiscal(valor: string | undefined): ConfigFiscalMostrador["modo"] {
  if (valor && esModoFacturacion(valor)) return valor;
  return "automatico";
}

function normalizarCondicionEmisor(valor: string | undefined): ConfigFiscalMostrador["condicionIva"] {
  if (valor && esCondicionIvaEmisor(valor)) return valor;
  return "monotributo";
}

export async function leerConfigFiscalVigente(tenantId?: string): Promise<ConfigFiscalMostrador> {
  const dueno = tenantId ?? tenantActual() ?? undefined;
  if (esModoAisladoPorTenant() && !dueno) {
    return {
      configurado: false,
      delegacionActiva: false,
      modo: "desactivado",
      condicionIva: "monotributo",
      ptoVta: "3",
      cuit: null,
    };
  }
  const delegacionActiva = dueno ? (await leerWizard(dueno)).delegacion === "activa" : false;
  const db = dbActual(dueno);
  if (db) {
    try {
      const filas = dueno
        ? await db
            .select({
              cuit: fiscalSettings.cuit,
              condicionIva: fiscalSettings.condicionIva,
              puntoVenta: fiscalSettings.puntoVenta,
              modo: fiscalSettings.modo,
            })
            .from(fiscalSettings)
            .where(eq(fiscalSettings.tenantId, dueno))
            .limit(1)
        : await db
            .select({
              cuit: fiscalSettings.cuit,
              condicionIva: fiscalSettings.condicionIva,
              puntoVenta: fiscalSettings.puntoVenta,
              modo: fiscalSettings.modo,
            })
            .from(fiscalSettings)
            .limit(1);
      const fila = filas[0];
      if (fila) {
        return {
          configurado: Boolean(fila.cuit),
          delegacionActiva,
          modo: normalizarModoFiscal(fila.modo),
          condicionIva: normalizarCondicionEmisor(fila.condicionIva),
          ptoVta: fila.puntoVenta || "3",
          cuit: fila.cuit || null,
        };
      }
    } catch (error) {
      throw aBaseNoDisponible(error);
    }
  }
  if (dueno) {
    const vigente = leerCadenaFiscal(dueno).versiones.at(-1)?.ficha;
    if (vigente) {
      return {
        configurado: Boolean(vigente.cuit),
        delegacionActiva,
        modo: normalizarModoFiscal(vigente.modo),
        condicionIva: normalizarCondicionEmisor(vigente.condicion_iva),
        ptoVta: vigente.pto_vta || "3",
        cuit: vigente.cuit || null,
      };
    }
  }
  return {
    configurado: false,
    delegacionActiva,
    modo: "automatico",
    condicionIva: "monotributo",
    ptoVta: "3",
    cuit: null,
  };
}
