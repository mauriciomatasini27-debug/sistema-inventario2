import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { es_categoria_caja } from "../src/modules/cash/caja.js";

const leer = (p: string): string => readFileSync(join(process.cwd(), p), "utf8");

describe("PR 5: /panel/caja en pesos y categorías en vencimientos", () => {
  it("todos los formularios de caja usan pesos con parsearPesos, sin centavos y con id en medios", () => {
    const s = leer("src/pages/panel/caja.astro");
    expect(s).toContain('import { mensajePesos, parsearPesos } from "../../lib/pesos.js"');
    expect(s).not.toContain("Monto en centavos");
    expect(s).not.toContain("Esperado en centavos");
    expect(s).not.toContain("Contado en centavos");
    expect(s).toContain("Monto (pesos)");
    expect(s).toContain("Esperado (pesos)");
    expect(s).toContain("Contado (pesos)");
    expect(s).toContain("conciliar-medio-");
    expect(s).toContain("syncTipoMovimiento();");
    expect(s).not.toContain('id="mov-monto" data-campo="monto_centavos" type="number"');
  });

  it("vencimientos expone selector #venc-categoria con default gasto_operativo y categorías válidas", () => {
    const s = leer("src/pages/panel/caja.astro");
    expect(s).toContain('id="venc-categoria"');
    expect(s).toContain('<option value="gasto_operativo" selected>');
    expect(s).toContain("categoria_id: categoriaId");
    const match = s.match(/<select[^>]*id="venc-categoria"[^>]*>([\s\S]*?)<\/select>/);
    expect(match).not.toBeNull();
    const values = [...(match?.[1] ?? "").matchAll(/<option\s+value="([^"]+)"/g)]
      .map((m) => m[1])
      .filter((v): v is string => typeof v === "string");
    expect(values.length).toBeGreaterThanOrEqual(10);
    for (const v of values) {
      expect(es_categoria_caja(v), `opción ${v} en #venc-categoria debe ser válida`).toBe(true);
    }
  });
});
