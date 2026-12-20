import { eq, ilike, or } from "drizzle-orm";
import { catalogMasterOff, catalogMasterProducts } from "../../db/schema.js";
import { BaseNoDisponible, dbVivaTenant } from "../server-db.js";
import { normalizarSector } from "../../modules/inventario/sectores.js";
import { normalizarBusqueda } from "../../modules/inventario/busqueda.js";

export interface SugerenciaCatalogoMaestro {
  readonly gtin14: string;
  readonly ean: string;
  readonly nombre: string;
  readonly marca: string | null;
  readonly descripcionCompleta: string | null;
  readonly sector: string;
  readonly contenidoNeto: string | null;
  readonly controlaVencimiento: boolean;
  readonly porPeso: boolean;
  readonly fuente: string;
}

const memoriaCatalogoMaestro = new Map<string, SugerenciaCatalogoMaestro>();
const memoriaCatalogoOff = new Map<string, SugerenciaCatalogoMaestro>();

export function registrarCatalogoMaestroMemoria(item: SugerenciaCatalogoMaestro): void {
  memoriaCatalogoMaestro.set(item.gtin14, item);
}

export function registrarCatalogoOffMemoria(item: SugerenciaCatalogoMaestro): void {
  memoriaCatalogoOff.set(item.gtin14, { ...item, fuente: "openfoodfacts" });
}

export function limpiarCatalogoMaestroMemoria(): void {
  memoriaCatalogoMaestro.clear();
  memoriaCatalogoOff.clear();
}

export function esCodigoBalanza(codigo: string): boolean {
  const digitos = codigo.replace(/[\s-]+/g, "");
  return /^2\d{12}$/.test(digitos);
}

