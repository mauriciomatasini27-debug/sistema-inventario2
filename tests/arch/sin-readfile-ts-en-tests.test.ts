import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = resolve(import.meta.dirname, "../..");

const EXCEPCIONES_PREEXISTENTES: Record<string, number> = {
  "tests/admin-uso-diario.test.ts": 2,
  "tests/aud-fix-s3-s7.test.ts": 1,
  "tests/gmail-cuerpo.test.ts": 1,
  "tests/iso-fiscal-tenant.test.ts": 1,
  "tests/tarifa-meta-planes.test.ts": 1,
};

const PATRON_READFILE_TS = /readFileSync\([^)]*(?:src\/pages\/api\/|src\/modules\/)[^)]*\.ts/g;

function caminarTs(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir).sort()) {
    if (e === "node_modules" || e === "dist" || e === ".git") continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...caminarTs(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

export function detectarReadFileSobreTs(texto: string): number[] {
  const hits: number[] = [];
  for (const m of texto.matchAll(PATRON_READFILE_TS)) {
    const linea = texto.slice(0, m.index).split("\n").length;
    hits.push(linea);
  }
  return hits;
}

describe("sin-readfile-ts-en-tests: tests de comportamiento no leen código .ts con readFileSync", () => {
  it("ningún test nuevo lee .ts de src/pages/api/ o src/modules/ con readFileSync", () => {
    const archivos = caminarTs(join(RAIZ, "tests")).filter((f) => {
      const rel = relative(RAIZ, f).replace(/\\/g, "/");
      return !rel.startsWith("tests/arch/");
    });

    const violaciones: string[] = [];
    for (const archivo of archivos) {
      const rel = relative(RAIZ, archivo).replace(/\\/g, "/");
      const hits = detectarReadFileSobreTs(readFileSync(archivo, "utf8"));
      const maxPermitido = EXCEPCIONES_PREEXISTENTES[rel] ?? 0;
      if (hits.length > maxPermitido) {
        violaciones.push(`${rel}:${hits.join(",")} (${hits.length} > ${maxPermitido})`);
      }
    }

    expect(
      violaciones,
      `Se detectó readFileSync sobre código .ts en tests:\n${violaciones.join("\n")}\n\n` +
        "Criterio positivo: ejecutá el handler o función en su borde público inyectando adaptadores en lugar de inspeccionar el archivo .ts.",
    ).toEqual([]);
  });

  it("detecta readFileSync sobre .ts en api/modules (incluso multilínea) y permite islas .astro sin falsos positivos", () => {
    const malo = [
      'const src = readFileSync("src/pages/api/sales.ts", "utf8");',
      'const mod = readFileSync(join(RAIZ, "src/modules/planes/catalogo.ts"), "utf8");',
      "const multilinea = readFileSync(",
      '  join(RAIZ, "src/modules/auth/sesiones.ts"),',
      '  "utf8",',
      ");",
    ].join("\n");
    expect(detectarReadFileSobreTs(malo)).toEqual([1, 2, 3]);

    const bueno = [
      'const astro = readFileSync("src/components/ui/SiteHeader.astro", "utf8");',
      'const panel = readFileSync("src/pages/panel/productos.astro", "utf8");',
      'const sql = readFileSync("drizzle/0001_init.sql", "utf8");',
    ].join("\n");
    expect(detectarReadFileSobreTs(bueno)).toEqual([]);
  });
});
