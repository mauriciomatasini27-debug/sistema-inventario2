import { and, desc, eq, inArray } from "drizzle-orm";
import { products } from "../../db/schema.js";
import {
  costHistory,
  priceAdjustments,
  priceSettings,
  pricingAuditLog,
  productMarkups,
} from "../../db/schema-precios.js";
import { dbVivaTenant, type TenantDb } from "../server-db.js";
import { dondeTenant, filaConTenant, tenantIdAlSellar } from "../tenant-scope.js";
import {
  crearAlmacenAjustes,
  crearAlmacenPrecios,
  crearAlmacenPriceSettings,
  crearAlmacenProductMarkups,
  crearAlmacenProductos,
  crearListaCostHistory,
  crearListaPricingAuditLog,
  type Almacen,
} from "./_almacen.js";
import {
  actualizarSettings,
  crearAjuste,
  previsualizarRecalculoMarkup,
  SETTINGS_DEFECTO,
  type Ajuste,
  type AuditoriaPrecios,
  type DireccionAjuste,
  type ItemCatalogo,
  type ItemRecalculoMarkup,
  type LineaPrevia,
  type LineaRecalculoMarkup,
  type Rol,
  type Settings,
} from "../../modules/pricing/precios.js";

export interface AjusteNuevo {
  readonly idempotencyKey: string;
  readonly direccion: DireccionAjuste;
  readonly porcentaje: number;
  readonly vigenciaTipo: "ahora" | "programada";
  readonly aplicaEn: string | null;
  readonly confirmado: boolean;
  readonly online: boolean;
  readonly creadoPor: string;
  readonly ahoraIso: string;
  readonly pasoCentavos?: bigint | undefined;
  readonly items: ReadonlyArray<ItemCatalogo>;
}

export type RegistrarAjusteResultado =
  | { ok: true; ajusteId: string; fuente: "db" | "memoria" }
  | { ok: false; codigo: "CLAVE_REPETIDA"; error: string }
  | { ok: false; codigo: "NO_VALIDO"; status: 403 | 422; error: string };

function esConflictoUnico(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: unknown }).code === "23505";
}

function normalizarSku(sku: string): string {
  return sku.trim().toUpperCase();
}

function espejarPreciosAjuste(previa: LineaPrevia[]): void {
  const preciosMem = crearAlmacenPrecios();
  const productosMem = crearAlmacenProductos();
  for (const linea of previa) {
    const skuNorm = normalizarSku(linea.sku);
    const nuevo = Number(linea.nuevoCentavos);
    preciosMem.guardar(skuNorm, nuevo);
    if (linea.sku !== skuNorm && preciosMem.contiene(linea.sku)) {
      preciosMem.guardar(linea.sku, nuevo);
    }
    const ficha = productosMem.obtener(skuNorm) ?? (linea.sku !== skuNorm ? productosMem.obtener(linea.sku) : undefined);
    if (ficha) productosMem.guardar(ficha.sku, { ...ficha, precioCentavos: nuevo });
  }
}

export async function registrarAjuste(input: AjusteNuevo): Promise<RegistrarAjusteResultado> {
  const almacen = crearAlmacenAjustes();
  const r = crearAjuste({
    idempotencyKey: input.idempotencyKey,
    direccion: input.direccion,
    porcentaje: input.porcentaje,
    vigenciaTipo: input.vigenciaTipo,
    aplicaEn: input.aplicaEn,
    confirmado: input.confirmado,
    online: input.online,
    rol: "dueno",
    creadoPor: input.creadoPor,
    ahoraIso: input.ahoraIso,
    ...(input.pasoCentavos !== undefined ? { pasoCentavos: input.pasoCentavos } : {}),
    items: input.items,
    vistos: almacen.comoMapaSoloLectura(),
  });
  if (r.status !== 201) {
    if (r.status === 409) return { ok: false, codigo: "CLAVE_REPETIDA", error: r.error };
    return { ok: false, codigo: "NO_VALIDO", status: r.status, error: r.error };
  }
  const db = dbVivaTenant();
  if (!db) {
    almacen.guardar(input.idempotencyKey, r.ajuste);
    if (r.ajuste.vigenciaTipo === "ahora") {
      espejarPreciosAjuste(r.previa);
      crearListaPricingAuditLog().agregar({
        actor: r.ajuste.creadoPor,
        ajusteId: r.ajuste.id,
        sku: null,
        antes: { texto: r.auditoria.antes },
        despues: { texto: r.auditoria.despues },
        motivo: r.auditoria.motivo,
        createdAt: input.ahoraIso,
      });
    }
    return { ok: true, ajusteId: r.ajuste.id, fuente: "memoria" };
  }
  try {
    return await registrarAjusteEnDb(db, almacen, input.idempotencyKey, r.ajuste, r.previa, r.auditoria, input.confirmado);
  } catch (e) {
    if (esConflictoUnico(e)) {
      try {
        const wPrev = dondeTenant(
          priceAdjustments.tenantId,
          eq(priceAdjustments.idempotencyKey, input.idempotencyKey),
        );
        const previo = await db
          .select()
          .from(priceAdjustments)
          .where(wPrev ?? eq(priceAdjustments.idempotencyKey, input.idempotencyKey))
          .limit(1);
        if (previo[0]) return { ok: false, codigo: "CLAVE_REPETIDA", error: "idempotency-key repetida" };
      } catch (e2) {
        almacen.anteFalloPersistencia(e2);
      }
      almacen.anteFalloPersistencia(e);
    } else {
      almacen.anteFalloPersistencia(e);
    }
    almacen.guardar(input.idempotencyKey, r.ajuste);
    return { ok: true, ajusteId: r.ajuste.id, fuente: "memoria" };
  }
}

