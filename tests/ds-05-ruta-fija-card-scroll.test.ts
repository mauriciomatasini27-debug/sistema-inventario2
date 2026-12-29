import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("DS05-S2: ruta fija (100dvh), CardScroll y piloto /panel/productos", () => {
  it("define CardScroll.astro con 3 zonas, fade fijo fuera del scroller y sin colores hardcodeados", () => {
    const src = leer("src/components/ui/CardScroll.astro");
    expect(src).toContain("card-scroll__cabecera");
    expect(src).toContain("card-scroll__cuerpo-wrap");
    expect(src).toContain("card-scroll__cuerpo");
    expect(src).toContain("card-scroll__pie");
    expect(src).toContain("card-scroll--virtualizado");
    expect(src).toContain('class="card-scroll__fade" aria-hidden="true"');
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("define .ruta-fija, .card-scroll, despeje FABs, escape WCAG max-height: 600px y modo dual en panel-primitivas.css", () => {
    const css = leer("src/styles/panel-primitivas.css");
    expect(css).toContain(".panel-shell.ruta-fija");
    expect(css).toContain("height: 100dvh;");
    expect(css).toContain("overflow: hidden;");
    expect(css).toContain("@media (max-height: 600px)");
    expect(css).toContain("@media (min-width: 900px) and (max-height: 600px)");
    expect(css).toContain(".ruta-fija .barra-busqueda-filtros");
    expect(css).toContain("position: static;");
    expect(css).toContain("backdrop-filter: none;");
    expect(css).toContain("flex-wrap: wrap;");
    expect(css).toContain(":has([data-busqueda-limpiar]:not([hidden]))");
    expect(css).toContain("@supports not selector(:has(*))");
    expect(css).toContain(".panel-shell .card.card-scroll");
    expect(css).toContain(".card-scroll__cuerpo-wrap");
    expect(css).toContain("background: linear-gradient(to top, var(--tema-superficie), transparent);");
    expect(css).toContain("pointer-events: none;");
    expect(css).not.toContain("--tema-borde:");
    expect(css).not.toContain("var(--tema-borde)");
  });

  it("expone rutaFija en PanelShell, enCardScroll + .tnum + aria-atomic en BarraBusquedaFiltros y debounce en barra-busqueda", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    expect(shell).toContain("rutaFija?: boolean | undefined;");
    expect(shell).toContain('"ruta-fija": rutaFija');

    const barra = leer("src/components/ui/BarraBusquedaFiltros.astro");
    expect(barra).toContain("enCardScroll?: boolean | undefined;");
    expect(barra).toContain('"barra-busqueda-filtros--fija": enCardScroll');
    expect(barra).toContain('class="barra-busqueda-contador tnum"');
    expect(barra).toContain('aria-atomic="true"');

    const lib = leer("src/lib/barra-busqueda.ts");
    expect(lib).toContain("debounceContadorMs");
    expect(lib).toContain("clearTimeout(timerContador)");
  });

  it("usa Scroller único accesible en TablaCatalogo.tsx sin romper DS-S15 ni exactOptionalPropertyTypes", () => {
    const tabla = leer("src/components/panel/TablaCatalogo.tsx");
    expect(tabla).toContain("enCardScroll?: boolean | undefined;");
    expect(tabla).toContain("useWindowScroll={!enCardScroll}");
    expect(tabla).toContain("ScrollerCatalogo");
    expect(tabla).toContain('role="group"');
    expect(tabla).toContain("tabla-catalogo-scroll--card");
    expect(tabla).toContain("[data-virtuoso-scroller]");
    expect(tabla).toContain(".tabla-catalogo .codigo-inline-input { font-size: 1rem; }");
    expect(tabla).toContain('{...(enCardScroll ? { style: { height: "100%" } } : {})}');
    const estilos = tabla.slice(tabla.indexOf("<style>"));
    expect(estilos).not.toMatch(/transition:\s*(?!none)/);
    expect(estilos).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("usa scroll natural con bandeja colapsable y tarjetas móviles en /panel/productos", () => {
    const page = leer("src/pages/panel/productos.astro");
    expect(page).toContain("const esCatalogoFijo = false;");
    expect(page).toContain("rutaFija={esCatalogoFijo}");
    expect(page).toContain("--barra-busqueda-top: 52px;");

    const catalogo = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(catalogo).toContain("<CardScroll");
    expect(catalogo).toContain("catalogo-card-libre");
    expect(catalogo).toContain("productos-bandeja-pendientes");
    expect(catalogo).toContain("registrarAccionIngreso");
    expect(catalogo).toContain('placeholder="Buscar nombre o código"');
    expect(catalogo).toContain("acciones-stock-chevron");
    expect(catalogo).toContain("Lotes por vencimiento");
    expect(catalogo).toContain("prefers-reduced-motion: reduce");
    expect(catalogo).toContain("actualizarContadorCatalogo");
    expect(catalogo).not.toMatch(/\border:\s*[12]\b/);
  });
});
