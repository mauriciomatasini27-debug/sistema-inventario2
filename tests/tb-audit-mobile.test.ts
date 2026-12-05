import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("TB-AUDIT-MOBILE: hallazgos tablero B", () => {
  it("TablaCatalogo permite scroll horizontal del catálogo en móvil", () => {
    const tsx = leer("src/components/panel/TablaCatalogo.tsx");
    expect(tsx).toContain("tabla-catalogo-scroll");
    expect(tsx).toMatch(/tabla-catalogo--stock[\s\S]*min-width: 22rem/);
    expect(tsx).toContain("white-space: nowrap");
  });

  it("el shell nuevo no tiene menú Más y Problemas y sugerencias vive en Modo FAB", () => {
    const nav = leer("src/components/panel/NavTablero.astro");
    expect(nav).not.toContain("data-nav-mas");
    expect(leer("src/components/panel/Modo.astro")).toContain("Problemas y sugerencias");
  });

  it("/venta alinea vidrio-card a tokens de tema", () => {
    const venta = leer("src/pages/venta.astro");
    expect(venta).toContain("TB-TEMA-CLARO");
    expect(venta).toContain("background: var(--tema-superficie)");
    expect(venta).toContain(".tablero .vidrio-card");
    expect(venta).toContain(':root[data-tema="oscuro"] .tablero .vidrio-card');
  });
});