async function registrarAjusteEnDb(
  db: TenantDb,
  almacen: Almacen<Ajuste>,
  key: string,
  ajuste: Ajuste,
  previa: LineaPrevia[],
  auditoria: AuditoriaPrecios,
  confirmado: boolean,
): Promise<RegistrarAjusteResultado> {
  const wPrev = dondeTenant(priceAdjustments.tenantId, eq(priceAdjustments.idempotencyKey, key));
  const previo = await db
    .select()
    .from(priceAdjustments)
    .where(wPrev ?? eq(priceAdjustments.idempotencyKey, key))
    .limit(1);
  if (previo[0]) return { ok: false, codigo: "CLAVE_REPETIDA", error: "idempotency-key repetida" };
  const ahora = new Date();
  const esAhora = ajuste.vigenciaTipo === "ahora";
  const ins = await db.transaction(async (tx) => {
    const filas = await tx
      .insert(priceAdjustments)
      .values(
        filaConTenant({
          idempotencyKey: key,
          direccion: ajuste.direccion,
          porcentajeBp: Math.round(ajuste.porcentaje * 100),
          pasoCentavos: ajuste.pasoCentavos,
          vigenciaTipo: ajuste.vigenciaTipo,
          aplicaEn: ajuste.aplicaEn ? new Date(ajuste.aplicaEn) : null,
          estado: esAhora ? "aplicado" : ajuste.estado,
          confirmado,
          creadoPor: ajuste.creadoPor,
          createdAt: ahora,
          aplicadoEn: esAhora ? ahora : null,
        }),
      )
      .returning({ id: priceAdjustments.id });
    const fila = filas[0];
    if (!fila) throw new Error("ajuste sin fila");
    if (esAhora) {
      for (const linea of previa) {
        const skuNorm = normalizarSku(linea.sku);
        const wProd = dondeTenant(products.tenantId, eq(products.sku, skuNorm));
        await tx
          .update(products)
          .set({ precioCentavos: linea.nuevoCentavos })
          .where(wProd ?? eq(products.sku, skuNorm));
      }
    }
    await tx.insert(pricingAuditLog).values(
      filaConTenant({
        actor: ajuste.creadoPor,
        ajusteId: fila.id,
        motivo: auditoria.motivo,
        antes: { texto: auditoria.antes },
        despues: { texto: auditoria.despues },
      }),
    );
    return fila.id;
  });
  almacen.guardar(key, ajuste);
  if (esAhora) {
    espejarPreciosAjuste(previa);
  }
  return { ok: true, ajusteId: ins, fuente: "db" };
}


export interface LeerSettingsResultado {
  readonly settings: Settings;
  readonly existeFila: boolean;
  readonly fuente: "db" | "memoria";
}

function claveSettingsMemoria(): string {
  return tenantIdAlSellar() ?? "default";
}

function leerSettingsMemoria(almacen: ReturnType<typeof crearAlmacenPriceSettings>, clave: string): LeerSettingsResultado {
  const mem = almacen.obtener(clave);
  if (!mem) return { settings: SETTINGS_DEFECTO, existeFila: false, fuente: "memoria" };
  return {
    settings: Object.freeze({
      markupDefectoBp: mem.markupDefectoBp,
      pasoCentavos: mem.pasoCentavos,
      direccion: mem.direccion,
      topeSubaBp: mem.topeSubaBp,
      topeBajaBp: mem.topeBajaBp,
      impuestosBp: mem.impuestosBp ?? 0,
      comisionesBp: mem.comisionesBp ?? 0,
    }),
    existeFila: true,
    fuente: "memoria",
  };
}

export async function leerPriceSettings(): Promise<LeerSettingsResultado> {
  const almacen = crearAlmacenPriceSettings();
  const clave = claveSettingsMemoria();
  const db = dbVivaTenant();
  if (!db) return leerSettingsMemoria(almacen, clave);
  try {
    const wTenant = dondeTenant(priceSettings.tenantId);
    const filas = await (wTenant
      ? db.select().from(priceSettings).where(wTenant).limit(1)
      : db.select().from(priceSettings).limit(1));
    const fila = filas[0];
    if (!fila) return { settings: SETTINGS_DEFECTO, existeFila: false, fuente: "db" };
    return {
      settings: Object.freeze({
        markupDefectoBp: fila.markupDefectoBp,
        pasoCentavos: fila.pasoCentavos,
        direccion: fila.direccion === "arriba" ? ("arriba" as const) : ("arriba" as const),
        topeSubaBp: fila.topeSubaBp,
        topeBajaBp: fila.topeBajaBp,
        impuestosBp: fila.impuestosBp,
        comisionesBp: fila.comisionesBp,
      }),
      existeFila: true,
      fuente: "db",
    };
  } catch (e) {
    almacen.anteFalloPersistencia(e);
    return leerSettingsMemoria(almacen, clave);
  }
}

export interface GuardarSettingsInput {
  readonly rol: Rol;
  readonly online: boolean;
  readonly parche: Partial<Settings>;
  readonly quien: string;
  readonly ahoraIso: string;
  readonly motivo?: string | undefined;
}

export type GuardarSettingsResultado =
  | { ok: true; settings: Settings; fuente: "db" | "memoria" }
  | { ok: false; status: 403 | 422; error: string };

