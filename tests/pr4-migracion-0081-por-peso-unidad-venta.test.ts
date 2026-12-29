import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("PR4 P10-137: migración 0081 CHECK cruzado por_peso / unidad_venta", () => {
  it("registra 0081_products_por_peso_unidad_venta_check en drizzle/meta/_journal.json con idx 81", () => {
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: Array<{ idx: number; tag: string; breakpoints: boolean }>;
    };
    const entry = journal.entries.find((e) => e.tag === "0081_products_por_peso_unidad_venta_check");
    expect(entry).toBeDefined();
    expect(entry?.idx).toBe(81);
    expect(entry?.breakpoints).toBe(true);
  });

  it("usa lock_timeout, backfill defensivo y CHECK NOT VALID + VALIDATE idempotente", () => {
    const sql = readFileSync("drizzle/0081_products_por_peso_unidad_venta_check.sql", "utf8");
    expect(sql).toContain("SET lock_timeout = '5s';");
    expect(sql).toContain("SET unidad_venta = 'kg'");
    expect(sql).toContain("SET por_peso = (unidad_venta = 'kg')");
    expect(sql).toContain("products_por_peso_unidad_venta_check");
    expect(sql).toContain("CHECK (por_peso = (unidad_venta = 'kg')) NOT VALID");
    expect(sql).toContain("VALIDATE CONSTRAINT products_por_peso_unidad_venta_check");
  });
});
