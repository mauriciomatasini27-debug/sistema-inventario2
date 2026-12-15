import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const HEX = /#[0-9a-fA-F]{3,8}\b/;
const RGB = /\brgba?\s*\(/i;

function walk(rel: string): string[] {
  const salida: string[] = [];
  for (const entrada of readdirSync(join(RAIZ, rel), { withFileTypes: true })) {
    const hijo = `${rel}/${entrada.name}`;
    if (entrada.isDirectory()) salida.push(...walk(hijo));
    else if (entrada.name.endsWith(".astro")) salida.push(hijo);
  }
  return salida;
}

const OBJETIVO = [...walk("src/components/panel"), ...walk("src/pages/panel")];

describe("panel: colores siempre por token de Tema Papel", () => {
  it("hay componentes y pantallas que revisar", () => {
    expect(OBJETIVO.length).toBeGreaterThan(0);
  });

  it("ningún componente ni pantalla del panel tiene hex o rgb hardcodeado", () => {
    for (const f of OBJETIVO) {
      const sinVars = readFileSync(join(RAIZ, f), "utf8").replace(/var\([^)]*\)/g, "");
      expect(sinVars, f).not.toMatch(HEX);
      expect(sinVars, f).not.toMatch(RGB);
    }
  });

});

describe("panel: los tokens --color-* existen donde se usan", () => {
  const leer = (f: string) => readFileSync(join(RAIZ, f), "utf8");
  const tokens = (css: string) =>
    Object.fromEntries([...css.matchAll(/(--color-[\w-]+):\s*(#[0-9a-fA-F]{6});/g)].map((m) => [m[1], m[2]]));

  it("tokens-papel.css es espejo exacto del @theme de global.css", () => {
    const global = leer("src/styles/global.css");
    const theme = global.slice(global.indexOf("@theme {"), global.indexOf("}", global.indexOf("@theme {")));
    expect(tokens(leer("src/styles/tokens-papel.css"))).toEqual(tokens(theme));
  });

  it("/panel delega el chrome al shell y el shell apunta la paleta a tokens", () => {
    const panel = leer("src/pages/panel.astro");
    const shell = leer("src/components/panel/PanelShell.astro");
    expect(panel).toContain("PanelShell");
    expect(shell).toContain('import "../../styles/global.css"');
    expect(shell).toContain("--muted: var(--tema-texto-suave)");
    expect(shell).toContain("var(--color-void)");
    expect(panel).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("el tablero: chrome con tokens --tema-*; piel B void/charcoal/mid solo en oscuro; sin --mo-", () => {
    const nav = leer("src/components/panel/NavTablero.astro");
    const shell = leer("src/components/panel/PanelShell.astro");
    const temaChrome = ["var(--tema-texto)", "var(--tema-fondo)", "var(--tema-superficie)", "var(--tema-linea)"];
    for (const token of temaChrome) {
      expect(nav, `nav ${token}`).toContain(token);
    }
    expect(nav, "nav sin void/charcoal/mid fijos").not.toMatch(/var\(--color-(?:void|charcoal|mid)\)/);
    expect(shell).toContain(':root[data-tema="oscuro"] .tablero.panel-shell');
    expect(shell).toMatch(/body\s*\{[^}]*var\(--tema-fondo\)/);
    const pielB = shell.slice(shell.indexOf(':root[data-tema="oscuro"] .tablero.panel-shell'));
    const bTres = ["var(--color-void)", "var(--color-charcoal)", "var(--color-mid)"];
    for (const token of bTres) {
      expect(pielB, `piel B oscura ${token}`).toContain(token);
    }
    expect(nav).not.toContain("--mo-");
    expect(shell).not.toContain("--mo-");
  });
});

describe("panel: guardrails mecánicos de UI y accesibilidad", () => {
  const leer = (f: string) => readFileSync(join(RAIZ, f), "utf8");

  it("PanelShell en modo oscuro mantiene --tema-enfasis en ember-ambar (AA 7.89:1)", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    const oscuro = shell.slice(shell.indexOf(':root[data-tema="oscuro"] .tablero.panel-shell'));
    expect(oscuro).toMatch(/--tema-enfasis:\s*var\(--color-ember-ambar\)/);
    expect(oscuro).not.toMatch(/--tema-enfasis:\s*var\(--color-star-glow\)/);
  });

  it("toda pantalla del panel con <PanelShell> declara titulo para <title> (WCAG 2.4.2)", () => {
    for (const f of walk("src/pages/panel")) {
      const src = leer(f);
      for (const m of src.matchAll(/<PanelShell\b[^>]*>/g)) {
        expect(m[0], `${f} debe pasar titulo="..." a <PanelShell>`).toMatch(/\btitulo=/);
      }
    }
  });

  it("todo botón de overflow de solo símbolos (···) declara aria-label", () => {
    for (const f of OBJETIVO) {
      const src = leer(f);
      for (const m of src.matchAll(/<button\b[^>]*>\s*···\s*<\/button>/g)) {
        expect(m[0], `${f} botón ··· sin aria-label`).toMatch(/\baria-label=/);
      }
    }
  });
});
