import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { locationAuditLog, productCodes, products, locations, productPhotos, ticketLines } from "../../db/schema.js";
import { pricingAuditLog } from "../../db/schema-precios.js";
import { escribirPreciosAltaEnTx, espejarPreciosAltaEnMemoria } from "./precios.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import { conTenant } from "../tenant-mode.js";
import { dondeTenant, filaConTenant, tenantIdAlSellar, tenantIdShared } from "../tenant-scope.js";
import { coincideDifuso, inicialesProducto } from "../../modules/inventario/busqueda.js";
import { listarTodasLasLineasTicket } from "../ticket-memoria.js";
import { normalizarSector } from "../../modules/inventario/sectores.js";
import { nombresUbicacionesRubro } from "../../modules/onboarding/ubicaciones-rubro.js";
import {
  borrarMetaCodigoMemoria,
  crearAlmacenCodigos,
  guardarMetaCodigoMemoria,
  obtenerMetaCodigoMemoria,
  tomarSiguienteCodigoInternoMemoria,
  crearAlmacenFotosProducto,
  crearAlmacenPrecios,
  crearAlmacenProductos,
  crearAlmacenSectores,
  crearAlmacenStock,
  crearAlmacenUbicaciones,
  crearListaAuditoria,
  crearListaPricingAuditLog,
  type AlmacenVivo,
  type FichaCatalogo,
  type UbicacionCatalogo,
} from "./_almacen.js";
import { esColumnaPorPesoFaltante } from "./drift-por-peso.js";
import {
  CODIGO_INTERNO_INICIAL,
  FalloBorradoCodigo,
  normalizarCodigo,
  reemplazarCodigo,
  siguienteCodigoInternoLibre,
  type CodigoProductoDetalle,
  type PersistenciaCodigos,
  type TipoCodigoProducto,
} from "./codigo-producto.js";

// PERS2-S23 (ADR-0062): catálogo DB-first, memoria solo en single sin base.

export type FichaProducto = FichaCatalogo;
export type Ubicacion = UbicacionCatalogo;

// Por qué vista de listado: la ficha guardada no lleva presentación; las
// iniciales y la foto se derivan al leer para no duplicar estado.
export type FichaListado = FichaProducto & { iniciales: string; fotoUrl: string | null };

// Por qué código + mensaje: el driver expone el 23505 y el nombre del índice via mensaje.
function esChoqueUnicoUbicacion(e: unknown): boolean {
  if (typeof (e as { code?: unknown }).code === "string" && (e as { code: string }).code === "23505") return true;
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("locations_nombre_lower_unique");
}

function espejarUbicacion(u: Ubicacion, ubicaciones: AlmacenVivo<Ubicacion>): void {
  ubicaciones.guardar(u.id, u);
}

function fichaDeFila(
  f: { sku: string; nombre: string; precioCentavos: bigint },
  sector: string,
  locationId: string | null = null,
  umbrales: { minStock: number | null; reorderQty: number | null } | null = null,
  porPeso = false,
  controlaVencimiento = false,
  archivado = false,
): FichaProducto {
  return {
    sku: f.sku,
    nombre: f.nombre,
    precioCentavos: Number(f.precioCentavos),
    porPeso,
    sector,
    locationId,
    archivado,
    controlaVencimiento,
    estado: "activo",
    minStock: umbrales?.minStock ?? null,
    reorderQty: umbrales?.reorderQty ?? null,
  };
}

function esColumnaLocationFaltante(e: unknown): boolean {
  if (typeof (e as { code?: unknown }).code === "string" && (e as { code: string }).code === "42703") return true;
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("location_id");
}

async function ubicacionesDb(db: TenantDb, skus: readonly string[]): Promise<Map<string, string | null>> {
  const mapa = new Map<string, string | null>();
  if (skus.length === 0) return mapa;
  try {
    const wSkus = dondeTenant(products.tenantId, inArray(products.sku, [...skus]));
    const filas = await db
      .select({ sku: products.sku, locationId: products.locationId })
      .from(products)
      .where(wSkus ?? inArray(products.sku, [...skus]));
    for (const f of filas) mapa.set(f.sku, f.locationId);
  } catch (e) {
    if (!esColumnaLocationFaltante(e)) throw e;
  }
  return mapa;
}

async function fijarLocationDb(db: TenantDb, sku: string, locationId: string | null): Promise<void> {
  try {
    const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
    await db.update(products).set({ locationId }).where(wSku ?? eq(products.sku, sku));
  } catch (e) {
    if (!esColumnaLocationFaltante(e)) throw e;
  }
}

// Por qué defensivo: mismo drift conocido que location_id; una base de
// tenant sin la migración 0027 no trae min_stock/reorder_qty y los umbrales
// quedan solo en el espejo en memoria en vez de romper la lectura.
function esColumnaUmbralFaltante(e: unknown): boolean {
  if (typeof (e as { code?: unknown }).code === "string" && (e as { code: string }).code === "42703") return true;
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("min_stock") || msg.includes("reorder_qty");
}

async function umbralesDb(db: TenantDb, skus: readonly string[]): Promise<Map<string, { minStock: number | null; reorderQty: number | null }>> {
  const mapa = new Map<string, { minStock: number | null; reorderQty: number | null }>();
  if (skus.length === 0) return mapa;
  try {
    const wSkus = dondeTenant(products.tenantId, inArray(products.sku, [...skus]));
    const filas = await db
      .select({ sku: products.sku, minStock: products.minStock, reorderQty: products.reorderQty })
      .from(products)
      .where(wSkus ?? inArray(products.sku, [...skus]));
    for (const f of filas) mapa.set(f.sku, { minStock: f.minStock, reorderQty: f.reorderQty });
  } catch (e) {
    if (!esColumnaUmbralFaltante(e)) throw e;
  }
  return mapa;
}

async function fijarUmbralesDb(db: TenantDb, sku: string, umbrales: { minStock: number | null; reorderQty: number | null }): Promise<void> {
  try {
    const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
    await db.update(products).set(umbrales).where(wSku ?? eq(products.sku, sku));
  } catch (e) {
    if (!esColumnaUmbralFaltante(e)) throw e;
  }
}

async function porPesoDb(db: TenantDb, skus: readonly string[]): Promise<Map<string, boolean>> {
  const mapa = new Map<string, boolean>();
  if (skus.length === 0) return mapa;
  try {
    const wSkus = dondeTenant(products.tenantId, inArray(products.sku, [...skus]));
    const filas = await db
      .select({ sku: products.sku, porPeso: products.porPeso })
      .from(products)
      .where(wSkus ?? inArray(products.sku, [...skus]));
    for (const f of filas) mapa.set(f.sku, f.porPeso);
  } catch (e) {
    if (!esColumnaPorPesoFaltante(e)) throw e;
  }
  return mapa;
}

async function fijarPorPesoDb(db: TenantDb, sku: string, porPeso: boolean): Promise<void> {
  try {
    const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
    await db.update(products).set({ porPeso }).where(wSku ?? eq(products.sku, sku));
  } catch (e) {
    if (!esColumnaPorPesoFaltante(e)) throw e;
  }
}

function esColumnaControlaVencimientoFaltante(e: unknown): boolean {
  if (typeof (e as { code?: unknown }).code === "string" && (e as { code: string }).code === "42703") return true;
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("controla_vencimiento");
}

