import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = resolve(import.meta.dirname, "../..");
const BASELINE_CHECKS_SIN_ESPEJO = 6;

interface CheckFaltante {
  readonly archivo: string;
  readonly valores: ReadonlyArray<string>;
}

function buscarChecksSinEspejo(): CheckFaltante[] {
  const dirSchemas = join(RAIZ, "src/db");
  const schemas = readdirSync(dirSchemas)
    .filter((f) => /^schema.*\.ts$/.test(f))
    .map((f) => readFileSync(join(dirSchemas, f), "utf8"))
    .join("\n");

  const dirDrizzle = join(RAIZ, "drizzle");
  const sqls = readdirSync(dirDrizzle)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const faltantes: CheckFaltante[] = [];
  const re = /CHECK\s*\([^;]*?\bIN\s*\(([^)]+)\)/gi;

  for (const archivo of sqls) {
    const txt = readFileSync(join(dirDrizzle, archivo), "utf8");
    for (const m of txt.matchAll(re)) {
      const lista = m[1] ?? "";
      const valores = [...lista.matchAll(/'([^']+)'/g)].map((x) => x[1] ?? "").filter(Boolean);
      if (valores.length < 2) continue;
      const todos = valores.every((v) => schemas.includes(`"${v}"`) || schemas.includes(`'${v}'`));
      if (!todos) faltantes.push({ archivo, valores });
    }
  }
  return faltantes;
}

describe("schema-check-sql: CHECK (... IN (...)) de drizzle/*.sql reflejados en src/db/schema*.ts", () => {
  it("el número de CHECK (... IN (...)) sin espejo en src/db/schema*.ts solo baja", () => {
    const faltantes = buscarChecksSinEspejo();
    const detalle = faltantes.map((f) => `${f.archivo}: [${f.valores.join(", ")}]`).join("\n");
    expect(
      faltantes.length,
      `Subieron los CHECK (... IN (...)) sin espejo en src/db/schema*.ts (${faltantes.length} > ${BASELINE_CHECKS_SIN_ESPEJO}):\n${detalle}`,
    ).toBeLessThanOrEqual(BASELINE_CHECKS_SIN_ESPEJO);
  });

  it("los CHECK de integraciones Google (0030 y 0031) tienen espejo en schema-google.ts", () => {
    const faltantes = buscarChecksSinEspejo().filter(
      (f) => f.archivo.startsWith("0030_") || f.archivo.startsWith("0031_"),
    );
    expect(faltantes).toEqual([]);
  });
});