export async function guardarPriceSettings(input: GuardarSettingsInput): Promise<GuardarSettingsResultado> {
  const actual = await leerPriceSettings();
  const r = actualizarSettings({
    rol: input.rol,
    online: input.online,
    parche: input.parche,
    actual: actual.settings,
    quien: input.quien,
    ahoraIso: input.ahoraIso,
    ...(input.motivo !== undefined ? { motivo: input.motivo } : {}),
  });
  if (r.status !== 200) return { ok: false, status: r.status, error: r.error };
  const almacen = crearAlmacenPriceSettings();
  const clave = claveSettingsMemoria();
  const memVal = {
    markupDefectoBp: r.settings.markupDefectoBp,
    pasoCentavos: r.settings.pasoCentavos,
    direccion: r.settings.direccion,
    topeSubaBp: r.settings.topeSubaBp,
    topeBajaBp: r.settings.topeBajaBp,
    impuestosBp: r.settings.impuestosBp,
    comisionesBp: r.settings.comisionesBp,
    actualizadoPor: input.quien,
    updatedAt: input.ahoraIso,
  };
  const db = dbVivaTenant();
  if (!db) {
    almacen.guardar(clave, memVal);
    crearListaPricingAuditLog().agregar({
      actor: input.quien,
      ajusteId: null,
      sku: null,
      antes: { texto: r.auditoria.antes },
      despues: { texto: r.auditoria.despues },
      motivo: r.auditoria.motivo,
      createdAt: input.ahoraIso,
    });
    return { ok: true, settings: r.settings, fuente: "memoria" };
  }
  try {
    const ahora = new Date(input.ahoraIso);
    await db.transaction(async (tx) => {
      await tx
        .insert(priceSettings)
        .values(
          filaConTenant({
            markupDefectoBp: r.settings.markupDefectoBp,
            pasoCentavos: r.settings.pasoCentavos,
            direccion: r.settings.direccion,
            topeSubaBp: r.settings.topeSubaBp,
            topeBajaBp: r.settings.topeBajaBp,
            impuestosBp: r.settings.impuestosBp,
            comisionesBp: r.settings.comisionesBp,
            actualizadoPor: input.quien,
            updatedAt: ahora,
          }),
        )
        .onConflictDoUpdate({
          target: priceSettings.tenantId,
          set: {
            markupDefectoBp: r.settings.markupDefectoBp,
            pasoCentavos: r.settings.pasoCentavos,
            direccion: r.settings.direccion,
            topeSubaBp: r.settings.topeSubaBp,
            topeBajaBp: r.settings.topeBajaBp,
            impuestosBp: r.settings.impuestosBp,
            comisionesBp: r.settings.comisionesBp,
            actualizadoPor: input.quien,
            updatedAt: ahora,
          },
        });
      await tx.insert(pricingAuditLog).values(
        filaConTenant({
          actor: input.quien,
          ajusteId: null,
          motivo: r.auditoria.motivo,
          antes: { texto: r.auditoria.antes },
          despues: { texto: r.auditoria.despues },
        }),
      );
    });
    almacen.guardar(clave, memVal);
    return { ok: true, settings: r.settings, fuente: "db" };
  } catch (e) {
    almacen.anteFalloPersistencia(e);
    almacen.guardar(clave, memVal);
    return { ok: true, settings: r.settings, fuente: "memoria" };
  }
}

export interface CostoHistorialItem {
  readonly id: string;
  readonly sku: string;
  readonly costoCentavos: bigint;
  readonly precioVigenteCentavos: bigint;
  readonly motivo: string;
  readonly creadoPor: string;
  readonly createdAt: string;
}