async function controlaVencimientoDb(db: TenantDb, skus: readonly string[]): Promise<Map<string, boolean>> {
  const mapa = new Map<string, boolean>();
  if (skus.length === 0) return mapa;
  try {
    const wSkus = dondeTenant(products.tenantId, inArray(products.sku, [...skus]));
    const filas = await db
      .select({ sku: products.sku, controlaVencimiento: products.controlaVencimiento })
      .from(products)
      .where(wSkus ?? inArray(products.sku, [...skus]));
    for (const f of filas) mapa.set(f.sku, f.controlaVencimiento);
  } catch (e) {
    if (!esColumnaControlaVencimientoFaltante(e)) throw e;
  }
  return mapa;
}

async function fijarControlaVencimientoDb(db: TenantDb, sku: string, controlaVencimiento: boolean): Promise<void> {
  try {
    const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
    await db.update(products).set({ controlaVencimiento }).where(wSku ?? eq(products.sku, sku));
  } catch (e) {
    if (!esColumnaControlaVencimientoFaltante(e)) throw e;
  }
}

function esColumnaArchivadoFaltante(e: unknown): boolean {
  if (typeof (e as { code?: unknown }).code === "string" && (e as { code: string }).code === "42703") return true;
  const msg = e instanceof Error ? e.message : String(e);
  return msg.includes("archivado");
}

async function archivadosDb(db: TenantDb, skus: readonly string[]): Promise<Map<string, boolean>> {
  const mapa = new Map<string, boolean>();
  if (skus.length === 0) return mapa;
  try {
    const wSkus = dondeTenant(products.tenantId, inArray(products.sku, [...skus]));
    const filas = await db
      .select({ sku: products.sku, archivado: products.archivado })
      .from(products)
      .where(wSkus ?? inArray(products.sku, [...skus]));
    for (const f of filas) mapa.set(f.sku, f.archivado);
  } catch (e) {
    if (!esColumnaArchivadoFaltante(e)) throw e;
  }
  return mapa;
}

async function fijarArchivadoDb(db: TenantDb, sku: string, archivado: boolean): Promise<void> {
  try {
    const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
    await db.update(products).set({ archivado }).where(wSku ?? eq(products.sku, sku));
  } catch (e) {
    if (!esColumnaArchivadoFaltante(e)) throw e;
  }
}

async function productoTieneVentas(db: TenantDb | null, sku: string): Promise<boolean> {
  if (!db) return listarTodasLasLineasTicket().some((l) => l.product_id === sku);
  const filas = await db
    .select({ id: ticketLines.id })
    .from(ticketLines)
    .innerJoin(products, eq(products.id, ticketLines.productId))
    .where(dondeTenant(ticketLines.tenantId, eq(products.sku, sku)))
    .limit(1);
  return filas.length > 0;
}

async function flagPorPesoCambiaConVentas(base: FichaProducto, parche: ParcheProducto, db: TenantDb | null, sku: string): Promise<boolean> {
  if (parche.porPeso === undefined || parche.porPeso === (base.porPeso ?? false)) return false;
  return productoTieneVentas(db, sku);
}

// ALR-S1: min_stock entero >= 0 (null limpia), reorder_qty entero > 0
// (null limpia). El API valida con zod; el repo revalida para quien lo
// llame directo. Devuelve el mensaje o null cuando es válido.
export function validarUmbrales(minStock: number | null | undefined, reorderQty: number | null | undefined): string | null {
  if (minStock !== undefined && minStock !== null && (!Number.isInteger(minStock) || minStock < 0)) {
    return "min_stock debe ser entero >= 0 o null";
  }
  if (reorderQty !== undefined && reorderQty !== null && (!Number.isInteger(reorderQty) || reorderQty <= 0)) {
    return "reorder_qty debe ser entero > 0 o null";
  }
  return null;
}

async function ubicacionExiste(id: string): Promise<boolean> {
  return (await listarUbicaciones()).some((u) => u.id === id);
}

// Por qué última foto: el alta agrega al final y no hay borrado; el espejo en
// memoria ya trae ese orden.
function fotoMemoria(sku: string): string | null {
  const arr = crearAlmacenFotosProducto().obtener(sku) ?? [];
  return arr.length > 0 ? (arr[arr.length - 1]?.url ?? null) : null;
}

function conPresentacion(ficha: FichaProducto, fotoUrl: string | null): FichaListado {
  return { ...ficha, iniciales: inicialesProducto(ficha.nombre), fotoUrl };
}

// Por qué orden por creada: la foto vigente es la carga más reciente del sku.
async function fotosRecientesDb(db: TenantDb, skus: readonly string[]): Promise<Map<string, string>> {
  const recientes = new Map<string, string>();
  if (skus.length === 0) return recientes;
  const wSkus = dondeTenant(productPhotos.tenantId, inArray(productPhotos.sku, [...skus]));
  const filas = await db
    .select({ sku: productPhotos.sku, url: productPhotos.url })
    .from(productPhotos)
    .where(wSkus ?? inArray(productPhotos.sku, [...skus]))
    .orderBy(desc(productPhotos.createdAt));
  for (const f of filas) {
    if (!recientes.has(f.sku)) recientes.set(f.sku, f.url);
  }
  return recientes;
}

// Por qué doble fuente: la DB puede no tener la foto (alta vieja) y el espejo
// en memoria sí; el cliente muestra placeholder solo si ambas faltan.
async function presentarDb(db: TenantDb, fichas: FichaProducto[]): Promise<FichaListado[]> {
  const recientes = await fotosRecientesDb(
    db,
    fichas.map((f) => f.sku),
  );
  return fichas.map((f) => conPresentacion(f, recientes.get(f.sku) ?? fotoMemoria(f.sku)));
}

// Por qué espejo: la memoria del proceso sigue hasta el retiro (P2.2).

function normalizarTipoCodigo(valor: unknown): TipoCodigoProducto {
  return valor === "interno" || valor === "caja" ? valor : "unidad";
}

function normalizarMultiplicador(valor: unknown): number {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 1 ? valor : 1;
}

function metaCodigoMemoria(cod: string): { codigo: string; tipo: TipoCodigoProducto; multiplicador: number } {
  const meta = obtenerMetaCodigoMemoria(cod);
  return {
    codigo: cod,
    tipo: normalizarTipoCodigo(meta?.tipo),
    multiplicador: normalizarMultiplicador(meta?.multiplicador),
  };
}

