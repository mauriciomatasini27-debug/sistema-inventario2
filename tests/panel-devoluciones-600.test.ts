import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const dev = readFileSync(join(RAIZ, "src/pages/panel/devoluciones.astro"), "utf8");

describe("PANEL-600: /panel/devoluciones con inset-grouped y confirmación en diálogo", () => {
  it("usa título colapsable y grupo inset conservando búsqueda, selección y motivos", () => {
    expect(dev).toContain("<TituloColapsable");
    expect(dev).toContain("<GrupoInset");
    for (const id of ["dev-numero", "dev-buscar", "dev-lineas", "dev-motivo", "dev-motivos", "dev-enviar"]) {
      expect(dev, id).toContain(`id="${id}"`);
    }
  });

  it("mantiene la confirmación en el diálogo compartido y los estados de error", () => {
    expect(dev).toContain("confirmar(");
    expect(dev).toContain("aria-invalid");
    expect(dev).toContain("aria-disabled");
    expect(readFileSync(join(RAIZ, "src/lib/devolucion-borrador.ts"), "utf8")).toContain("numero_devolucion");
  });
});
