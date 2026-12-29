import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parsearEsquemaTS, parsearMigracionesSql } from "../scripts/audit-db-lib.mjs";
import { esCantidadValidaParaUnidad, MAX_GRAMOS, MAX_UNIDADES } from "../src/lib/cantidades.js";
import {
  convertirGramosDirectos,
  convertirKgAGramos,
  descripcionLineaDocena,
  esCantidadValida,
  esUnidadVenta,
  etiquetaCortaUnidad,
  etiquetaPrecioPorUnidad,
  formatearCantidadPorUnidad,
  formatearDocenas,
  gramosDesdeImporte,
  mensajeErrorGramos,
  porPesoDesdeUnidadVenta,
  subtotalPorDocena,
  subtotalPorPeso,
  subtotalPorUnidad,
  unidadVentaDesdePorPeso,
} from "../src/modules/sales/linea_peso.js";
import {
  calcularDigitoVerificadorEan13,
  esCodigoBalanza,
  normalizarPluBalanza,
  parsearCodigoBalanza,
  resolverPesoEtiquetaBalanza,
  validarDigitoEan13,
} from "../src/modules/stock/balanza.js";

const RAIZ = resolve(import.meta.dirname, "..");

function ean13ConDv(primeros12: string): string {
  return `${primeros12}${calcularDigitoVerificadorEan13(primeros12)}`;
}