export async function buscarProductoPorCodigo(
  codigo: string,
): Promise<{
  ficha: FichaListado;
  codigoMatch: { codigo: string; tipo: TipoCodigoProducto; multiplicador: number };
  fuente: "db" | "memoria";
} | null> {
  const productos = crearAlmacenProductos();
  const codigos = crearAlmacenCodigos();
  const cod = normalizarCodigo(codigo);
  if (!cod) return null;
  const enMemoria = codigos.obtener(cod);
  const memoria = enMemoria ? (productos.obtener(enMemoria) ?? null) : null;
  const db = dbVivaTenant();
  if (!db) {
    return memoria
      ? { ficha: conPresentacion(memoria, fotoMemoria(memoria.sku)), codigoMatch: metaCodigoMemoria(cod), fuente: "memoria" }
      : null;
  }
  try {
    const wCod = dondeTenant(productCodes.tenantId, eq(productCodes.codigo, cod));
    const filas = await db
      .select()
      .from(productCodes)
      .where(wCod ?? eq(productCodes.codigo, cod))
      .limit(1);
    const fila = filas[0];
    if (!fila) {
      return memoria
        ? { ficha: conPresentacion(memoria, fotoMemoria(memoria.sku)), codigoMatch: metaCodigoMemoria(cod), fuente: "memoria" }
        : null;
    }
    const codigoMatch = {
      codigo: fila.codigo,
      tipo: normalizarTipoCodigo((fila as { tipo?: unknown }).tipo),
      multiplicador: normalizarMultiplicador((fila as { multiplicador?: unknown }).multiplicador),
    };
    const wProd = dondeTenant(products.tenantId, eq(products.sku, fila.sku));
    const prods = await db
      .select({ sku: products.sku, nombre: products.nombre, precioCentavos: products.precioCentavos, sector: products.sector })
      .from(products)
      .where(wProd ?? eq(products.sku, fila.sku))
      .limit(1);
    const p = prods[0];
    if (!p) {
      return memoria
        ? { ficha: conPresentacion(memoria, fotoMemoria(memoria.sku)), codigoMatch: metaCodigoMemoria(cod), fuente: "memoria" }
        : null;
    }
    // Por qué ubicación de memoria primero: el espejo es la escritura más
    // reciente del proceso; la DB solo rellena fichas sin espejo.
    const enMem = productos.obtener(p.sku);
    const ubicDb = enMem ? null : (await ubicacionesDb(db, [p.sku])).get(p.sku) ?? null;
    // Por qué umbrales con la misma precedencia: el espejo trae la
    // escritura más reciente del proceso; la DB rellena lo sin espejo.
    const umDb = enMem ? null : (await umbralesDb(db, [p.sku])).get(p.sku) ?? null;
    const ppDb = enMem ? undefined : (await porPesoDb(db, [p.sku])).get(p.sku);
    const cvDb = enMem ? undefined : (await controlaVencimientoDb(db, [p.sku])).get(p.sku);
    const archDb = enMem ? undefined : (await archivadosDb(db, [p.sku])).get(p.sku);
    const ficha: FichaProducto = {
      ...fichaDeFila(
        p,
        enMem?.sector ?? normalizarSector(p.sector),
        enMem?.locationId ?? ubicDb,
        enMem ? { minStock: enMem.minStock, reorderQty: enMem.reorderQty } : umDb,
        enMem?.porPeso ?? ppDb,
        enMem?.controlaVencimiento ?? cvDb ?? false,
        enMem?.archivado ?? archDb ?? false,
      ),
      estado: enMem?.estado ?? "activo",
    };
    const recientes = await fotosRecientesDb(db, [ficha.sku]);
    return { ficha: conPresentacion(ficha, recientes.get(ficha.sku) ?? fotoMemoria(ficha.sku)), codigoMatch, fuente: "db" };
  } catch (e) {
    productos.anteFalloPersistencia(e);
    return memoria
      ? { ficha: conPresentacion(memoria, fotoMemoria(memoria.sku)), codigoMatch: metaCodigoMemoria(cod), fuente: "memoria" }
      : null;
  }
}

export async function listarProductos(q: string): Promise<{ fichas: FichaListado[]; fuente: "db" | "memoria" }> {
  const productos = crearAlmacenProductos();
  const existencias = crearAlmacenStock();
  const precios = crearAlmacenPrecios();
  const db = dbVivaTenant();
  if (!db)
    return {
      fichas: filtrar([...productos.comoMapaSoloLectura().values()], q, existencias, precios).map((f) =>
        conPresentacion(f, fotoMemoria(f.sku)),
      ),
      fuente: "memoria",
    };
  try {
    const wLista = dondeTenant(products.tenantId);
    const filas = wLista
      ? await db
          .select({ sku: products.sku, nombre: products.nombre, precioCentavos: products.precioCentavos, sector: products.sector })
          .from(products)
          .where(wLista)
      : await db
          .select({ sku: products.sku, nombre: products.nombre, precioCentavos: products.precioCentavos, sector: products.sector })
          .from(products);
    const union = new Map<string, FichaProducto>();
    for (const p of productos.comoMapaSoloLectura().values()) union.set(p.sku, p);
    const ubicDb = await ubicacionesDb(
      db,
      filas.map((f) => f.sku),
    );
    const umDb = await umbralesDb(
      db,
      filas.map((f) => f.sku),
    );
    const ppDb = await porPesoDb(
      db,
      filas.map((f) => f.sku),
    );
    const cvDb = await controlaVencimientoDb(
      db,
      filas.map((f) => f.sku),
    );
    const archDb = await archivadosDb(
      db,
      filas.map((f) => f.sku),
    );
    for (const f of filas) {
      if (!union.has(f.sku)) {
        union.set(
          f.sku,
          fichaDeFila(
            f,
            normalizarSector(f.sector),
            ubicDb.get(f.sku) ?? null,
            umDb.get(f.sku) ?? null,
            ppDb.get(f.sku) ?? false,
            cvDb.get(f.sku) ?? false,
            archDb.get(f.sku) ?? false,
          ),
        );
      }
    }
    let lista = [...union.values()];
    if (lista.length === 0 && existencias.contiene("demo-sku-1")) {
      lista = [{ sku: "demo-sku-1", nombre: "Demo", precioCentavos: precios.obtener("demo-sku-1") ?? 15000, sector: "general", locationId: null, archivado: false, controlaVencimiento: false, estado: "activo", minStock: null, reorderQty: null }];
    }
    const filtradas = filtrar(lista, q, existencias, precios);
    return { fichas: await presentarDb(db, filtradas), fuente: "db" };
  } catch (e) {
    productos.anteFalloPersistencia(e);
    return {
      fichas: filtrar([...productos.comoMapaSoloLectura().values()], q, existencias, precios).map((f) =>
        conPresentacion(f, fotoMemoria(f.sku)),
      ),
      fuente: "memoria",
    };
  }
}

// Los SKU del archivo llegan trimmeados en mayúsculas; el mapa se normaliza igual.
export async function leerStockActualPorSkus(skus: readonly string[]): Promise<Map<string, number>> {
  const claves = [...new Set(skus.map((s) => s.trim().toUpperCase()).filter((s) => s !== ""))];
  const resultado = new Map<string, number>();
  if (claves.length === 0) return resultado;
  const db = dbVivaTenant();
  if (!db) {
    const existencias = crearAlmacenStock().mapaVivo();
    for (const sku of claves) {
      const exacto = existencias.get(sku);
      if (typeof exacto === "number") {
        resultado.set(sku, exacto);
        continue;
      }
      for (const [clave, valor] of existencias) {
        if (clave.toUpperCase() === sku && typeof valor === "number") {
          resultado.set(sku, valor);
          break;
        }
      }
    }
    return resultado;
  }
  const wSkus = dondeTenant(products.tenantId, inArray(products.sku, claves));
  const filas = await db
    .select({ sku: products.sku, stockActual: products.stockActual })
    .from(products)
    .where(wSkus ?? inArray(products.sku, claves));
  for (const fila of filas) resultado.set(fila.sku.toUpperCase(), fila.stockActual);
  return resultado;
}

// STOCK-E5 [tenant]: lee los códigos activos dentro del tenant para mostrarlos separados del SKU en el panel.
export async function leerCodigosPorSkus(skus: readonly string[]): Promise<Map<string, string>> {
  const claves = [...new Set(skus.map((s) => s.trim().toUpperCase()).filter((s) => s !== ""))];
  const resultado = new Map<string, string>();
  if (claves.length === 0) return resultado;
  const db = dbVivaTenant();
  if (!db) {
    const codigos = crearAlmacenCodigos().mapaVivo();
    const buscados = new Set(claves);
    for (const [codigo, sku] of codigos) {
      const clave = sku.trim().toUpperCase();
      if (buscados.has(clave) && !resultado.has(clave)) resultado.set(clave, codigo);
    }
    return resultado;
  }
  const filtroTenant = dondeTenant(productCodes.tenantId, inArray(productCodes.sku, claves));
  const filas = await db
    .select({ sku: productCodes.sku, codigo: productCodes.codigo })
    .from(productCodes)
    .where(filtroTenant ?? inArray(productCodes.sku, claves));
  for (const fila of filas) {
    const clave = fila.sku.trim().toUpperCase();
    if (!resultado.has(clave)) resultado.set(clave, fila.codigo);
  }
  return resultado;
}

