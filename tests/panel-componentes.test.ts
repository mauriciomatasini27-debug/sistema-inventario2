import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BARRA_TABLERO, pillsPanel } from "../src/lib/panel-modulos.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-604: shell e Inicio del rediseño", () => {
  it("Inicio compone las Tarjetas de acceso y no bloques legacy", () => {
    const panel = leer("src/pages/panel.astro");
    for (const nombre of ["PanelShell", "BienvenidaDialog", "tarjetas-acceso"]) {
      expect(panel, nombre).toContain(nombre);
    }
    for (const legacy of [
      "KpiStrip",
      "UpsellCard",
      "ShiftTimeline",
      "MovementsTable",
      "HeatCard",
      "SalesChart",
      "MixDonut",
      "StockCard",
      "BotCard",
    ]) {
      expect(panel, legacy).not.toContain(legacy);
    }
    expect(panel).not.toContain("/panel/clientes");
  });

  it("la barra enlaza Inicio, Productos, Caja y Vender, con destino táctil", () => {
    const nav = leer("src/components/panel/NavTablero.astro");
    expect(nav).toContain("href={a.href}");
    expect(nav).toContain("min-height: 44px");
    expect(nav).toContain("min-width: 44px");
    expect(nav).toContain("safe-area-inset-bottom");
    expect(nav).toMatch(/prefers-reduced-motion:\s*no-preference/);
    const hrefs = pillsPanel("dashboard").map((p) => p.href);
    expect(hrefs).toContain("/panel");
    expect(hrefs).toContain("/venta");
    expect(hrefs).toContain("/panel/productos");
    expect(hrefs).toContain("/panel/caja");
    expect(BARRA_TABLERO.map((a) => a.href)).toEqual([
      "/panel",
      "/panel/productos",
      "/panel/caja",
      "/venta",
    ]);
  });

  it("Inicio delega el resumen en iniciarCargaInicio y Modo conserva su respaldo", () => {
    const re = /fetch\("\/api\/sales\/resumen"\)/g;
    expect(leer("src/pages/panel.astro")).toContain("iniciarCargaInicio");
    const modo = leer("src/components/panel/Modo.astro");
    expect([...modo.matchAll(re)].length).toBe(1);
    const guarda = modo.indexOf('getElementById("aviso-stock")');
    const pedido = modo.indexOf('fetch("/api/sales/resumen")');
    expect(modo.slice(guarda, pedido)).toContain("else");
  });

  it("el panel aplica movimiento opt-in con prefers-reduced-motion: no-preference", () => {
    const nav = leer("src/components/panel/NavTablero.astro");
    expect(nav).toMatch(/prefers-reduced-motion:\s*no-preference/);
    const global = leer("src/styles/global.css");
    expect(global).toMatch(/prefers-reduced-motion:\s*reduce/);
    expect(global).toContain("animation: none !important");
  });
});