describe("PR1 migración 0080 unidad_venta y snapshot histórico", () => {
  it("define lock_timeout antes del primer ALTER, backfill en products y ticket_lines, CHECKs NOT VALID y journal idx 80", () => {
    const sqlPath = resolve(RAIZ, "drizzle/0080_unidad_venta_y_snapshot_linea.sql");
    const sql = readFileSync(sqlPath, "utf8");
    const posLock = sql.indexOf("SET lock_timeout = '5s'");
    const posAlter = sql.indexOf("ALTER TABLE products");
    expect(posLock).toBeGreaterThanOrEqual(0);
    expect(posAlter).toBeGreaterThan(posLock);
    expect(sql).toContain("--> statement-breakpoint");
    expect(sql).toContain("UPDATE products");
    expect(sql).toContain("UPDATE ticket_lines tl");
    expect(sql).toContain("products_unidad_venta_check");
    expect(sql).toContain("ticket_lines_unidad_venta_check");
    expect(sql).toContain("NOT VALID");
    expect(sql).toContain("VALIDATE CONSTRAINT");

    const journal = JSON.parse(
      readFileSync(resolve(RAIZ, "drizzle/meta/_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string; when: number; breakpoints: boolean }> };
    const e79 = journal.entries.find((e) => e.idx === 79);
    const e80 = journal.entries.find((e) => e.idx === 80);
    expect(e79).toBeDefined();
    expect(e80).toBeDefined();
    if (!e79 || !e80) return;
    expect(e80.tag).toBe("0080_unidad_venta_y_snapshot_linea");
    expect(e80.breakpoints).toBe(true);
    expect(e80.when).toBeGreaterThan(e79.when);
  });

  it("mantiene paridad exacta de columnas unidad_venta entre schema.ts y drizzle/*.sql vía audit-db-lib", () => {
    const schemaSrc = readFileSync(resolve(RAIZ, "src/db/schema.ts"), "utf8");
    const { tablas: tablasTs } = parsearEsquemaTS(schemaSrc) as {
      tablas: Record<
        string,
        { columnas: Record<string, { tipo: string; notNull: boolean; default: string | null }> }
      >;
    };
    const sql0080 = readFileSync(resolve(RAIZ, "drizzle/0080_unidad_venta_y_snapshot_linea.sql"), "utf8");
    const { tablas: tablasSql } = parsearMigracionesSql([
      { nombre: "0080_unidad_venta_y_snapshot_linea.sql", sql: sql0080 },
    ]) as {
      tablas: Record<
        string,
        { columnas: Record<string, { tipo: string; notNull: boolean; default: string | null }> }
      >;
    };

    for (const tabla of ["products", "ticket_lines"] as const) {
      const colTs = tablasTs[tabla]?.columnas.unidad_venta;
      const colSql = tablasSql[tabla]?.columnas.unidad_venta;
      expect(colTs).toBeDefined();
      expect(colSql).toBeDefined();
      expect(colTs?.tipo).toBe("text");
      expect(colTs?.notNull).toBe(true);
      expect(colSql?.tipo).toBe("text");
      expect(colSql?.notNull).toBe(true);
    }
  });
});

describe("PR1 núcleo de unidad_venta, gramos, importe y docenas", () => {
  it("valida tipos, helpers de unidad, re-export esCantidadValida y esCantidadValidaParaUnidad", () => {
    expect(esUnidadVenta("unidad")).toBe(true);
    expect(esUnidadVenta("kg")).toBe(true);
    expect(esUnidadVenta("docena")).toBe(true);
    expect(esUnidadVenta("litro")).toBe(false);
    expect(unidadVentaDesdePorPeso(true)).toBe("kg");
    expect(unidadVentaDesdePorPeso(false)).toBe("unidad");
    expect(porPesoDesdeUnidadVenta("kg")).toBe(true);
    expect(porPesoDesdeUnidadVenta("docena")).toBe(false);
    expect(etiquetaPrecioPorUnidad("kg")).toBe("/kg");
    expect(etiquetaPrecioPorUnidad("docena")).toBe("/doc");
    expect(etiquetaPrecioPorUnidad("unidad")).toBe("c/u");
    expect(etiquetaCortaUnidad("kg")).toBe("kg");
    expect(etiquetaCortaUnidad("docena")).toBe("doc");
    expect(etiquetaCortaUnidad("unidad")).toBe("u");
    expect(formatearCantidadPorUnidad(350, "kg")).toBe("0,350 kg");
    expect(formatearCantidadPorUnidad(6, "docena")).toBe("1/2 doc (6 u)");
    expect(formatearCantidadPorUnidad(2, "unidad")).toBe("2 u");

    expect(esCantidadValida(350, true)).toBe(true);
    expect(esCantidadValidaParaUnidad(MAX_GRAMOS, "kg")).toBe(true);
    expect(esCantidadValidaParaUnidad(MAX_GRAMOS + 1, "kg")).toBe(false);
    expect(esCantidadValidaParaUnidad(MAX_UNIDADES, "docena")).toBe(true);
    expect(esCantidadValidaParaUnidad(MAX_UNIDADES + 1, "docena")).toBe(false);
    expect(esCantidadValidaParaUnidad(0, "docena")).toBe(false);
    expect(esCantidadValidaParaUnidad(1.5, "docena")).toBe(false);
  });

  it("rechaza $ en convertirKgAGramos y maneja bordes de parseo en kg y gramos", () => {
    expect(convertirKgAGramos("$500")).toEqual({ ok: false, motivo: "invalido" });
    expect(convertirKgAGramos("$2500")).toEqual({ ok: false, motivo: "invalido" });
    expect(convertirKgAGramos("0,350")).toEqual({ ok: true, gramos: 350 });
    expect(convertirKgAGramos(",350")).toEqual({ ok: true, gramos: 350 });
    expect(convertirKgAGramos(".350")).toEqual({ ok: true, gramos: 350 });
    expect(convertirKgAGramos("1.000")).toEqual({ ok: true, gramos: 1000 });
    expect(convertirKgAGramos("1.2.3")).toEqual({ ok: false, motivo: "invalido" });
    expect(convertirKgAGramos(".")).toEqual({ ok: false, motivo: "invalido" });
    expect(convertirKgAGramos("-0")).toEqual({ ok: false, motivo: "cero" });
    expect(convertirKgAGramos("-abc")).toEqual({ ok: false, motivo: "invalido" });

    expect(convertirGramosDirectos("350")).toEqual({ ok: true, gramos: 350 });
    expect(convertirGramosDirectos("00350")).toEqual({ ok: true, gramos: 350 });
    expect(convertirGramosDirectos("1000000")).toEqual({ ok: true, gramos: 1_000_000 });
    expect(convertirGramosDirectos("1000001")).toEqual({ ok: false, motivo: "excede_maximo" });
    expect(convertirGramosDirectos("")).toEqual({ ok: false, motivo: "vacio" });
    expect(convertirGramosDirectos("0")).toEqual({ ok: false, motivo: "cero" });
    expect(convertirGramosDirectos("-0")).toEqual({ ok: false, motivo: "cero" });
    expect(convertirGramosDirectos("-100")).toEqual({ ok: false, motivo: "negativo" });
    expect(convertirGramosDirectos("-")).toEqual({ ok: false, motivo: "invalido" });
    expect(convertirGramosDirectos("350,5")).toEqual({ ok: false, motivo: "decimales" });
    expect(convertirGramosDirectos("1.000")).toEqual({ ok: false, motivo: "decimales" });
    expect(convertirGramosDirectos("350g")).toEqual({ ok: false, motivo: "invalido" });
    expect(convertirGramosDirectos("$350")).toEqual({ ok: false, motivo: "invalido" });
    expect(mensajeErrorGramos("vacio")).toContain("gramos");
    expect(mensajeErrorGramos("decimales")).toContain("enteros");
  });

  it("calcula gramosDesdeImporte con BigInt seguro, NaN/Infinity/floats y tope MAX_GRAMOS", () => {
    expect(gramosDesdeImporte(250_000n, 1_250_000n)).toEqual({ ok: true, gramos: 200 });
    expect(gramosDesdeImporte(437_500n, 1_250_000n)).toEqual({ ok: true, gramos: 350 });
    expect(gramosDesdeImporte(100_000n, 300_000n)).toEqual({ ok: true, gramos: 333 });
    expect(gramosDesdeImporte(200_000n, 300_000n)).toEqual({ ok: true, gramos: 667 });
    expect(gramosDesdeImporte(0n, 1_250_000n)).toEqual({ ok: false, motivo: "cero" });
    expect(gramosDesdeImporte(100_000n, 0n)).toEqual({ ok: false, motivo: "invalido" });
    expect(gramosDesdeImporte(-100_000n, 1_250_000n)).toEqual({ ok: false, motivo: "invalido" });
    expect(gramosDesdeImporte(Number.NaN, 1_250_000)).toEqual({ ok: false, motivo: "invalido" });
    expect(gramosDesdeImporte(Number.POSITIVE_INFINITY, 1_250_000)).toEqual({ ok: false, motivo: "invalido" });
    expect(gramosDesdeImporte(125.7, 1_250_000)).toEqual({ ok: false, motivo: "invalido" });
    expect(gramosDesdeImporte(1_000_000n, 1_000n)).toEqual({ ok: true, gramos: 1_000_000 });
    expect(gramosDesdeImporte(1_000_001n, 1_000n)).toEqual({ ok: false, motivo: "excede_maximo" });
  });

  it("calcula subtotalPorDocena y subtotalPorPeso con redondeo simétrico half-away-from-zero", () => {
    expect(subtotalPorDocena(6, 360_000n)).toBe(180_000n);
    expect(subtotalPorDocena(1, 17n)).toBe(1n);
    expect(subtotalPorDocena(1, 18n)).toBe(2n);
    expect(subtotalPorDocena(6, 1_001n)).toBe(501n);
    expect(subtotalPorDocena(-1, 6n)).toBe(-1n);
    expect(subtotalPorDocena(-6, 1_001n)).toBe(-501n);
    expect(subtotalPorPeso(-1, 1_000n)).toBe(-1n);
    expect(subtotalPorPeso(-1, 1_430_000n)).toBe(-1_430n);
    expect(subtotalPorUnidad(6, 360_000n, "docena")).toBe(180_000n);
    expect(subtotalPorUnidad(350, 1_250_000n, "kg")).toBe(437_500n);
    expect(subtotalPorUnidad(3, 120_000n, "unidad")).toBe(360_000n);
    expect(() => subtotalPorPeso(1.5, 1_000_000n)).toThrow(RangeError);
  });

  it("formatea todas las fracciones comerciales de docena y descripción", () => {
    expect(formatearDocenas(0)).toBe("0 u");
    expect(formatearDocenas(1)).toBe("1 u");
    expect(formatearDocenas(3)).toBe("1/4 doc (3 u)");
    expect(formatearDocenas(6)).toBe("1/2 doc (6 u)");
    expect(formatearDocenas(7)).toBe("7 u");
    expect(formatearDocenas(9)).toBe("3/4 doc (9 u)");
    expect(formatearDocenas(12)).toBe("1 doc (12 u)");
    expect(formatearDocenas(15)).toBe("1 1/4 doc (15 u)");
    expect(formatearDocenas(18)).toBe("1 1/2 doc (18 u)");
    expect(formatearDocenas(21)).toBe("1 3/4 doc (21 u)");
    expect(formatearDocenas(24)).toBe("2 doc (24 u)");
    expect(formatearDocenas(30)).toBe("2 1/2 doc (30 u)");
    expect(formatearDocenas(-6)).toBe("-1/2 doc (-6 u)");
    expect(descripcionLineaDocena(6, 360_000)).toBe("1/2 doc (6 u) × $ 3.600,00/doc = $ 1.800,00");
  });
});

describe("PR1 parser de balanza EAN-13 estándar argentino", () => {
  it("valida dígito verificador estricto y normalización de PLU", () => {
    expect(calcularDigitoVerificadorEan13("201234501250")).toBe(9);
    expect(calcularDigitoVerificadorEan13("400638133393")).toBe(1);
    expect(validarDigitoEan13("2012345012509")).toBe(true);
    expect(validarDigitoEan13("2012345012500")).toBe(false);
    expect(() => calcularDigitoVerificadorEan13("123")).toThrow(RangeError);
    expect(() => calcularDigitoVerificadorEan13("20123450125a")).toThrow(RangeError);
    expect(normalizarPluBalanza("00123")).toBe("123");
    expect(normalizarPluBalanza("00000")).toBe("0");
  });

  it("parsea etiquetas de peso (20-22) y de importe en pesos enteros (23-29)", () => {
    const codPeso20 = ean13ConDv("200012300350");
    const parsedPeso = parsearCodigoBalanza(` ${codPeso20} `);
    expect(parsedPeso).not.toBeNull();
    if (!parsedPeso) return;
    expect(parsedPeso.tipo).toBe("peso");
    expect(parsedPeso.plu).toBe("00123");
    expect(parsedPeso.pluNormalizado).toBe("123");
    if (parsedPeso.tipo === "peso") expect(parsedPeso.gramos).toBe(350);

    const codPeso22 = ean13ConDv("220004501250");
    const parsedPeso22 = parsearCodigoBalanza(codPeso22);
    expect(parsedPeso22).not.toBeNull();
    if (!parsedPeso22 || parsedPeso22.tipo !== "peso") return;
    expect(parsedPeso22.gramos).toBe(1250);

    const codImporte23 = ean13ConDv("230045604375");
    const parsedImp = parsearCodigoBalanza(codImporte23);
    expect(parsedImp).not.toBeNull();
    if (!parsedImp || parsedImp.tipo !== "importe") return;
    expect(parsedImp.plu).toBe("00456");
    expect(parsedImp.pluNormalizado).toBe("456");
    expect(parsedImp.importeCentavos).toBe(437_500n);
    expect(resolverPesoEtiquetaBalanza(parsedImp, 1_250_000n)).toEqual({ ok: true, gramos: 350 });
    expect(resolverPesoEtiquetaBalanza(parsedImp, 0n)).toEqual({ ok: false, motivo: "invalido" });

    const parsedImpLegacy = parsearCodigoBalanza(codImporte23, 2);
    expect(parsedImpLegacy).not.toBeNull();
    if (!parsedImpLegacy || parsedImpLegacy.tipo !== "importe") return;
    expect(parsedImpLegacy.importeCentavos).toBe(4_375n);

    const codImporte29 = ean13ConDv("290099902500");
    expect(esCodigoBalanza(codImporte29)).toBe(true);

    expect(parsearCodigoBalanza(ean13ConDv("779089500012"))).toBeNull();
    expect(parsearCodigoBalanza(ean13ConDv("200000000350"))).toBeNull();
    expect(parsearCodigoBalanza(ean13ConDv("200012300000"))).toBeNull();
    expect(parsearCodigoBalanza("2000123003500")).toBeNull();
  });
});