function filtrar(lista: FichaProducto[], q: string, existencias: AlmacenVivo<number>, precios: AlmacenVivo<number>): FichaProducto[] {
  const query = q.trim().toUpperCase();
  if (lista.length === 0 && existencias.contiene("demo-sku-1")) {
    return [{ sku: "demo-sku-1", nombre: "Demo", precioCentavos: precios.obtener("demo-sku-1") ?? 15000, sector: "general", locationId: null, archivado: false, controlaVencimiento: false, estado: "activo", minStock: null, reorderQty: null }];
  }
  if (!query) return lista;
  // Por qué difusa sobre exacta: el mostrador tipea rápido y con tildes.
  return lista.filter((p) => coincideDifuso([p.sku, p.nombre], q));
}

export interface AltaProductoInput {
  readonly sku: string;
  readonly nombre: string;
  readonly precioCentavos: number;
  readonly porPeso?: boolean | undefined;
  readonly sector: string;
  readonly codigo?: string | undefined;
  readonly controlaVencimiento: boolean;
  readonly locationId?: string | undefined;
  readonly minStock?: number | null | undefined;
  readonly reorderQty?: number | null | undefined;
  readonly foto?: { url: string; ancho: number; alto: number; bytes: number } | undefined;
  readonly costoCentavos?: number | null | undefined;
  readonly modoPrecio?: "markup_fijo" | "manual" | undefined;
  readonly markupBp?: number | undefined;
  readonly creadoPor?: string | undefined;
}

export async function leerCodigosDetallePorSkus(skus: readonly string[]): Promise<Map<string, CodigoProductoDetalle[]>> {
  const claves = [...new Set(skus.map((s) => s.trim().toUpperCase()).filter((s) => s !== ""))];
  const resultado = new Map<string, CodigoProductoDetalle[]>();
  if (claves.length === 0) return resultado;
  const db = dbVivaTenant();
  if (!db) {
    const codigos = crearAlmacenCodigos().mapaVivo();
    const buscados = new Set(claves);
    for (const [codigo, sku] of codigos) {
      const clave = sku.trim().toUpperCase();
      if (!buscados.has(clave)) continue;
      const meta = metaCodigoMemoria(codigo);
      const lista = resultado.get(clave) ?? [];
      lista.push({ sku: clave, ...meta });
      resultado.set(clave, lista);
    }
    return resultado;
  }
  const filtroTenant = dondeTenant(productCodes.tenantId, inArray(productCodes.sku, claves));
  const filas = await db
    .select({
      sku: productCodes.sku,
      codigo: productCodes.codigo,
      tipo: productCodes.tipo,
      multiplicador: productCodes.multiplicador,
    })
    .from(productCodes)
    .where(filtroTenant ?? inArray(productCodes.sku, claves));
  for (const fila of filas) {
    const clave = fila.sku.trim().toUpperCase();
    const lista = resultado.get(clave) ?? [];
    lista.push({
      sku: clave,
      codigo: fila.codigo,
      tipo: normalizarTipoCodigo(fila.tipo),
      multiplicador: normalizarMultiplicador(fila.multiplicador),
    });
    resultado.set(clave, lista);
  }
  return resultado;
}

async function reservarCodigoInternoMemoria(codigos: AlmacenVivo<string>): Promise<string> {
  return siguienteCodigoInternoLibre(
    async () => {
      return tomarSiguienteCodigoInternoMemoria();
    },
    async (candidato) => codigos.contiene(candidato),
  );
}

async function reservarCodigoInternoDb(
  tx: Parameters<Parameters<TenantDb["transaction"]>[0]>[0],
  tid: string | null,
): Promise<string> {
  return siguienteCodigoInternoLibre(
    async () => {
      if (tid) {
        const res = await tx.execute(
          sql`insert into tenant_code_sequences (tenant_id, next_code) values (${tid}::uuid, ${CODIGO_INTERNO_INICIAL + 1}) on conflict (tenant_id) do update set next_code = tenant_code_sequences.next_code + 1, updated_at = now() returning (next_code - 1) as codigo`,
        );
        const fila = (res as unknown as { rows?: Array<{ codigo?: unknown }> }).rows?.[0] ?? (res as unknown as Array<{ codigo?: unknown }>)[0];
        const n = Number(fila?.codigo);
        if (Number.isInteger(n) && n >= 1) return n;
      }
      return tomarSiguienteCodigoInternoMemoria();
    },
    async (candidato) => {
      const wCod = dondeTenant(productCodes.tenantId, eq(productCodes.codigo, candidato));
      const filas = await tx
        .select({ codigo: productCodes.codigo })
        .from(productCodes)
        .where(wCod ?? eq(productCodes.codigo, candidato))
        .limit(1);
      return filas.length > 0;
    },
  );
}

export type AltaProductoResultado =
  | { ok: true; ficha: FichaProducto; codigo: string | null; fuente: "db" | "memoria" }
  | { ok: false; codigo: "SKU_DUPLICADO" | "CODIGO_DUPLICADO" | "UBICACION_DESCONOCIDA" | "UMBRAL_INVALIDO"; error: string };

