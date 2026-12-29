import { and, eq, ne } from "drizzle-orm";
import { productCodes, products } from "../../db/schema.js";
import { tenantProductSeeds } from "../../db/schema-planes.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import { tenantActual, tenantPorDefecto } from "../tenant-mode.js";
import { tenantIdAlSellar } from "../tenant-scope.js";
import {
  marcarProductosSembradosRubro,
  marcarVersionSiembraProductos,
  productosSembradosRubro,
  versionSiembraProductos,
} from "../eventos-control.js";
import {
  VERSION_PLANTILLAS_PRODUCTOS_RUBRO,
  plantilla_productos_rubro,
  skuItemPlantilla,
} from "../../modules/onboarding/plantillas-productos-rubro.js";
import {
  crearAlmacenCodigos,
  crearAlmacenPrecios,
  crearAlmacenProductos,
  crearAlmacenStock,
  guardarMetaCodigoMemoria,
  type FichaCatalogo,
} from "./_almacen.js";
import { espejarPreciosAltaEnMemoria, escribirPreciosAltaBatchEnTx } from "./precios.js";
import { unidadVentaDesdePorPeso } from "../../modules/sales/linea_peso.js";

// PRD-STOCK-01 STOCK-S8/S9 (ADR-0107): siembra del catálogo de productos por
// plantilla de rubro, espejo de siembra-ubicaciones.ts. Sin base resoluble
// (single sin DB) la memoria sigue siendo la fuente.
function dbDe(tenantId: string): TenantDb | null {
  try {
    return dbVivaTenant(tenantId);
  } catch (e) {
    if (e instanceof BaseNoDisponible) return null;
    throw e;
  }
}

export interface RegistroSiembraProductos {
  readonly rubro: string;
  readonly version: string;
  readonly cantidad: number;
}

async function leerRegistroSiembra(tenantId: string): Promise<RegistroSiembraProductos | null> {
  const db = dbDe(tenantId);
  if (!db) return null;
  try {
    const filas = await db
      .select({
        rubro: tenantProductSeeds.rubro,
        version: tenantProductSeeds.plantillaVersion,
        cantidad: tenantProductSeeds.cantidad,
      })
      .from(tenantProductSeeds)
      .where(eq(tenantProductSeeds.tenantId, tenantId))
      .limit(1);
    return filas[0] ?? null;
  } catch {
    return null;
  }
}

function versionVigente(tenantId: string): boolean {
  const version = versionSiembraProductos(tenantId);
  return version === null || version === VERSION_PLANTILLAS_PRODUCTOS_RUBRO;
}

export async function registrarSiembraProductos(
  tenantId: string,
  r: RegistroSiembraProductos,
): Promise<boolean> {
  const db = dbDe(tenantId);
  if (!db) {
    marcarProductosSembradosRubro(tenantId);
    marcarVersionSiembraProductos(tenantId, r.version);
    return false;
  }
  try {
    await db
      .delete(tenantProductSeeds)
      .where(
        and(
          eq(tenantProductSeeds.tenantId, tenantId),
          ne(tenantProductSeeds.plantillaVersion, VERSION_PLANTILLAS_PRODUCTOS_RUBRO),
        ),
      );
    await db
      .insert(tenantProductSeeds)
      .values({ tenantId, rubro: r.rubro, plantillaVersion: r.version, cantidad: r.cantidad })
      .onConflictDoNothing();
    marcarProductosSembradosRubro(tenantId);
    marcarVersionSiembraProductos(tenantId, r.version);
    return true;
  } catch {
    return false;
  }
}

export async function leerSiembraProductos(
  tenantId: string = tenantActual() ?? tenantPorDefecto(),
): Promise<boolean> {
  if (productosSembradosRubro(tenantId)) return versionVigente(tenantId);
  const registro = await leerRegistroSiembra(tenantId);
  return registro !== null && registro.version === VERSION_PLANTILLAS_PRODUCTOS_RUBRO;
}

class YaSembrado extends Error {}

export type SembrarProductosResultado =
  | { ok: true; cantidad: number }
  | { ok: false; codigo: "YA_SEMBRADO" | "NOMBRE_FUERA_DE_PLANTILLA" };

