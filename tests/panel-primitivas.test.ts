import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const leer = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");

describe("panel-primitivas: guardrails de CSS, tokens y accesibilidad", () => {
  it("no modifica tokens-papel.css ni la paleta base de tema.css", () => {
    const tokens = leer("src/styles/tokens-papel.css");
    const tema = leer("src/styles/tema.css");
    expect(tokens).toContain("--color-canvas: #f7f5f2;");
    expect(tema).toContain("--tema-fondo: var(--color-canvas);");
  });

  it("panel-primitivas.css no contiene hex ni rgb hardcodeado", () => {
    const css = leer("src/styles/panel-primitivas.css");
    const sinVars = css.replace(/var\([^)]*\)/g, "");
    expect(sinVars).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(sinVars).not.toMatch(/\brgba?\s*\(/i);
  });

  it("limita backdrop-filter blur(10px) saturate(1.2) a <900px con fallback opaco y reduced-transparency", () => {
    const css = leer("src/styles/panel-primitivas.css");
    expect(css).toContain("backdrop-filter: blur(10px) saturate(1.2)");
    expect(css).toContain("@media (max-width: 899px)");
    expect(css).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(css).toContain("@media (min-width: 900px)");
    expect(css).toContain("backdrop-filter: none");
  });

  it("garantiza áreas táctiles >= 44px, transiciones <= 120ms y cero desborde horizontal", () => {
    const css = leer("src/styles/panel-primitivas.css");
    expect(css).toContain("min-height: 44px");
    expect(css).toContain("min-width: 44px");
    expect(css).toContain("120ms");
    expect(css).not.toMatch(/\b(1[3-9]\d|[2-9]\d\d|\d{4,})ms\b/);
    expect(css).toContain("overflow-x: auto");
    expect(css).toContain("overflow-wrap: anywhere");
  });

  it("tema.css define --tema-sobre-acento en claro y oscuro para mantener contraste AA", () => {
    const tema = leer("src/styles/tema.css");
    expect(tema).toContain("--tema-sobre-acento: var(--color-star-white);");
    expect(tema).toContain("--tema-sobre-acento: var(--color-void);");
  });

  it("PanelShell excluye .barra-busqueda-input, .barra-busqueda-btn y .kpi-item en claro y oscuro", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    expect(shell).toContain(".panel-shell input:not(.barra-busqueda-input)");
    expect(shell).toContain(":not(.barra-busqueda-btn):not(.kpi-item)");
    expect(shell).toContain(":not(.fila-inset):not(.kpi-item)");
  });

  it("las cinco primitivas anti-scroll nuevas existen en src/components/ui/ y helpers en src/lib/", () => {
    for (const rel of [
      "src/components/ui/BarraBusquedaFiltros.astro",
      "src/components/ui/FilaEntidad.astro",
      "src/components/ui/FilaEntidad.tsx",
      "src/components/ui/BarraKpiInteractiva.astro",
      "src/components/ui/BarraKpiInteractiva.tsx",
      "src/components/ui/HojaFlujoConfirmar.astro",
      "src/components/ui/MarcoListaAcotada.astro",
      "src/lib/barra-busqueda.ts",
      "src/lib/barra-kpi.ts",
      "src/lib/fila-entidad.ts",
    ]) {
      expect(leer(rel).length, rel).toBeGreaterThan(0);
    }
  });
});