export async function altaProducto(input: AltaProductoInput): Promise<AltaProductoResultado> {
  const productos = crearAlmacenProductos();
  const codigos = crearAlmacenCodigos();
  const existencias = crearAlmacenStock();
  const precios = crearAlmacenPrecios();
  const sectores = crearAlmacenSectores();
  const fotos = crearAlmacenFotosProducto();
  const sku = input.sku.trim().toUpperCase();
  if (productos.contiene(sku) || existencias.contiene(sku) || existencias.contiene(input.sku)) {
    if (productos.contiene(sku)) return { ok: false, codigo: "SKU_DUPLICADO", error: "sku duplicado" };
  }
  const cod = normalizarCodigo(input.codigo);
  if (cod) {
    const dueno = await persistenciaCodigosMemoria(codigos).dueno(cod);
    if (dueno !== null) return { ok: false, codigo: "CODIGO_DUPLICADO", error: "codigo duplicado" };
  }
  // Por qué validar ubicación: products.location_id referencia locations;
  // un id inexistente se rechaza con 422 en vez de romper la FK.
  if (input.locationId !== undefined && !(await ubicacionExiste(input.locationId))) {
    return { ok: false, codigo: "UBICACION_DESCONOCIDA", error: "ubicacion desconocida" };
  }
  const umbralMal = validarUmbrales(input.minStock, input.reorderQty);
  if (umbralMal) return { ok: false, codigo: "UMBRAL_INVALIDO", error: umbralMal };
  const ficha: FichaProducto = {
    sku,
    nombre: input.nombre,
    precioCentavos: input.precioCentavos,
    porPeso: input.porPeso ?? false,
    sector: normalizarSector(input.sector),
    locationId: input.locationId ?? null,
    archivado: false,
    controlaVencimiento: input.controlaVencimiento,
    estado: "activo",
    minStock: input.minStock ?? null,
    reorderQty: input.reorderQty ?? null,
  };
  const preciosAlta = {
    sku,
    precioCentavos: input.precioCentavos,
    ...(input.costoCentavos !== undefined ? { costoCentavos: input.costoCentavos } : {}),
    ...(input.modoPrecio !== undefined ? { modoPrecio: input.modoPrecio } : {}),
    ...(input.markupBp !== undefined ? { markupBp: input.markupBp } : {}),
    ...(input.creadoPor !== undefined ? { creadoPor: input.creadoPor } : {}),
  };

  const db = dbVivaTenant();
  if (!db) {
    const tipoCodigo: TipoCodigoProducto = cod ? "unidad" : "interno";
    const codFinal = cod ?? (await reservarCodigoInternoMemoria(codigos));
    espejoProducto(ficha, codFinal, input.foto, productos, existencias, precios, sectores, codigos, fotos, tipoCodigo, 1);
    espejarPreciosAltaEnMemoria(preciosAlta);
    return { ok: true, ficha, codigo: codFinal, fuente: "memoria" };
  }
  try {
    const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
    const previoSku = await db
      .select({ sku: products.sku })
      .from(products)
      .where(wSku ?? eq(products.sku, sku))
      .limit(1);
    if (previoSku[0]) return { ok: false, codigo: "SKU_DUPLICADO", error: "sku duplicado" };
    if (cod) {
      const dueno = await persistenciaCodigosDb(db, codigos).dueno(cod);
      if (dueno !== null) return { ok: false, codigo: "CODIGO_DUPLICADO", error: "codigo duplicado" };
    }
    // ADR-0116 C3: en shared el alta pega tenant_id; uniques globales siguen hasta el cierre.
    const tid = tenantIdAlSellar();
    const ahora = new Date();
    const tipoCodigo: TipoCodigoProducto = cod ? "unidad" : "interno";
    let codFinal = cod;
    await db.transaction(async (tx) => {
      if (tid) {
        await tx.execute(
          sql`insert into products (sku, nombre, precio_centavos, stock_actual, sector, tenant_id) values (${sku}, ${input.nombre}, ${input.precioCentavos}, 0, ${ficha.sector}, ${tid}::uuid) on conflict do nothing`,
        );
      } else {
        await tx.execute(
          sql`insert into products (sku, nombre, precio_centavos, stock_actual, sector) values (${sku}, ${input.nombre}, ${input.precioCentavos}, 0, ${ficha.sector}) on conflict do nothing`,
        );
      }
      codFinal = cod ?? (await reservarCodigoInternoDb(tx, tid ?? null));
      await tx.insert(productCodes).values(
        filaConTenant({ codigo: codFinal, sku, padre: null, tipo: tipoCodigo, multiplicador: 1 }),
      );
      if (input.foto) {
        await tx
          .insert(productPhotos)
          .values(
            filaConTenant({ sku, url: input.foto.url, ancho: input.foto.ancho, alto: input.foto.alto, bytes: input.foto.bytes }),
          );
      }
      await escribirPreciosAltaEnTx(tx, preciosAlta, ahora);
    });
    // Por qué update separado: el insert crudo omite location_id a
    // propósito (drift de bases sin la 0021); fijarLocationDb tolera eso.
    if (ficha.locationId !== null) await fijarLocationDb(db, sku, ficha.locationId);
    // Por qué separado como location_id: el insert crudo tampoco lleva los
    // umbrales (drift de bases sin la 0027); fijarUmbralesDb tolera eso.
    if (ficha.minStock !== null || ficha.reorderQty !== null) {
      await fijarUmbralesDb(db, sku, { minStock: ficha.minStock, reorderQty: ficha.reorderQty });
    }
    if (ficha.porPeso) await fijarPorPesoDb(db, sku, true);
    if (ficha.controlaVencimiento) await fijarControlaVencimientoDb(db, sku, true);
    espejoProducto(ficha, codFinal, input.foto, productos, existencias, precios, sectores, codigos, fotos, tipoCodigo, 1);
    espejarPreciosAltaEnMemoria(preciosAlta);
    return { ok: true, ficha, codigo: codFinal, fuente: "db" };
  } catch (e) {
    if (typeof (e as { code?: unknown })?.code === "string" && (e as { code: string }).code === "23505") {
      return { ok: false, codigo: "CODIGO_DUPLICADO", error: "codigo duplicado" };
    }
    productos.anteFalloPersistencia(e);
    const tipoCodigo: TipoCodigoProducto = cod ? "unidad" : "interno";
    const codFallback = cod ?? (await reservarCodigoInternoMemoria(codigos));
    espejoProducto(ficha, codFallback, input.foto, productos, existencias, precios, sectores, codigos, fotos, tipoCodigo, 1);
    espejarPreciosAltaEnMemoria(preciosAlta);
    return { ok: true, ficha, codigo: codFallback, fuente: "memoria" };
  }
}

function persistenciaCodigosDb(db: TenantDb, codigos: AlmacenVivo<string>): PersistenciaCodigos {
  return {
    async codigoViejo(sku) {
      const wSku = dondeTenant(productCodes.tenantId, eq(productCodes.sku, sku));
      const filas = await db
        .select({ codigo: productCodes.codigo })
        .from(productCodes)
        .where(wSku ?? eq(productCodes.sku, sku))
        .limit(1);
      return filas[0]?.codigo ?? null;
    },
    async dueno(codigo) {
      const wCod = dondeTenant(productCodes.tenantId, eq(productCodes.codigo, codigo));
      const filas = await db
        .select({ sku: productCodes.sku })
        .from(productCodes)
        .where(wCod ?? eq(productCodes.codigo, codigo))
        .limit(1);
      return filas[0]?.sku ?? null;
    },
    async borrar(_sku, codigo) {
      const wCod = dondeTenant(productCodes.tenantId, eq(productCodes.codigo, codigo));
      await db.delete(productCodes).where(wCod ?? eq(productCodes.codigo, codigo));
      codigos.mapaVivo().delete(codigo);
      borrarMetaCodigoMemoria(codigo);
    },
    async guardar(sku, codigo) {
      await db.insert(productCodes).values(filaConTenant({ codigo, sku, padre: null, tipo: "unidad", multiplicador: 1 }));
      codigos.guardar(codigo, sku);
      guardarMetaCodigoMemoria(codigo, { tipo: "unidad", multiplicador: 1 });
    },
  };
}

function persistenciaCodigosMemoria(codigos: AlmacenVivo<string>): PersistenciaCodigos {
  return {
    async codigoViejo(sku) {
      for (const [cod, dueno] of codigos.comoMapaSoloLectura()) if (dueno === sku) return cod;
      return null;
    },
    async dueno(codigo) {
      return codigos.obtener(codigo) ?? null;
    },
    async borrar(_sku, codigo) {
      codigos.mapaVivo().delete(codigo);
      borrarMetaCodigoMemoria(codigo);
    },
    async guardar(sku, codigo) {
      codigos.guardar(codigo, sku);
      guardarMetaCodigoMemoria(codigo, { tipo: "unidad", multiplicador: 1 });
    },
  };
}

