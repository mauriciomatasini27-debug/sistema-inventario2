import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const fiado = readFileSync(join(RAIZ, "src/pages/panel/fiado.astro"), "utf8");

describe("PANEL-602: /panel/fiado con inset-grouped y hojas", () => {
  it("usa título colapsable, grupo inset y hoja de cobro", () => {
    expect(fiado).toContain("<TituloColapsable");
    expect(fiado).toContain("<GrupoInset");
    expect(fiado).toContain("<HojaModal");
    expect(fiado).toContain("conectarHojaModal");
    expect(fiado).toContain('id="hoja-cobro"');
  });

  it("conserva búsqueda predictiva, consulta por ID, mora y cobro", () => {
    for (const id of ["fiado-q", "fiado-opciones", "fiado-cartera", "fiado-cliente", "pago-form", "fiado-contexto-cobro"]) {
      expect(fiado, id).toContain(`id="${id}"`);
    }
  });
});
