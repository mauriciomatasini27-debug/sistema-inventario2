import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-589: shell sin PanelTopbar ni menú Más", () => {
  it("PanelShell no monta PanelTopbar y elimina PanelTopbar.astro", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    expect(shell).not.toContain("PanelTopbar");
    expect(existsSync(join(RAIZ, "src/components/panel/PanelTopbar.astro"))).toBe(false);
  });

  it("NavTablero usa un único <nav> con los 4 accesos, ícono fill en activo, aria-current y sin Más", () => {
    const nav = leer("src/components/panel/NavTablero.astro");
    expect((nav.match(/<nav\b/g) ?? []).length).toBe(1);
    expect(nav).toContain("BARRA_TABLERO");
    expect(nav).not.toContain("data-nav-mas");
    expect(nav).not.toContain("gruposMasVisibles");
    expect(nav).toContain('aria-current={a.activo === activo ? "page" : undefined}');
    expect(nav).toContain('peso={a.activo === activo ? "fill" : "regular"}');
    expect(nav).toContain("safe-area-inset-bottom");
  });

  it("NavTablero aplica blur(10px) saturate(1.2) solo < 900px con fallback opaco y prefers-reduced-transparency", () => {
    const nav = leer("src/components/panel/NavTablero.astro");
    expect(nav).toContain("backdrop-filter: blur(10px) saturate(1.2)");
    expect(nav).toContain("@supports");
    expect(nav).toContain("prefers-reduced-transparency: reduce");
    expect(nav).toContain("@media (min-width: 900px)");
    expect(nav).toContain("240px");
    expect(nav).toContain("backdrop-filter: none");
  });

  it("en >= 900px el mismo <nav> incluye Comercio, PanelBuscar Ctrl+K y Perfil y tema al pie", () => {
    const nav = leer("src/components/panel/NavTablero.astro");
    expect(nav).toContain("<PanelBuscar");
    expect(nav).toContain("data-panel-avatar");
    expect(nav).toContain("Perfil y tema");
  });
});

describe("PANEL-589: Perfil y tema en HojaModal (mobile) y popover (desktop)", () => {
  it("PanelCuentaMenu usa HojaModal (<dialog>), con popover >= 900px y cero blur", () => {
    const cuenta = leer("src/components/panel/PanelCuentaMenu.astro");
    expect(cuenta).toContain("<HojaModal");
    expect(cuenta).toContain("conectarHojaModal");
    expect(cuenta).toContain("@media (min-width: 900px)");
    expect(cuenta).toContain("data-tema-toggle");
    expect(cuenta).toContain("data-modo-discreto-switch");
    expect(cuenta).not.toMatch(/backdrop-filter:\s*blur/);
  });
});

describe("PANEL-589: Modo FAB unifica Asistente IA y Problemas y sugerencias", () => {
  it("PanelShell monta Modo variante='fab' y AsistenteDrawer ocultando trigger inline", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    expect(shell).toContain('<Modo variante="fab"');
    expect(shell).toContain("<AsistenteDrawer ocultarTrigger");
    expect(leer("src/pages/panel.astro")).not.toContain("<AsistenteDrawer");
  });

  it("Modo FAB es quieto en reposo, sin blur, en esquina inferior derecha y abre HojaModal", () => {
    const modo = leer("src/components/panel/Modo.astro");
    expect(modo).toContain("modo--fab");
    expect(modo).toContain("view-transition-name: panel-modo-fab");
    expect(modo).toContain("backdrop-filter: none");
    expect(modo).toContain("<HojaModal");
    expect(modo).toContain("data-modo-asistente");
    expect(modo).toContain("data-abrir-reportes-comercio");
    expect(modo).toContain("Asistente IA");
    expect(modo).toContain("Problemas y sugerencias");
  });
});

describe("PANEL-589: presupuesto de movimiento y @view-transition", () => {
  it("PanelShell elimina el kill-switch global de prefers-reduced-motion: reduce y agrupa :hover bajo puntero fino", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    expect(shell).not.toContain("animation: none !important");
    expect(shell).not.toContain("transition: none !important");
    expect(shell).toContain("@media (hover: hover) and (pointer: fine)");
    const sinMediaHover = shell.replace(/@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)\s*\{[\s\S]*?\n\s*\}/g, "");
    expect(sinMediaHover).not.toMatch(/:hover\b/);
  });

  it("navegacion.css fija @view-transition a 150ms y conserva view-transition-name en panel-nav y panel-modo-fab", () => {
    const navCss = leer("src/styles/navegacion.css");
    expect(navCss).toContain("@view-transition");
    expect(navCss).toContain("150ms");
    expect(leer("src/components/panel/NavTablero.astro")).toContain("view-transition-name: panel-nav");
    expect(leer("src/components/panel/Modo.astro")).toContain("view-transition-name: panel-modo-fab");
  });
});