function espejoProducto(
  ficha: FichaProducto,
  cod: string | null,
  foto: { url: string; ancho: number; alto: number; bytes: number } | undefined,
  productos: AlmacenVivo<FichaProducto>,
  existencias: AlmacenVivo<number>,
  precios: AlmacenVivo<number>,
  sectores: AlmacenVivo<string>,
  codigos: AlmacenVivo<string>,
  fotos: AlmacenVivo<Array<{ id: string; url: string; ancho: number; alto: number; bytes: number }>>,
  tipoCodigo: TipoCodigoProducto = "unidad",
  multiplicador = 1,
): void {
  productos.guardar(ficha.sku, ficha);
  if (!existencias.contiene(ficha.sku)) existencias.guardar(ficha.sku, 0);
  precios.guardar(ficha.sku, ficha.precioCentavos);
  sectores.guardar(ficha.sku, ficha.sector);
  if (cod) {
    codigos.guardar(cod, ficha.sku);
    guardarMetaCodigoMemoria(cod, { tipo: tipoCodigo, multiplicador });
  }
  if (foto) {
    const arr = fotos.obtener(ficha.sku) ?? [];
    arr.push({ id: randomUUID(), url: foto.url, ancho: foto.ancho, alto: foto.alto, bytes: foto.bytes });
    fotos.guardar(ficha.sku, arr);
  }
}

export type AgregarCodigoResultado =
  | { ok: true; detalle: CodigoProductoDetalle }
  | { ok: false; codigo: "DESCONOCIDO" | "CODIGO_DUPLICADO" | "INVALIDO"; error: string };

export async function agregarCodigoProducto(
  skuInput: string,
  input: { codigo: string; tipo?: TipoCodigoProducto; multiplicador?: number },
): Promise<AgregarCodigoResultado> {
  const sku = skuInput.trim().toUpperCase();
  const cod = normalizarCodigo(input.codigo);
  const tipo = normalizarTipoCodigo(input.tipo);
  const multiplicador = normalizarMultiplicador(input.multiplicador);
  if (!sku || !cod) return { ok: false, codigo: "INVALIDO", error: "sku o codigo invalido" };

  const productos = crearAlmacenProductos();
  const codigos = crearAlmacenCodigos();
  const db = dbVivaTenant();
  if (!db) {
    if (!productos.contiene(sku)) return { ok: false, codigo: "DESCONOCIDO", error: "desconocido" };
    const dueno = codigos.obtener(cod) ?? null;
    if (dueno !== null && dueno !== sku) return { ok: false, codigo: "CODIGO_DUPLICADO", error: "codigo duplicado" };
    codigos.guardar(cod, sku);
    guardarMetaCodigoMemoria(cod, { tipo, multiplicador });
    return { ok: true, detalle: { sku, codigo: cod, tipo, multiplicador } };
  }
  const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
  const existeProd = await db
    .select({ sku: products.sku })
    .from(products)
    .where(wSku ?? eq(products.sku, sku))
    .limit(1);
  if (existeProd.length === 0) return { ok: false, codigo: "DESCONOCIDO", error: "desconocido" };

  const dueno = await persistenciaCodigosDb(db, codigos).dueno(cod);
  if (dueno !== null && dueno !== sku) return { ok: false, codigo: "CODIGO_DUPLICADO", error: "codigo duplicado" };
  if (dueno === null) {
    try {
      await db.insert(productCodes).values(filaConTenant({ codigo: cod, sku, padre: null, tipo, multiplicador }));
    } catch (e) {
      if (typeof (e as { code?: unknown })?.code === "string" && (e as { code: string }).code === "23505") {
        return { ok: false, codigo: "CODIGO_DUPLICADO", error: "codigo duplicado" };
      }
      throw e;
    }
  } else {
    const wUpd = dondeTenant(productCodes.tenantId, and(eq(productCodes.sku, sku), eq(productCodes.codigo, cod)));
    await db
      .update(productCodes)
      .set({ tipo, multiplicador })
      .where(wUpd ?? and(eq(productCodes.sku, sku), eq(productCodes.codigo, cod)));
  }
  codigos.guardar(cod, sku);
  guardarMetaCodigoMemoria(cod, { tipo, multiplicador });
  return { ok: true, detalle: { sku, codigo: cod, tipo, multiplicador } };
}

export async function quitarCodigoProducto(skuInput: string, codigoInput: string): Promise<{ ok: true } | { ok: false }> {
  const sku = skuInput.trim().toUpperCase();
  const cod = normalizarCodigo(codigoInput);
  if (!sku || !cod) return { ok: false };
  const codigos = crearAlmacenCodigos();
  const db = dbVivaTenant();
  if (!db) {
    if (codigos.obtener(cod) !== sku) return { ok: false };
    codigos.mapaVivo().delete(cod);
    borrarMetaCodigoMemoria(cod);
    return { ok: true };
  }
  const wCod = dondeTenant(productCodes.tenantId, and(eq(productCodes.sku, sku), eq(productCodes.codigo, cod)));
  const borrados = await db
    .delete(productCodes)
    .where(wCod ?? and(eq(productCodes.sku, sku), eq(productCodes.codigo, cod)))
    .returning({ codigo: productCodes.codigo });
  if (borrados.length === 0) return { ok: false };
  codigos.mapaVivo().delete(cod);
  borrarMetaCodigoMemoria(cod);
  return { ok: true };
}

export interface ParcheProducto {
  readonly nombre?: string | undefined;
  readonly precioCentavos?: number | undefined;
  readonly porPeso?: boolean | undefined;
  readonly sector?: string | undefined;
  readonly locationId?: string | null | undefined;
  readonly archivado?: boolean | undefined;
  readonly minStock?: number | null | undefined;
  readonly reorderQty?: number | null | undefined;
  readonly codigo?: string | undefined; // STOCK-E5: gestión de product_codes
  readonly actor?: string | undefined;
}

export type ActualizarProductoResultado =
  | { ok: true; ficha: FichaProducto }
  | { ok: false; codigo: "DESCONOCIDO" | "UBICACION_DESCONOCIDA" | "UMBRAL_INVALIDO" | "CODIGO_DUPLICADO" | "FLAG_IRREVERSIBLE"; error: string };

