import { describe, expect, it } from "vitest";
import { evaluarAvancePr } from "../scripts/check-avance-pr-lib.mjs";

describe("check-avance-pr", () => {
  it("pasa en rama principal sin exigir avance", () => {
    expect(evaluarAvancePr({ archivos: ["src/a.ts"], principal: true }).ok).toBe(true);
  });

  it("pasa si la rama no toca src/", () => {
    expect(evaluarAvancePr({ archivos: ["docs/adr/0104.md", "tests/a.test.ts"], principal: false }).ok).toBe(true);
  });

  it("falla si la rama toca src/ sin tocar ningún avance en docs/roadmap/avances/", () => {
    const r = evaluarAvancePr({
      archivos: ["src/lib/foo.ts", "docs/roadmap/avances/README.md"],
      principal: false,
    });
    expect(r.ok).toBe(false);
    expect(r.motivo).toContain("docs/roadmap/avances/");
  });

  it("pasa si la rama toca src/ y actualiza un avance en docs/roadmap/avances/", () => {
    const r = evaluarAvancePr({
      archivos: ["src/lib/foo.ts", "docs/roadmap/avances/0104.md"],
      principal: false,
      avancesNuevos: ["docs/roadmap/avances/0104.md"],
    });
    expect(r.ok).toBe(true);
    expect(r.aviso).toBeUndefined();
  });

  it("avisa si la rama modifica un avance existente sin agregar uno nuevo (posible colisión de ID)", () => {
    const r = evaluarAvancePr({
      archivos: ["src/lib/foo.ts", "docs/roadmap/avances/P10-100.md"],
      principal: false,
      avancesNuevos: [],
    });
    expect(r.ok).toBe(true);
    expect(r.aviso).toContain("P10-100.md");
    expect(r.aviso).toContain("siguiente-numero");
  });
});