export async function sembrarProductosRubro(
  tenantId: string,
  rubro: string,
  nombresElegidos: readonly string[],
): Promise<SembrarProductosResultado> {
  const itemsPorNombre = new Map(plantilla_productos_rubro(rubro).items.map((item) => [item.nombre, item]));
  const nombres = [...new Set(nombresElegidos.map((n) => n.trim()).filter((n) => n.length > 0))];
  if (nombres.some((n) => !itemsPorNombre.has(n))) {
    return { ok: false, codigo: "NOMBRE_FUERA_DE_PLANTILLA" };
  }
  if (await leerSiembraProductos(tenantId)) return { ok: false, codigo: "YA_SEMBRADO" };

  const filas = nombres.map((nombre) => {
    const item = itemsPorNombre.get(nombre)!;
    return {
      sku: skuItemPlantilla(item),
      nombre: item.nombre,
      ean: item.ean?.trim().toUpperCase() ?? null,
      sector: item.sector,
      controlaVencimiento: item.controlaVencimiento,
      porPeso: item.porPeso ?? false,
    };
  });
  const db = dbDe(tenantId);
  if (db) {
    // La fila de seeds se inserta primero: si otra pestaña ganó la carrera,
    // el ON CONFLICT no devuelve fila y la tx se revierte sin crear productos.
    let cantidad: number;
    try {
      cantidad = await db.transaction(async (tx) => {
        await tx
          .delete(tenantProductSeeds)
          .where(
            and(
              eq(tenantProductSeeds.tenantId, tenantId),
              ne(tenantProductSeeds.plantillaVersion, VERSION_PLANTILLAS_PRODUCTOS_RUBRO),
            ),
          );
        const seed = await tx
          .insert(tenantProductSeeds)
          .values({ tenantId, rubro, plantillaVersion: VERSION_PLANTILLAS_PRODUCTOS_RUBRO, cantidad: 0 })
          .onConflictDoNothing()
          .returning({ t: tenantProductSeeds.tenantId });
        if (seed.length === 0) throw new YaSembrado();
        const tidFila = tenantIdAlSellar() ?? tenantId;
        let creados = 0;
        if (filas.length > 0) {
          const insertados = await tx
            .insert(products)
            .values(
              filas.map((f) => ({
                sku: f.sku,
                nombre: f.nombre,
                precioCentavos: 0n,
                stockActual: 0,
                sector: f.sector,
                controlaVencimiento: f.controlaVencimiento,
                porPeso: f.porPeso,
                unidadVenta: unidadVentaDesdePorPeso(f.porPeso),
                origen: "plantilla_rubro",
                tenantId: tidFila,
              })),
            )
            .onConflictDoNothing({ target: [products.tenantId, products.sku] })
            .returning({ sku: products.sku });
          creados = insertados.length;
          const skusInsertados = new Set(insertados.map((i) => i.sku));
          const codigosAInsertar = filas
            .filter((f) => f.ean !== null && skusInsertados.has(f.sku))
            .map((f) => ({
              tenantId: tidFila,
              codigo: f.ean!,
              sku: f.sku,
              padre: null,
              tipo: "unidad",
              multiplicador: 1,
            }));
          if (codigosAInsertar.length > 0) {
            await tx
              .insert(productCodes)
              .values(codigosAInsertar)
              .onConflictDoNothing({ target: [productCodes.tenantId, productCodes.codigo] });
          }
          // PRECIOS-01-T6 [rol]: la plantilla nace manual y sin costo; el default recién se pre-carga al completar el precio.
          const ahora = new Date();
          await escribirPreciosAltaBatchEnTx(
            tx,
            insertados.map((insertado) => ({
              sku: insertado.sku,
              precioCentavos: 0,
              modoPrecio: "manual" as const,
              creadoPor: "plantilla_rubro",
              motivo: "plantilla_rubro",
            })),
            ahora,
          );
        }
        await tx.update(tenantProductSeeds).set({ cantidad: creados }).where(eq(tenantProductSeeds.tenantId, tenantId));
        return creados;
      });
    } catch (e) {
      if (e instanceof YaSembrado) {
        marcarProductosSembradosRubro(tenantId);
        marcarVersionSiembraProductos(tenantId, VERSION_PLANTILLAS_PRODUCTOS_RUBRO);
        return { ok: false, codigo: "YA_SEMBRADO" };
      }
      throw e;
    }
    marcarProductosSembradosRubro(tenantId);
    marcarVersionSiembraProductos(tenantId, VERSION_PLANTILLAS_PRODUCTOS_RUBRO);
    return { ok: true, cantidad };
  }

  const catalogo = crearAlmacenProductos();
  const existencias = crearAlmacenStock();
  const precios = crearAlmacenPrecios();
  const codigos = crearAlmacenCodigos();
  let creados = 0;
  for (const fila of filas) {
    if (catalogo.contiene(fila.sku)) continue;
    const ficha: FichaCatalogo = {
      sku: fila.sku,
      nombre: fila.nombre,
      precioCentavos: 0,
      origen: "plantilla_rubro",
      sector: fila.sector,
      locationId: null,
      archivado: false,
      controlaVencimiento: fila.controlaVencimiento,
      porPeso: fila.porPeso,
      unidadVenta: unidadVentaDesdePorPeso(fila.porPeso),
      estado: "activo",
      minStock: null,
      reorderQty: null,
    };
    catalogo.guardar(fila.sku, ficha);
    if (fila.ean) {
      codigos.guardar(fila.ean, fila.sku);
      guardarMetaCodigoMemoria(fila.ean, { tipo: "unidad", multiplicador: 1 });
    }
    if (!existencias.contiene(fila.sku)) existencias.guardar(fila.sku, 0);
    precios.guardar(fila.sku, 0);
    espejarPreciosAltaEnMemoria({
      sku: fila.sku,
      precioCentavos: 0,
      modoPrecio: "manual",
      creadoPor: "plantilla_rubro",
      motivo: "plantilla_rubro",
    });
    creados += 1;
  }
  marcarProductosSembradosRubro(tenantId);
  marcarVersionSiembraProductos(tenantId, VERSION_PLANTILLAS_PRODUCTOS_RUBRO);
  return { ok: true, cantidad: creados };
}