export async function actualizarProducto(sku: string, parche: ParcheProducto): Promise<ActualizarProductoResultado> {
  const productos = crearAlmacenProductos();
  const codigos = crearAlmacenCodigos();
  const sectores = crearAlmacenSectores();
  const precios = crearAlmacenPrecios();
  const db = dbVivaTenant();
  const enMemoria = productos.obtener(sku);
  if (parche.locationId !== undefined && parche.locationId !== null && !(await ubicacionExiste(parche.locationId))) {
    return { ok: false, codigo: "UBICACION_DESCONOCIDA", error: "ubicacion desconocida" };
  }
  const umbralMal = validarUmbrales(parche.minStock, parche.reorderQty);
  if (umbralMal) return { ok: false, codigo: "UMBRAL_INVALIDO", error: umbralMal };
  if (!db) {
    if (!enMemoria) return { ok: false, codigo: "DESCONOCIDO", error: "desconocido" };
    if (await flagPorPesoCambiaConVentas(enMemoria, parche, db, sku)) {
      return { ok: false, codigo: "FLAG_IRREVERSIBLE", error: "No se puede cambiar 'se vende por peso': los tickets históricos quedarían sin sentido." };
    }
    if (parche.codigo !== undefined) {
      const r = await reemplazarCodigo(sku, parche.codigo, persistenciaCodigosMemoria(codigos));
      if (!r.ok) return { ok: false, codigo: r.codigo, error: "codigo duplicado" };
    }
    const precioAntesMem = enMemoria.precioCentavos;
    const nextMem = aplicarParche(enMemoria, parche, productos, precios, sectores);
    if (parche.actor && parche.precioCentavos !== undefined && parche.precioCentavos !== precioAntesMem) {
      crearListaPricingAuditLog().agregar({
        actor: parche.actor,
        ajusteId: null,
        sku,
        antes: { texto: String(precioAntesMem) },
        despues: { texto: String(nextMem.precioCentavos) },
        motivo: "edicion directa de producto",
        createdAt: new Date().toISOString(),
      });
    }
    return { ok: true, ficha: nextMem };
  }
  try {
    const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
    const filas = await db
      .select({ sku: products.sku, nombre: products.nombre, precioCentavos: products.precioCentavos, sector: products.sector })
      .from(products)
      .where(wSku ?? eq(products.sku, sku))
      .limit(1);
    const fila = filas[0];
    const base =
      enMemoria ??
      (fila
        ? fichaDeFila(
            fila,
            normalizarSector(fila.sector),
            (await ubicacionesDb(db, [fila.sku])).get(fila.sku) ?? null,
            (await umbralesDb(db, [fila.sku])).get(fila.sku) ?? null,
            (await porPesoDb(db, [fila.sku])).get(fila.sku) ?? false,
            (await controlaVencimientoDb(db, [fila.sku])).get(fila.sku) ?? false,
            (await archivadosDb(db, [fila.sku])).get(fila.sku) ?? false,
          )
        : null);
    if (!base) return { ok: false, codigo: "DESCONOCIDO", error: "desconocido" };
    if (await flagPorPesoCambiaConVentas(base, parche, db, sku)) {
      return { ok: false, codigo: "FLAG_IRREVERSIBLE", error: "No se puede cambiar 'se vende por peso': los tickets históricos quedarían sin sentido." };
    }
    if (parche.codigo !== undefined) {
      const r = await reemplazarCodigo(sku, parche.codigo, persistenciaCodigosDb(db, codigos));
      if (!r.ok) return { ok: false, codigo: r.codigo, error: "codigo duplicado" };
    }
    const precioAntes = base.precioCentavos;
    const next = aplicarParche(base, parche, productos, precios, sectores);
    await db
      .update(products)
      .set({
        nombre: next.nombre,
        precioCentavos: BigInt(next.precioCentavos),
        ...(parche.sector !== undefined ? { sector: next.sector } : {}),
      })
      .where(wSku ?? eq(products.sku, sku));
    if (parche.actor && parche.precioCentavos !== undefined && parche.precioCentavos !== precioAntes) {
      const actor = parche.actor;
      await db.insert(pricingAuditLog).values(
        filaConTenant({
          actor,
          ajusteId: null,
          sku,
          motivo: "edicion directa de producto",
          antes: { texto: String(precioAntes) },
          despues: { texto: String(next.precioCentavos) },
        }),
      );
      crearListaPricingAuditLog().agregar({
        actor,
        ajusteId: null,
        sku,
        antes: { texto: String(precioAntes) },
        despues: { texto: String(next.precioCentavos) },
        motivo: "edicion directa de producto",
        createdAt: new Date().toISOString(),
      });
    }
    if (parche.locationId !== undefined) await fijarLocationDb(db, sku, parche.locationId);
    // Por qué separado: fijarUmbralesDb tolera bases sin la 0027 igual
    // que fijarLocationDb tolera las sin la 0021.
    if (parche.minStock !== undefined || parche.reorderQty !== undefined) {
      await fijarUmbralesDb(db, sku, { minStock: next.minStock, reorderQty: next.reorderQty });
    }
    if (parche.porPeso !== undefined) await fijarPorPesoDb(db, sku, next.porPeso ?? false);
    if (parche.archivado !== undefined) await fijarArchivadoDb(db, sku, next.archivado);
    return { ok: true, ficha: next };
  } catch (e) {
    if (e instanceof FalloBorradoCodigo) throw e;
    productos.anteFalloPersistencia(e);
    if (!enMemoria) return { ok: false, codigo: "DESCONOCIDO", error: "desconocido" };
    return { ok: true, ficha: aplicarParche(enMemoria, parche, productos, precios, sectores) };
  }
}

function aplicarParche(
  p: FichaProducto,
  parche: ParcheProducto,
  productos: AlmacenVivo<FichaProducto>,
  precios: AlmacenVivo<number>,
  sectores: AlmacenVivo<string>,
): FichaProducto {
  const next: FichaProducto = {
    ...p,
    ...(parche.nombre ? { nombre: parche.nombre } : {}),
    ...(parche.precioCentavos !== undefined ? { precioCentavos: parche.precioCentavos } : {}),
    ...(parche.porPeso !== undefined ? { porPeso: parche.porPeso } : {}),
    ...(parche.sector !== undefined ? { sector: normalizarSector(parche.sector) } : {}),
    ...(parche.locationId !== undefined ? { locationId: parche.locationId } : {}),
    ...(parche.archivado !== undefined ? { archivado: parche.archivado } : {}),
    ...(parche.minStock !== undefined ? { minStock: parche.minStock } : {}),
    ...(parche.reorderQty !== undefined ? { reorderQty: parche.reorderQty } : {}),
  };
  productos.guardar(p.sku, next);
  if (parche.precioCentavos !== undefined) precios.guardar(p.sku, parche.precioCentavos);
  if (parche.sector !== undefined) sectores.guardar(p.sku, next.sector);
  return next;
}

async function leerUbicaciones(db: TenantDb | null, ubicaciones: AlmacenVivo<Ubicacion>): Promise<Ubicacion[]> {
  const memoria = [...ubicaciones.comoMapaSoloLectura().values()];
  if (!db) return memoria;
  try {
    const wLoc = dondeTenant(locations.tenantId);
    const filas = wLoc ? await db.select().from(locations).where(wLoc) : await db.select().from(locations);
    const union = new Map<string, Ubicacion>();
    for (const u of memoria) union.set(u.id, u);
    for (const f of filas) {
      if (!union.has(f.id)) union.set(f.id, { id: f.id, nombre: f.nombre, archivada: f.archivada ?? false });
    }
    return [...union.values()];
  } catch (e) {
    ubicaciones.anteFalloPersistencia(e);
    return memoria;
  }
}

export async function listarUbicaciones(): Promise<Ubicacion[]> {
  return leerUbicaciones(dbVivaTenant(), crearAlmacenUbicaciones());
}

export interface SembrarUbicacionesResultado {
  readonly creadas: Ubicacion[];
  readonly existentes: Ubicacion[];
}

export async function sembrarUbicacionesRubro(
  tenantId: string,
  rubro: string,
): Promise<SembrarUbicacionesResultado> {
  return conTenant(tenantId, async () => {
    const ubicaciones = crearAlmacenUbicaciones();
    let db: TenantDb | null = null;
    let existentes: Ubicacion[];
    try {
      db = dbVivaTenant(tenantId);
      existentes = await leerUbicaciones(db, ubicaciones);
    } catch (e) {
      if (!(e instanceof BaseNoDisponible)) throw e;
      db = null;
      existentes = [...ubicaciones.comoMapaSoloLectura().values()];
    }
    const nombres = nombresUbicacionesRubro(rubro, existentes);
    if (nombres.length === 0) return { creadas: [], existentes };
    const nuevas: Ubicacion[] = nombres.map((nombre) => ({ id: randomUUID(), nombre, archivada: false }));
    if (db) {
      try {
        // Un solo INSERT: o quedan todas las ubicaciones del rubro o ninguna.
        await db.insert(locations).values(nuevas.map((u) => filaConTenant(u)));
      } catch (e) {
        // Otra alta sembró primero (índice único por nombre): no es error.
        if (esChoqueUnicoUbicacion(e)) return { creadas: [], existentes: await leerUbicaciones(db, ubicaciones) };
        ubicaciones.anteFalloPersistencia(e);
      }
    }
    for (const u of nuevas) espejarUbicacion(u, ubicaciones);
    return { creadas: nuevas, existentes };
  });
}

