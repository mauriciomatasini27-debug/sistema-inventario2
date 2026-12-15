import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = resolve(import.meta.dirname, "../..");
// Permuta histórica ya aplicada en bases; no se reordena para no invalidar hashes aplicados.
const DESORDEN_HISTORICO_PERMITIDO = new Set([
  "0033_products_origen",
  "0034_tenant_product_seeds",
  "0035_stock_imports",
]);

interface EntradaJournal {
  readonly idx: number;
  readonly tag: string;
}

interface JournalDrizzle {
  readonly entries: ReadonlyArray<EntradaJournal>;
}

export function validarSincronizacionJournal(
  archivosSql: ReadonlyArray<string>,
  entradas: ReadonlyArray<EntradaJournal>,
): string[] {
  const errores: string[] = [];
  const tagsSql = [...archivosSql]
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => f.slice(0, -4));

  const tagsJournal = entradas.map((e) => e.tag);
  const setSql = new Set(tagsSql);
  const setJournal = new Set(tagsJournal);

  for (const tag of tagsSql) {
    if (!setJournal.has(tag)) {
      errores.push(`Falta en drizzle/meta/_journal.json: ${tag}.sql (agregá su entrada en entries o corré drizzle-kit generate)`);
    }
  }
  for (const tag of tagsJournal) {
    if (!setSql.has(tag)) {
      errores.push(`Sobra en drizzle/meta/_journal.json: ${tag} (no existe drizzle/${tag}.sql)`);
    }
  }

  if (tagsSql.length !== entradas.length) {
    errores.push(`Cantidad desalineada: ${tagsSql.length} archivos .sql vs ${entradas.length} entradas en _journal.json`);
  }

  entradas.forEach((entrada, i) => {
    if (entrada.idx !== i) {
      errores.push(`idx desalineado en posición ${i}: se esperaba idx=${i}, vino idx=${entrada.idx} (tag=${entrada.tag})`);
    }
    const sqlEnPosicion = tagsSql[i];
    const esPermutaHistorica =
      sqlEnPosicion &&
      DESORDEN_HISTORICO_PERMITIDO.has(sqlEnPosicion) &&
      DESORDEN_HISTORICO_PERMITIDO.has(entrada.tag);
    if (sqlEnPosicion && entrada.tag !== sqlEnPosicion && !esPermutaHistorica) {
      errores.push(`Orden desalineado en posición ${i}: SQL=${sqlEnPosicion} vs journal=${entrada.tag}`);
    }
  });

  const puntaSql = tagsSql.at(-1);
  const puntaJournal = entradas.at(-1)?.tag;
  if (puntaSql !== puntaJournal) {
    errores.push(`Punta desalineada: último SQL=${puntaSql ?? "<ninguno>"} vs último journal=${puntaJournal ?? "<ninguno>"}`);
  }

  return errores;
}

describe("drizzle-journal-sync: correspondencia 1:1 entre drizzle/*.sql y _journal.json", () => {
  it("cada archivo .sql en drizzle/ está en _journal.json en orden, con idx correlativos y misma punta", () => {
    const dirDrizzle = join(RAIZ, "drizzle");
    const archivosSql = readdirSync(dirDrizzle).filter((f) => f.endsWith(".sql"));
    const journal = JSON.parse(readFileSync(join(dirDrizzle, "meta/_journal.json"), "utf8")) as JournalDrizzle;

    const errores = validarSincronizacionJournal(archivosSql, journal.entries);
    expect(errores, errores.join("\n")).toEqual([]);
  });

  it("detecta un .sql faltante en el journal, un sobrante, idx desalineado y punta distinta", () => {
    const erroresFaltante = validarSincronizacionJournal(
      ["0000_init.sql", "0001_extra.sql"],
      [{ idx: 0, tag: "0000_init" }],
    );
    expect(erroresFaltante.some((e) => e.includes("Falta en drizzle/meta/_journal.json: 0001_extra.sql"))).toBe(true);
    expect(erroresFaltante.some((e) => e.includes("Punta desalineada"))).toBe(true);

    const erroresIdx = validarSincronizacionJournal(
      ["0000_init.sql", "0001_b.sql"],
      [
        { idx: 0, tag: "0000_init" },
        { idx: 2, tag: "0001_b" },
      ],
    );
    expect(erroresIdx.some((e) => e.includes("idx desalineado en posición 1"))).toBe(true);
  });
});