function nuevoIdCostoMemoria(): string {
  return `ch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function registrarCostoProducto(input: {
  readonly sku: string;
  readonly costoCentavos: bigint;
  readonly precioVigenteCentavos: bigint;
  readonly motivo: string;
  readonly creadoPor: string;
  readonly ahoraIso?: string | undefined;
}): Promise<{ id: string; fuente: "db" | "memoria" }> {
  const sku = normalizarSku(input.sku);
  const ahoraIso = input.ahoraIso ?? new Date().toISOString();
  const lista = crearListaCostHistory();
  const memId = nuevoIdCostoMemoria();
  const agregarMemoria = (id: string) =>
    lista.agregar({
      id,
      sku,
      costoCentavos: input.costoCentavos,
      precioVigenteCentavos: input.precioVigenteCentavos,
      motivo: input.motivo,
      creadoPor: input.creadoPor,
      createdAt: ahoraIso,
    });
  const db = dbVivaTenant();
  if (!db) {
    agregarMemoria(memId);
    return { id: memId, fuente: "memoria" };
  }
  try {
    const filas = await db
      .insert(costHistory)
      .values(
        filaConTenant({
          sku,
          costoCentavos: input.costoCentavos,
          precioVigenteCentavos: input.precioVigenteCentavos,
          motivo: input.motivo,
          creadoPor: input.creadoPor,
        }),
      )
      .returning({ id: costHistory.id });
    const id = filas[0]?.id ?? memId;
    agregarMemoria(id);
    return { id, fuente: "db" };
  } catch (e) {
    lista.anteFalloPersistencia(e);
    agregarMemoria(memId);
    return { id: memId, fuente: "memoria" };
  }
}

export async function listarHistorialCostos(skuRaw: string): Promise<CostoHistorialItem[]> {
  const sku = skuRaw.trim().toUpperCase();
  const lista = crearListaCostHistory();
  const db = dbVivaTenant();
  if (!db) {
    return lista
      .listar()
      .filter((f) => f.sku === sku)
      .slice()
      .reverse();
  }
  try {
    const w = dondeTenant(costHistory.tenantId, eq(costHistory.sku, sku));
    const filas = await db
      .select()
      .from(costHistory)
      .where(w ?? eq(costHistory.sku, sku))
      .orderBy(desc(costHistory.createdAt));
    return filas.map((f) => ({
      id: f.id,
      sku: f.sku,
      costoCentavos: f.costoCentavos,
      precioVigenteCentavos: f.precioVigenteCentavos,
      motivo: f.motivo,
      creadoPor: f.creadoPor,
      createdAt: f.createdAt.toISOString(),
    }));
  } catch (e) {
    lista.anteFalloPersistencia(e);
    return lista
      .listar()
      .filter((f) => f.sku === sku)
      .slice()
      .reverse();
  }
}

export async function leerCostoReferencia(skuRaw: string): Promise<bigint> {
  const sku = skuRaw.trim().toUpperCase();
  const lista = crearListaCostHistory();
  const db = dbVivaTenant();
  if (!db) {
    const items = lista.listar().filter((f) => f.sku === sku);
    const ultimo = items[items.length - 1];
    return ultimo ? ultimo.costoCentavos : 0n;
  }
  try {
    const w = dondeTenant(costHistory.tenantId, eq(costHistory.sku, sku));
    const filas = await db
      .select({ costoCentavos: costHistory.costoCentavos })
      .from(costHistory)
      .where(w ?? eq(costHistory.sku, sku))
      .orderBy(desc(costHistory.createdAt))
      .limit(1);
    return filas[0]?.costoCentavos ?? 0n;
  } catch (e) {
    lista.anteFalloPersistencia(e);
    const items = lista.listar().filter((f) => f.sku === sku);
    const ultimo = items[items.length - 1];
    return ultimo ? ultimo.costoCentavos : 0n;
  }
}

export async function leerCostosReferenciaPorSkus(skus: ReadonlyArray<string>): Promise<Map<string, bigint>> {
  const normalizados = Array.from(new Set(skus.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  const res = new Map<string, bigint>();
  if (normalizados.length === 0) return res;
  const lista = crearListaCostHistory();
  const db = dbVivaTenant();
  if (!db) {
    const candidatos = lista
      .listar()
      .filter((f) => normalizados.includes(f.sku))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const f of candidatos) res.set(f.sku, f.costoCentavos);
    return res;
  }
  try {
    const w = dondeTenant(costHistory.tenantId, inArray(costHistory.sku, normalizados));
    const filas = await db
      .selectDistinctOn([costHistory.sku], { sku: costHistory.sku, costoCentavos: costHistory.costoCentavos })
      .from(costHistory)
      .where(w ?? inArray(costHistory.sku, normalizados))
      .orderBy(costHistory.sku, desc(costHistory.createdAt));
    for (const f of filas) res.set(f.sku, f.costoCentavos);
    return res;
  } catch (e) {
    lista.anteFalloPersistencia(e);
    for (const f of lista.listar()) {
      if (normalizados.includes(f.sku)) res.set(f.sku, f.costoCentavos);
    }
    return res;
  }
}

// PRECIOS-01-T2 [rol]: previa y aplicación explícitas del recálculo. Solo
// markup_fijo se mueve; los manuales vuelven como omitidos para que la
// pantalla los muestre con su motivo y nadie los cambie en silencio.
export interface ItemRecalculoMarkupConNombre extends ItemRecalculoMarkup {
  readonly nombre: string;
}

export interface LineaRecalculoMarkupConNombre extends LineaRecalculoMarkup {
  readonly nombre: string;
}

export interface PreviaRecalculoMarkup {
  readonly settings: Settings;
  readonly lineas: ReadonlyArray<LineaRecalculoMarkupConNombre>;
  readonly incluidos: number;
  readonly omitidos: number;
  readonly fuente: "db" | "memoria";
}

function itemsRecalculoMemoria(): ItemRecalculoMarkupConNombre[] {
  const productos = crearAlmacenProductos();
  const markups = crearAlmacenProductMarkups();
  return [...productos.comoMapaSoloLectura().values()]
    .sort((a, b) => a.sku.localeCompare(b.sku))
    .map((p) => ({
      sku: p.sku,
      nombre: p.nombre,
      modo: markups.obtener(p.sku)?.modo ?? "manual",
      costoCentavos: 0n,
      precioActualCentavos: BigInt(p.precioCentavos),
    }));
}

async function cargarItemsRecalculoMemoria(): Promise<{
  items: ItemRecalculoMarkupConNombre[];
  fuente: "memoria";
}> {
  const items = itemsRecalculoMemoria();
  const costos = await leerCostosReferenciaPorSkus(items.map((i) => i.sku));
  return {
    items: items.map((i) => ({ ...i, costoCentavos: costos.get(i.sku) ?? 0n })),
    fuente: "memoria",
  };
}

async function cargarItemsRecalculo(): Promise<{
  items: ItemRecalculoMarkupConNombre[];
  fuente: "db" | "memoria";
}> {
  const productos = crearAlmacenProductos();
  const db = dbVivaTenant();
  if (!db) return cargarItemsRecalculoMemoria();
  try {
    const wProd = dondeTenant(products.tenantId);
    const filas = wProd
      ? await db
          .select({ sku: products.sku, nombre: products.nombre, precioCentavos: products.precioCentavos })
          .from(products)
          .where(wProd)
      : await db
          .select({ sku: products.sku, nombre: products.nombre, precioCentavos: products.precioCentavos })
          .from(products);
    const wMarkup = dondeTenant(productMarkups.tenantId);
    const markups = wMarkup
      ? await db
          .select({ sku: productMarkups.sku, modo: productMarkups.modo })
          .from(productMarkups)
          .where(wMarkup)
      : await db.select({ sku: productMarkups.sku, modo: productMarkups.modo }).from(productMarkups);
    const modoPorSku = new Map(
      markups.map((m) => [m.sku, m.modo === "markup_fijo" ? ("markup_fijo" as const) : ("manual" as const)]),
    );
    const costos = await leerCostosReferenciaPorSkus(filas.map((f) => f.sku));
    return {
      items: filas
        .map((f) => ({
          sku: f.sku,
          nombre: f.nombre,
          modo: modoPorSku.get(f.sku) ?? ("manual" as const),
          costoCentavos: costos.get(f.sku) ?? 0n,
          precioActualCentavos: f.precioCentavos,
        }))
        .sort((a, b) => a.sku.localeCompare(b.sku)),
      fuente: "db",
    };
  } catch (e) {
    productos.anteFalloPersistencia(e);
    return cargarItemsRecalculoMemoria();
  }
}

export async function cargarPreviaRecalculoMarkup(): Promise<PreviaRecalculoMarkup> {
  const actual = await leerPriceSettings();
  const { items, fuente } = await cargarItemsRecalculo();
  const base = previsualizarRecalculoMarkup(
    items,
    actual.settings.markupDefectoBp,
    actual.settings.pasoCentavos,
  );
  const lineas = base.map((linea, i) =>
    Object.freeze({ ...linea, nombre: items[i]?.nombre ?? linea.sku }),
  );
  return {
    settings: actual.settings,
    lineas: Object.freeze(lineas),
    incluidos: lineas.filter((l) => l.incluido).length,
    omitidos: lineas.filter((l) => !l.incluido).length,
    fuente,
  };
}

function espejarPreciosRecalculo(lineas: ReadonlyArray<LineaRecalculoMarkup>): void {
  const precios = crearAlmacenPrecios();
  const productos = crearAlmacenProductos();
  for (const linea of lineas) {
    if (linea.nuevoCentavos === null) continue;
    const nuevo = Number(linea.nuevoCentavos);
    precios.guardar(linea.sku, nuevo);
    const ficha = productos.obtener(linea.sku);
    if (ficha) productos.guardar(linea.sku, { ...ficha, precioCentavos: nuevo });
  }
}

function auditarRecalculoMemoria(
  lineas: ReadonlyArray<LineaRecalculoMarkupConNombre>,
  ajusteId: string,
  actor: string,
  motivo: string,
  ahoraIso: string,
): void {
  const lista = crearListaPricingAuditLog();
  for (const linea of lineas) {
    if (linea.nuevoCentavos === null) continue;
    lista.agregar({
      actor,
      ajusteId,
      sku: linea.sku,
      antes: { texto: String(linea.precioActualCentavos) },
      despues: { texto: String(linea.nuevoCentavos) },
      motivo,
      createdAt: ahoraIso,
    });
  }
}

export interface RecalcularMarkupInput {
  readonly idempotencyKey: string;
  readonly confirmado: boolean;
  readonly online: boolean;
  readonly rol: Rol;
  readonly creadoPor: string;
  readonly ahoraIso: string;
  readonly motivo?: string | undefined;
}

export type RecalcularMarkupResultado =
  | {
      ok: true;
      ajusteId: string;
      recalculados: number;
      omitidos: number;
      lineas: ReadonlyArray<LineaRecalculoMarkupConNombre>;
      fuente: "db" | "memoria";
    }
  | { ok: false; codigo: "CLAVE_REPETIDA"; error: string }
  | { ok: false; codigo: "NO_VALIDO"; status: 403 | 422; error: string };

function validarRecalculo(
  input: RecalcularMarkupInput,
):
  | { ok: true }
  | { ok: false; codigo: "NO_VALIDO"; status: 403 | 422; error: string } {
  if (input.rol !== "dueno") {
    return { ok: false, codigo: "NO_VALIDO", status: 403, error: "config de precios solo Dueño" };
  }
  if (!input.online) {
    return { ok: false, codigo: "NO_VALIDO", status: 403, error: "recalculo sensible exige online" };
  }
  if (!input.confirmado) {
    return { ok: false, codigo: "NO_VALIDO", status: 422, error: "requiere confirmación reforzada" };
  }
  if (!input.idempotencyKey || !input.creadoPor) {
    return { ok: false, codigo: "NO_VALIDO", status: 422, error: "recalculo inválido" };
  }
  return { ok: true };
}

function aplicarRecalculoMemoria(params: {
  almacen: ReturnType<typeof crearAlmacenAjustes>;
  idempotencyKey: string;
  ajuste: Ajuste;
  ajusteId: string;
  incluidas: ReadonlyArray<LineaRecalculoMarkupConNombre>;
  lineas: ReadonlyArray<LineaRecalculoMarkupConNombre>;
  omitidos: number;
  creadoPor: string;
  motivo: string;
  ahoraIso: string;
}): RecalcularMarkupResultado {
  if (params.almacen.contiene(params.idempotencyKey)) {
    return { ok: false, codigo: "CLAVE_REPETIDA", error: "idempotency-key repetida" };
  }
  params.almacen.guardar(params.idempotencyKey, params.ajuste);
  espejarPreciosRecalculo(params.incluidas);
  auditarRecalculoMemoria(
    params.incluidas,
    params.ajusteId,
    params.creadoPor,
    params.motivo,
    params.ahoraIso,
  );
  return {
    ok: true,
    ajusteId: params.ajusteId,
    recalculados: params.incluidas.length,
    omitidos: params.omitidos,
    lineas: params.lineas,
    fuente: "memoria",
  };
}

export async function recalcularPreciosMarkupFijo(
  input: RecalcularMarkupInput,
): Promise<RecalcularMarkupResultado> {
  const valido = validarRecalculo(input);
  if (!valido.ok) return valido;

  const previa = await cargarPreviaRecalculoMarkup();
  const incluidas = previa.lineas.filter((l) => l.incluido);
  const omitidos = previa.lineas.length - incluidas.length;
  const ajusteIdMemoria = `aj-${input.idempotencyKey}`;
  const motivo = input.motivo ?? "recalculo de markup fijo";
  const ahora = new Date(input.ahoraIso);
  const ajuste: Ajuste = Object.freeze({
    id: ajusteIdMemoria,
    idempotencyKey: input.idempotencyKey,
    direccion: "suba" as const,
    porcentaje: previa.settings.markupDefectoBp / 100,
    pasoCentavos: previa.settings.pasoCentavos,
    vigenciaTipo: "ahora" as const,
    aplicaEn: null,
    estado: "aplicado" as const,
    creadoPor: input.creadoPor,
    creadoEn: input.ahoraIso,
    items: Object.freeze(
      incluidas.map((l) => ({
        sku: l.sku,
        vigenteCentavos: l.precioActualCentavos,
        costoCentavos: l.costoCentavos,
      })),
    ) as ReadonlyArray<ItemCatalogo>,
  });
  const almacen = crearAlmacenAjustes();
  const db = dbVivaTenant();
  if (!db) {
    return aplicarRecalculoMemoria({
      almacen,
      idempotencyKey: input.idempotencyKey,
      ajuste,
      ajusteId: ajusteIdMemoria,
      incluidas,
      lineas: previa.lineas,
      omitidos,
      creadoPor: input.creadoPor,
      motivo,
      ahoraIso: input.ahoraIso,
    });
  }
  try {
    const wPrev = dondeTenant(
      priceAdjustments.tenantId,
      eq(priceAdjustments.idempotencyKey, input.idempotencyKey),
    );
    const previo = await db
      .select({ id: priceAdjustments.id })
      .from(priceAdjustments)
      .where(wPrev ?? eq(priceAdjustments.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (previo[0]) return { ok: false, codigo: "CLAVE_REPETIDA", error: "idempotency-key repetida" };

    const ajusteId = await db.transaction(async (tx) => {
      const filas = await tx
        .insert(priceAdjustments)
        .values(
          filaConTenant({
            idempotencyKey: input.idempotencyKey,
            direccion: "suba",
            porcentajeBp: previa.settings.markupDefectoBp,
            pasoCentavos: previa.settings.pasoCentavos,
            vigenciaTipo: "ahora",
            aplicaEn: null,
            estado: "aplicado",
            confirmado: true,
            creadoPor: input.creadoPor,
            createdAt: ahora,
            aplicadoEn: ahora,
          }),
        )
        .returning({ id: priceAdjustments.id });
      const fila = filas[0];
      if (!fila) throw new Error("recalculo sin fila de ajuste");
      for (const linea of incluidas) {
        if (linea.nuevoCentavos === null) continue;
        const wProd = dondeTenant(products.tenantId, eq(products.sku, linea.sku));
        await tx
          .update(products)
          .set({ precioCentavos: linea.nuevoCentavos })
          .where(wProd ?? eq(products.sku, linea.sku));
        await tx.insert(pricingAuditLog).values(
          filaConTenant({
            actor: input.creadoPor,
            ajusteId: fila.id,
            sku: linea.sku,
            motivo,
            antes: { texto: String(linea.precioActualCentavos) },
            despues: { texto: String(linea.nuevoCentavos) },
          }),
        );
      }
      return fila.id;
    });
    almacen.guardar(input.idempotencyKey, ajuste);
    espejarPreciosRecalculo(incluidas);
    return {
      ok: true,
      ajusteId,
      recalculados: incluidas.length,
      omitidos,
      lineas: previa.lineas,
      fuente: "db",
    };
  } catch (e) {
    if (esConflictoUnico(e)) {
      return { ok: false, codigo: "CLAVE_REPETIDA", error: "idempotency-key repetida" };
    }
    almacen.anteFalloPersistencia(e);
    return aplicarRecalculoMemoria({
      almacen,
      idempotencyKey: input.idempotencyKey,
      ajuste,
      ajusteId: ajusteIdMemoria,
      incluidas,
      lineas: previa.lineas,
      omitidos,
      creadoPor: input.creadoPor,
      motivo,
      ahoraIso: input.ahoraIso,
    });
  }
}

export interface ProductMarkupFicha {
  readonly sku: string;
  readonly modo: "markup_fijo" | "manual";
  readonly markupBp: number | null;
  readonly precioManualCentavos: bigint | null;
}

function leerMarkupMemoria(
  almacen: ReturnType<typeof crearAlmacenProductMarkups>,
  sku: string,
  defecto: ProductMarkupFicha,
): ProductMarkupFicha {
  const mem = almacen.obtener(sku);
  return mem
    ? { sku: mem.sku, modo: mem.modo, markupBp: mem.markupBp, precioManualCentavos: mem.precioManualCentavos }
    : defecto;
}

export async function leerProductMarkup(skuRaw: string): Promise<ProductMarkupFicha> {
  const sku = normalizarSku(skuRaw);
  const almacen = crearAlmacenProductMarkups();
  const defecto: ProductMarkupFicha = { sku, modo: "manual", markupBp: null, precioManualCentavos: null };
  const db = dbVivaTenant();
  if (!db) return leerMarkupMemoria(almacen, sku, defecto);
  try {
    const w = dondeTenant(productMarkups.tenantId, eq(productMarkups.sku, sku));
    const filas = await db
      .select()
      .from(productMarkups)
      .where(w ?? eq(productMarkups.sku, sku))
      .limit(1);
    const f = filas[0];
    if (!f) return defecto;
    return {
      sku: f.sku,
      modo: f.modo === "markup_fijo" ? "markup_fijo" : "manual",
      markupBp: f.markupBp,
      precioManualCentavos: f.precioManualCentavos,
    };
  } catch (e) {
    almacen.anteFalloPersistencia(e);
    return leerMarkupMemoria(almacen, sku, defecto);
  }
}

export async function guardarProductMarkup(input: {
  readonly sku: string;
  readonly modo: "markup_fijo" | "manual";
  readonly markupBp: number | null;
  readonly precioManualCentavos: bigint | null;
}): Promise<{ ficha: ProductMarkupFicha; fuente: "db" | "memoria" }> {
  const sku = input.sku.trim().toUpperCase();
  const almacen = crearAlmacenProductMarkups();
  const ahora = new Date();
  const ficha: ProductMarkupFicha = {
    sku,
    modo: input.modo,
    markupBp: input.modo === "markup_fijo" ? input.markupBp : null,
    precioManualCentavos: input.modo === "manual" ? input.precioManualCentavos : null,
  };
  const memVal = { ...ficha, updatedAt: ahora.toISOString() };
  const db = dbVivaTenant();
  if (!db) {
    almacen.guardar(sku, memVal);
    return { ficha, fuente: "memoria" };
  }
  try {
    const w = dondeTenant(productMarkups.tenantId, eq(productMarkups.sku, sku));
    const prev = await db
      .select({ id: productMarkups.id })
      .from(productMarkups)
      .where(w ?? eq(productMarkups.sku, sku))
      .limit(1);
    if (prev[0]) {
      await db
        .update(productMarkups)
        .set({
          modo: ficha.modo,
          markupBp: ficha.markupBp,
          precioManualCentavos: ficha.precioManualCentavos,
          updatedAt: ahora,
        })
        .where(and(eq(productMarkups.id, prev[0].id)));
    } else {
      await db.insert(productMarkups).values(
        filaConTenant({
          sku,
          modo: ficha.modo,
          markupBp: ficha.markupBp,
          precioManualCentavos: ficha.precioManualCentavos,
          updatedAt: ahora,
        }),
      );
    }
    almacen.guardar(sku, memVal);
    return { ficha, fuente: "db" };
  } catch (e) {
    almacen.anteFalloPersistencia(e);
    almacen.guardar(sku, memVal);
    return { ficha, fuente: "memoria" };
  }
}


export interface PreciosAltaInput {
  readonly sku: string;
  readonly precioCentavos: number;
  readonly costoCentavos?: number | null | undefined;
  readonly modoPrecio?: "markup_fijo" | "manual" | undefined;
  readonly markupBp?: number | undefined;
  readonly creadoPor?: string | undefined;
  readonly motivo?: string | undefined;
}

function resolverPreciosAlta(input: PreciosAltaInput) {
  const sku = normalizarSku(input.sku);
  const tieneCosto = input.costoCentavos !== undefined && input.costoCentavos !== null;
  const esMarkupFijo = tieneCosto && input.modoPrecio === "markup_fijo" && input.markupBp !== undefined;
  const modoFinal: "markup_fijo" | "manual" = esMarkupFijo ? "markup_fijo" : "manual";
  return {
    sku,
    tieneCosto,
    costoCentavos: tieneCosto ? BigInt(input.costoCentavos!) : null,
    precioCentavos: BigInt(input.precioCentavos),
    modoFinal,
    markupBpFinal: esMarkupFijo ? (input.markupBp ?? null) : null,
    precioManualFinal: modoFinal === "manual" ? BigInt(input.precioCentavos) : null,
    creadoPor: input.creadoPor ?? "sistema",
  };
}

export type TenantTx = Parameters<Parameters<TenantDb["transaction"]>[0]>[0];

export async function escribirPreciosAltaEnTx(
  tx: TenantTx,
  input: PreciosAltaInput,
  ahora: Date,
): Promise<void> {
  const p = resolverPreciosAlta(input);
  if (p.tieneCosto && p.costoCentavos !== null) {
    await tx.insert(costHistory).values(
      filaConTenant({
        sku: p.sku,
        costoCentavos: p.costoCentavos,
        precioVigenteCentavos: p.precioCentavos,
        motivo: input.motivo ?? "alta_producto",
        creadoPor: p.creadoPor,
        createdAt: ahora,
      }),
    );
  }
  await tx
    .insert(productMarkups)
    .values(
      filaConTenant({
        sku: p.sku,
        modo: p.modoFinal,
        markupBp: p.markupBpFinal,
        precioManualCentavos: p.precioManualFinal,
        updatedAt: ahora,
      }),
    )
    .onConflictDoNothing();
}

export async function escribirPreciosAltaBatchEnTx(
  tx: TenantTx,
  inputs: readonly PreciosAltaInput[],
  ahora: Date,
): Promise<void> {
  if (inputs.length === 0) return;
  const costos: Array<ReturnType<typeof filaConTenant<{
    sku: string;
    costoCentavos: bigint;
    precioVigenteCentavos: bigint;
    motivo: string;
    creadoPor: string;
    createdAt: Date;
  }>>> = [];
  const markups: Array<ReturnType<typeof filaConTenant<{
    sku: string;
    modo: "markup_fijo" | "manual";
    markupBp: number | null;
    precioManualCentavos: bigint | null;
    updatedAt: Date;
  }>>> = [];
  for (const input of inputs) {
    const p = resolverPreciosAlta(input);
    if (p.tieneCosto && p.costoCentavos !== null) {
      costos.push(
        filaConTenant({
          sku: p.sku,
          costoCentavos: p.costoCentavos,
          precioVigenteCentavos: p.precioCentavos,
          motivo: input.motivo ?? "alta_producto",
          creadoPor: p.creadoPor,
          createdAt: ahora,
        }),
      );
    }
    markups.push(
      filaConTenant({
        sku: p.sku,
        modo: p.modoFinal,
        markupBp: p.markupBpFinal,
        precioManualCentavos: p.precioManualFinal,
        updatedAt: ahora,
      }),
    );
  }
  if (costos.length > 0) await tx.insert(costHistory).values(costos);
  await tx.insert(productMarkups).values(markups).onConflictDoNothing();
}

export function espejarPreciosAltaEnMemoria(input: PreciosAltaInput): void {
  const p = resolverPreciosAlta(input);
  const ahoraIso = new Date().toISOString();
  if (p.tieneCosto && p.costoCentavos !== null) {
    crearListaCostHistory().agregar({
      id: nuevoIdCostoMemoria(),
      sku: p.sku,
      costoCentavos: p.costoCentavos,
      precioVigenteCentavos: p.precioCentavos,
      motivo: input.motivo ?? "alta_producto",
      creadoPor: p.creadoPor,
      createdAt: ahoraIso,
    });
  }
  crearAlmacenProductMarkups().guardar(p.sku, {
    sku: p.sku,
    modo: p.modoFinal,
    markupBp: p.markupBpFinal,
    precioManualCentavos: p.precioManualFinal,
    updatedAt: ahoraIso,
  });
}

export interface CostoCompraEntrada {
  readonly sku: string;
  readonly costoCentavos: bigint;
  readonly qty?: number | undefined;
  readonly motivo: string;
}

function consolidarCostosCompra(
  entradas: readonly CostoCompraEntrada[],
): Array<{ sku: string; costoCentavos: bigint; motivo: string }> {
  const porSku = new Map<string, { sumaSubtotal: bigint; sumaQty: bigint; motivo: string }>();
  for (const e of entradas) {
    const sku = normalizarSku(e.sku);
    if (!sku || e.costoCentavos <= 0n) continue;
    const qty = BigInt(e.qty !== undefined && e.qty > 0 ? Math.trunc(e.qty) : 1);
    const prev = porSku.get(sku);
    if (!prev) {
      porSku.set(sku, { sumaSubtotal: e.costoCentavos * qty, sumaQty: qty, motivo: e.motivo });
    } else {
      prev.sumaSubtotal += e.costoCentavos * qty;
      prev.sumaQty += qty;
    }
  }
  const out: Array<{ sku: string; costoCentavos: bigint; motivo: string }> = [];
  for (const [sku, acc] of porSku.entries()) {
    const costo = (acc.sumaSubtotal + acc.sumaQty / 2n) / acc.sumaQty;
    if (costo > 0n) out.push({ sku, costoCentavos: costo, motivo: acc.motivo });
  }
  return out;
}

export async function escribirCostosCompraEnTx(
  tx: TenantTx,
  entradas: readonly CostoCompraEntrada[],
  creadoPor: string,
  ahora: Date,
): Promise<number> {
  const consolidados = consolidarCostosCompra(entradas);
  if (consolidados.length === 0) return 0;
  const skus = consolidados.map((c) => c.sku);
  const existentes = await tx
    .select({ sku: products.sku, precioCentavos: products.precioCentavos })
    .from(products)
    .where(dondeTenant(products.tenantId, inArray(products.sku, skus)));
  const precioPorSku = new Map<string, bigint>();
  for (const p of existentes) {
    precioPorSku.set(normalizarSku(p.sku), BigInt(p.precioCentavos));
  }
  const filas: Array<ReturnType<typeof filaConTenant<{
    sku: string;
    costoCentavos: bigint;
    precioVigenteCentavos: bigint;
    motivo: string;
    creadoPor: string;
    createdAt: Date;
  }>>> = [];
  for (const c of consolidados) {
    const precioVigente = precioPorSku.get(c.sku);
    if (precioVigente === undefined) continue;
    filas.push(
      filaConTenant({
        sku: c.sku,
        costoCentavos: c.costoCentavos,
        precioVigenteCentavos: precioVigente,
        motivo: c.motivo,
        creadoPor,
        createdAt: ahora,
      }),
    );
  }
  if (filas.length === 0) return 0;
  await tx.insert(costHistory).values(filas);
  return filas.length;
}

export function espejarCostosCompraEnMemoria(
  entradas: readonly CostoCompraEntrada[],
  creadoPor: string,
  ahoraIso: string,
): number {
  const consolidados = consolidarCostosCompra(entradas);
  if (consolidados.length === 0) return 0;
  const preciosMem = crearAlmacenPrecios();
  const productosMem = crearAlmacenProductos();
  const lista = crearListaCostHistory();
  let insertados = 0;
  for (const c of consolidados) {
    const precioDirecto = preciosMem.obtener(c.sku);
    let precioVigente = precioDirecto !== undefined ? BigInt(precioDirecto) : undefined;
    if (precioVigente === undefined) {
      const ficha =
        productosMem.obtener(c.sku) ??
        [...productosMem.comoMapaSoloLectura().values()].find((p) => normalizarSku(p.sku) === c.sku);
      if (ficha) precioVigente = BigInt(ficha.precioCentavos);
    }
    if (precioVigente === undefined) continue;
    lista.agregar({
      id: nuevoIdCostoMemoria(),
      sku: c.sku,
      costoCentavos: c.costoCentavos,
      precioVigenteCentavos: precioVigente,
      motivo: c.motivo,
      creadoPor,
      createdAt: ahoraIso,
    });
    insertados++;
  }
  return insertados;
}

export interface PreciosIngresoInput {
  readonly sku: string;
  readonly costoCentavos: number;
  readonly precioAnteriorCentavos: number;
  readonly registrarCosto: boolean;
  readonly actualizarPrecio: boolean;
  readonly nuevoPrecioCentavos?: number | undefined;
  readonly creadoPor?: string | undefined;
}

export async function escribirPreciosIngresoEnTx(
  tx: TenantTx,
  input: PreciosIngresoInput,
  ahora: Date,
): Promise<void> {
  const sku = normalizarSku(input.sku);
  const actor = input.creadoPor ?? "sistema";
  const actualiza = input.actualizarPrecio && input.nuevoPrecioCentavos !== undefined;
  const precioFinal = actualiza ? input.nuevoPrecioCentavos! : input.precioAnteriorCentavos;

  if (input.registrarCosto) {
    await tx.insert(costHistory).values(
      filaConTenant({
        sku,
        costoCentavos: BigInt(input.costoCentavos),
        precioVigenteCentavos: BigInt(precioFinal),
        motivo: "ingreso_stock",
        creadoPor: actor,
        createdAt: ahora,
      }),
    );
  }

  if (actualiza) {
    const wProd = dondeTenant(products.tenantId, eq(products.sku, sku)) ?? eq(products.sku, sku);
    await tx
      .update(products)
      .set({ precioCentavos: BigInt(input.nuevoPrecioCentavos!) })
      .where(wProd);
    await tx.insert(pricingAuditLog).values(
      filaConTenant({
        actor,
        sku,
        antes: { texto: String(input.precioAnteriorCentavos) },
        despues: { texto: String(input.nuevoPrecioCentavos!) },
        motivo: "ingreso_stock",
        createdAt: ahora,
      }),
    );
  }
}

export function reflejarPreciosIngresoEnMemoria(input: PreciosIngresoInput): void {
  const sku = normalizarSku(input.sku);
  const actor = input.creadoPor ?? "sistema";
  const ahoraIso = new Date().toISOString();
  const actualiza = input.actualizarPrecio && input.nuevoPrecioCentavos !== undefined;
  const precioFinal = actualiza ? input.nuevoPrecioCentavos! : input.precioAnteriorCentavos;

  if (input.registrarCosto) {
    crearListaCostHistory().agregar({
      id: nuevoIdCostoMemoria(),
      sku,
      costoCentavos: BigInt(input.costoCentavos),
      precioVigenteCentavos: BigInt(precioFinal),
      motivo: "ingreso_stock",
      creadoPor: actor,
      createdAt: ahoraIso,
    });
  }

  if (actualiza) {
    const prod = crearAlmacenProductos().obtener(sku);
    if (prod) {
      crearAlmacenProductos().guardar(sku, { ...prod, precioCentavos: input.nuevoPrecioCentavos! });
    }
    crearAlmacenPrecios().guardar(sku, input.nuevoPrecioCentavos!);
    crearListaPricingAuditLog().agregar({
      actor,
      ajusteId: null,
      sku,
      antes: { texto: String(input.precioAnteriorCentavos) },
      despues: { texto: String(input.nuevoPrecioCentavos!) },
      motivo: "ingreso_stock",
      createdAt: ahoraIso,
    });
  }
}