export type AltaUbicacionResultado =
  | { ok: true; ubicacion: Ubicacion }
  | { ok: false; codigo: "DUPLICADA"; error: string };

export async function altaUbicacion(nombre: string): Promise<AltaUbicacionResultado> {
  const ubicaciones = crearAlmacenUbicaciones();
  const limpio = nombre.trim();
  const db = dbVivaTenant();
  if (db) {
    try {
      const wLoc = dondeTenant(locations.tenantId);
      const previas = wLoc
        ? await db.select({ nombre: locations.nombre }).from(locations).where(wLoc)
        : await db.select({ nombre: locations.nombre }).from(locations);
      if (previas.some((p) => p.nombre.toLowerCase() === limpio.toLowerCase())) {
        return { ok: false, codigo: "DUPLICADA", error: "ubicacion duplicada" };
      }
      const u: Ubicacion = { id: randomUUID(), nombre: limpio, archivada: false };
      try {
        await db.insert(locations).values(filaConTenant(u));
      } catch (ins) {
        if (esChoqueUnicoUbicacion(ins)) return { ok: false, codigo: "DUPLICADA", error: "ubicacion duplicada" };
        throw ins;
      }
      espejarUbicacion(u, ubicaciones);
      return { ok: true, ubicacion: u };
    } catch (e) {
      ubicaciones.anteFalloPersistencia(e);
    }
  }
  for (const u of ubicaciones.comoMapaSoloLectura().values()) {
    if (u.nombre.toLowerCase() === limpio.toLowerCase() && !u.archivada) {
      return { ok: false, codigo: "DUPLICADA", error: "ubicacion duplicada" };
    }
  }
  const creada: Ubicacion = { id: randomUUID(), nombre: limpio, archivada: false };
  espejarUbicacion(creada, ubicaciones);
  return { ok: true, ubicacion: creada };
}

export type RenombrarUbicacionResultado =
  | { ok: true; ubicacion: Ubicacion }
  | { ok: false; codigo: "DUPLICADA"; error: string }
  | { ok: false; codigo: "DESCONOCIDA"; error: string };

export async function renombrarUbicacion(id: string, nombre: string): Promise<RenombrarUbicacionResultado> {
  const ubicaciones = crearAlmacenUbicaciones();
  const limpio = nombre.trim();
  const db = dbVivaTenant();
  if (db) {
    try {
      const wLoc = dondeTenant(locations.tenantId);
      const previas = wLoc
        ? await db
            .select({ id: locations.id, nombre: locations.nombre, archivada: locations.archivada })
            .from(locations)
            .where(wLoc)
        : await db
            .select({ id: locations.id, nombre: locations.nombre, archivada: locations.archivada })
            .from(locations);
      const actual = previas.find((p) => p.id === id);
      if (!actual) return { ok: false, codigo: "DESCONOCIDA", error: "ubicacion desconocida" };
      if (previas.some((p) => p.id !== id && p.nombre.toLowerCase() === limpio.toLowerCase())) {
        return { ok: false, codigo: "DUPLICADA", error: "ubicacion duplicada" };
      }
      const u: Ubicacion = { id, nombre: limpio, archivada: actual.archivada ?? false };
      try {
        const wId = dondeTenant(locations.tenantId, eq(locations.id, id));
        await db.update(locations).set({ nombre: limpio }).where(wId ?? eq(locations.id, id));
      } catch (upd) {
        if (esChoqueUnicoUbicacion(upd)) return { ok: false, codigo: "DUPLICADA", error: "ubicacion duplicada" };
        throw upd;
      }
      espejarUbicacion(u, ubicaciones);
      return { ok: true, ubicacion: u };
    } catch (e) {
      ubicaciones.anteFalloPersistencia(e);
    }
  }
  const actual = ubicaciones.obtener(id);
  if (!actual) return { ok: false, codigo: "DESCONOCIDA", error: "ubicacion desconocida" };
  for (const u of ubicaciones.comoMapaSoloLectura().values()) {
    if (u.id !== id && u.nombre.toLowerCase() === limpio.toLowerCase() && !u.archivada) {
      return { ok: false, codigo: "DUPLICADA", error: "ubicacion duplicada" };
    }
  }
  const next: Ubicacion = { ...actual, nombre: limpio };
  espejarUbicacion(next, ubicaciones);
  return { ok: true, ubicacion: next };
}

export interface AsignacionMasivaInput {
  readonly locationId: string;
  readonly skus: ReadonlyArray<string>;
  readonly actor?: string;
}

export type AsignarUbicacionResultado =
  | { ok: true; asignados: number; no_encontrados: string[] }
  | { ok: false; codigo: "UBICACION_DESCONOCIDA"; error: string };

// CAT-S5 masiva auditada sin mover stock: fija location_id en los
// productos dados, audita un ubicacion_asignada por cambio real
// (antes/después) en la lista de auditoría existente y no toca
// stock_movements ni existencias. Idempotente: reasignar la misma
// ubicación no escribe auditoría. Skus desconocidos se reportan y el
// resto se aplica.
export async function asignarUbicacionMasiva(input: AsignacionMasivaInput): Promise<AsignarUbicacionResultado> {
  const productos = crearAlmacenProductos();
  const auditoria = crearListaAuditoria();
  if (!(await ubicacionExiste(input.locationId))) {
    return { ok: false, codigo: "UBICACION_DESCONOCIDA", error: "ubicacion desconocida" };
  }
  const db = dbVivaTenant();
  const actor = input.actor?.trim() || "sistema";
  const no_encontrados: string[] = [];
  let asignados = 0;
  const vistos = new Set<string>();
  try {
    for (const crudo of input.skus) {
      const sku = crudo.trim().toUpperCase();
      if (!sku || vistos.has(sku)) continue;
      vistos.add(sku);
      const enMemoria = productos.obtener(sku);
      let base: FichaProducto | null = enMemoria ?? null;
      if (!base && db) {
        const wSku = dondeTenant(products.tenantId, eq(products.sku, sku));
        const filas = await db
          .select({ sku: products.sku, nombre: products.nombre, precioCentavos: products.precioCentavos, sector: products.sector })
          .from(products)
          .where(wSku ?? eq(products.sku, sku))
          .limit(1);
        const fila = filas[0];
        if (!fila) {
          no_encontrados.push(sku);
          continue;
        }
        base = fichaDeFila(fila, normalizarSector(fila.sector), (await ubicacionesDb(db, [fila.sku])).get(fila.sku) ?? null, (await umbralesDb(db, [fila.sku])).get(fila.sku) ?? null, (await porPesoDb(db, [fila.sku])).get(fila.sku) ?? false, (await controlaVencimientoDb(db, [fila.sku])).get(fila.sku) ?? false, (await archivadosDb(db, [fila.sku])).get(fila.sku) ?? false);
      }
      if (!base) {
        no_encontrados.push(sku);
        continue;
      }
      if (base.locationId === input.locationId) {
        asignados += 1;
        continue;
      }
      const antes = base.locationId;
      productos.guardar(sku, { ...base, locationId: input.locationId });
      if (db) {
        await fijarLocationDb(db, sku, input.locationId);
        await db.insert(locationAuditLog).values(
          filaConTenant({ sku, antes, despues: input.locationId, actor }),
        );
      }
      auditoria.agregar({ accion: "ubicacion_asignada", sku, antes, despues: input.locationId, actor });
      asignados += 1;
    }
    return { ok: true, asignados, no_encontrados };
  } catch (e) {
    productos.anteFalloPersistencia(e);
    throw e;
  }
}