function digitoVerificadorGtin(digitos: string): number {
  let suma = 0;
  let peso = 3;
  for (let i = digitos.length - 2; i >= 0; i -= 1) {
    suma += Number(digitos[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return (10 - (suma % 10)) % 10;
}

export function normalizarGtin14(codigo: string): string | null {
  const digitos = codigo.replace(/[\s-]+/g, "");
  if (!/^\d+$/.test(digitos)) return null;
  if (digitos.length !== 8 && digitos.length !== 12 && digitos.length !== 13 && digitos.length !== 14) {
    return null;
  }
  if (Number(digitos[digitos.length - 1]) !== digitoVerificadorGtin(digitos)) {
    return null;
  }
  return digitos.padStart(14, "0");
}

function esTablaInexistente(error: unknown): boolean {
  let cur: unknown = error;
  for (let i = 0; i < 4 && cur && typeof cur === "object"; i += 1) {
    if ((cur as { code?: unknown }).code === "42P01") return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

function buscarEnMemoriaPorGtin(gtin14: string): SugerenciaCatalogoMaestro | null {
  return memoriaCatalogoMaestro.get(gtin14) ?? memoriaCatalogoOff.get(gtin14) ?? null;
}

export async function buscarEnCatalogoMaestroPorCodigo(codigo: string): Promise<SugerenciaCatalogoMaestro | null> {
  if (esCodigoBalanza(codigo)) return null;
  const gtin14 = normalizarGtin14(codigo);
  if (!gtin14) return null;

  let db: ReturnType<typeof dbVivaTenant> = null;
  try {
    db = dbVivaTenant();
  } catch (error) {
    if (error instanceof BaseNoDisponible) return buscarEnMemoriaPorGtin(gtin14);
    throw error;
  }

  if (!db) {
    return buscarEnMemoriaPorGtin(gtin14);
  }

  try {
    const filas = await db
      .select({
        gtin14: catalogMasterProducts.gtin14,
        ean: catalogMasterProducts.ean,
        nombre: catalogMasterProducts.nombre,
        marca: catalogMasterProducts.marca,
        descripcionCompleta: catalogMasterProducts.descripcionCompleta,
        sector: catalogMasterProducts.sector,
        contenidoNeto: catalogMasterProducts.contenidoNeto,
        controlaVencimiento: catalogMasterProducts.controlaVencimiento,
        porPeso: catalogMasterProducts.porPeso,
        fuente: catalogMasterProducts.fuente,
      })
      .from(catalogMasterProducts)
      .where(eq(catalogMasterProducts.gtin14, gtin14))
      .limit(1);

    const f = filas[0];
    if (f) {
      return {
        gtin14: f.gtin14,
        ean: f.ean,
        nombre: f.nombre,
        marca: f.marca,
        descripcionCompleta: f.descripcionCompleta,
        sector: normalizarSector(f.sector),
        contenidoNeto: f.contenidoNeto,
        controlaVencimiento: f.controlaVencimiento,
        porPeso: f.porPeso,
        fuente: f.fuente,
      };
    }
  } catch (error) {
    if (!esTablaInexistente(error)) {
      console.warn("[catalogo-maestro] error consultando código", gtin14, error);
    }
  }

  try {
    const filasOff = await db
      .select({
        gtin14: catalogMasterOff.gtin14,
        ean: catalogMasterOff.ean,
        nombre: catalogMasterOff.nombre,
        marca: catalogMasterOff.marca,
        descripcionCompleta: catalogMasterOff.descripcionCompleta,
        sector: catalogMasterOff.sector,
        contenidoNeto: catalogMasterOff.contenidoNeto,
        controlaVencimiento: catalogMasterOff.controlaVencimiento,
        porPeso: catalogMasterOff.porPeso,
      })
      .from(catalogMasterOff)
      .where(eq(catalogMasterOff.gtin14, gtin14))
      .limit(1);

    const o = filasOff[0];
    if (o) {
      return {
        gtin14: o.gtin14,
        ean: o.ean,
        nombre: o.nombre,
        marca: o.marca,
        descripcionCompleta: o.descripcionCompleta,
        sector: normalizarSector(o.sector),
        contenidoNeto: o.contenidoNeto,
        controlaVencimiento: o.controlaVencimiento,
        porPeso: o.porPeso,
        fuente: "openfoodfacts",
      };
    }
  } catch (error) {
    if (!esTablaInexistente(error)) {
      console.warn("[catalogo-maestro] error consultando OFF", gtin14, error);
    }
  }

  return buscarEnMemoriaPorGtin(gtin14);
}

function buscarEnMemoriaPorTexto(q: string, limite: number): SugerenciaCatalogoMaestro[] {
  const tokens = normalizarBusqueda(q).split(" ").filter((t) => t.length > 0);
  if (tokens.length === 0) return [];
  const vistos = new Set<string>();
  const salida: SugerenciaCatalogoMaestro[] = [];
  const fuentes = [memoriaCatalogoMaestro.values(), memoriaCatalogoOff.values()];
  for (const iter of fuentes) {
    for (const item of iter) {
      if (vistos.has(item.gtin14)) continue;
      const texto = normalizarBusqueda(`${item.nombre} ${item.marca ?? ""} ${item.ean}`);
      if (tokens.every((t) => texto.includes(t))) {
        vistos.add(item.gtin14);
        salida.push(item);
        if (salida.length >= limite) return salida;
      }
    }
  }
  return salida;
}

export async function buscarEnCatalogoMaestroPorTexto(
  q: string,
  limite = 12,
): Promise<SugerenciaCatalogoMaestro[]> {
  const limpio = q.trim();
  if (limpio.length < 2) return [];
  const tope = Math.max(1, Math.min(25, Math.trunc(limite)));

  let db: ReturnType<typeof dbVivaTenant> = null;
  try {
    db = dbVivaTenant();
  } catch (error) {
    if (error instanceof BaseNoDisponible) return buscarEnMemoriaPorTexto(limpio, tope);
    throw error;
  }
  if (!db) return buscarEnMemoriaPorTexto(limpio, tope);

  const patron = `%${limpio.replace(/[%_]/g, "")}%`;
  const salida: SugerenciaCatalogoMaestro[] = [];
  const vistos = new Set<string>();

  try {
    const filas = await db
      .select({
        gtin14: catalogMasterProducts.gtin14,
        ean: catalogMasterProducts.ean,
        nombre: catalogMasterProducts.nombre,
        marca: catalogMasterProducts.marca,
        descripcionCompleta: catalogMasterProducts.descripcionCompleta,
        sector: catalogMasterProducts.sector,
        contenidoNeto: catalogMasterProducts.contenidoNeto,
        controlaVencimiento: catalogMasterProducts.controlaVencimiento,
        porPeso: catalogMasterProducts.porPeso,
        fuente: catalogMasterProducts.fuente,
      })
      .from(catalogMasterProducts)
      .where(
        or(
          ilike(catalogMasterProducts.nombre, patron),
          ilike(catalogMasterProducts.marca, patron),
          ilike(catalogMasterProducts.ean, patron),
        ),
      )
      .limit(tope);
    for (const f of filas) {
      vistos.add(f.gtin14);
      salida.push({
        gtin14: f.gtin14,
        ean: f.ean,
        nombre: f.nombre,
        marca: f.marca,
        descripcionCompleta: f.descripcionCompleta,
        sector: normalizarSector(f.sector),
        contenidoNeto: f.contenidoNeto,
        controlaVencimiento: f.controlaVencimiento,
        porPeso: f.porPeso,
        fuente: f.fuente,
      });
    }
  } catch (error) {
    if (!esTablaInexistente(error)) {
      console.warn("[catalogo-maestro] error buscando por texto", limpio, error);
    }
  }

  if (salida.length < tope) {
    try {
      const restantes = tope - salida.length;
      const filasOff = await db
        .select({
          gtin14: catalogMasterOff.gtin14,
          ean: catalogMasterOff.ean,
          nombre: catalogMasterOff.nombre,
          marca: catalogMasterOff.marca,
          descripcionCompleta: catalogMasterOff.descripcionCompleta,
          sector: catalogMasterOff.sector,
          contenidoNeto: catalogMasterOff.contenidoNeto,
          controlaVencimiento: catalogMasterOff.controlaVencimiento,
          porPeso: catalogMasterOff.porPeso,
        })
        .from(catalogMasterOff)
        .where(
          or(
            ilike(catalogMasterOff.nombre, patron),
            ilike(catalogMasterOff.marca, patron),
            ilike(catalogMasterOff.ean, patron),
          ),
        )
        .limit(restantes + vistos.size);
      for (const o of filasOff) {
        if (vistos.has(o.gtin14)) continue;
        vistos.add(o.gtin14);
        salida.push({
          gtin14: o.gtin14,
          ean: o.ean,
          nombre: o.nombre,
          marca: o.marca,
          descripcionCompleta: o.descripcionCompleta,
          sector: normalizarSector(o.sector),
          contenidoNeto: o.contenidoNeto,
          controlaVencimiento: o.controlaVencimiento,
          porPeso: o.porPeso,
          fuente: "openfoodfacts",
        });
        if (salida.length >= tope) break;
      }
    } catch (error) {
      if (!esTablaInexistente(error)) {
        console.warn("[catalogo-maestro] error buscando en OFF", limpio, error);
      }
    }
  }

  return salida.length > 0 ? salida : buscarEnMemoriaPorTexto(limpio, tope);
}
