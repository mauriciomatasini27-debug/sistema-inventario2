import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("P10-127: rollout anti-scroll en /panel/productos", () => {
  it("evita solapamiento sticky entre TituloColapsable y BarraBusquedaFiltros", () => {
    const productos = leer("src/pages/panel/productos.astro");
    expect(productos).toContain("--barra-busqueda-top: 52px;");
  });

  it("adopta BarraBusquedaFiltros y MarcoListaAcotada en Catálogo, Precios, Umbrales e Historial", () => {
    for (const archivo of [
      "src/pages/panel/_secciones/ProductosCatalogo.astro",
      "src/pages/panel/_secciones/ProductosPrecios.astro",
      "src/pages/panel/_secciones/AlertasUmbrales.astro",
      "src/pages/panel/_secciones/AlertasHistorial.astro",
    ]) {
      const src = leer(archivo);
      expect(src, archivo).toContain("<BarraBusquedaFiltros");
      expect(src, archivo).toContain("<MarcoListaAcotada");
      expect(src, archivo).toContain("busqueda:cambio");
      expect(src, archivo).toContain("pills:seleccion");
      expect(src, archivo).toContain('addEventListener("pagehide"');
      expect(src, archivo).toContain("min-height: 0;");
    }
  });

  it("adopta BarraKpiInteractiva y MarcoListaAcotada en Importar y Reglas con sincronización aria-pressed", () => {
    for (const archivo of [
      "src/pages/panel/_secciones/ProductosImportar.astro",
      "src/pages/panel/_secciones/ProductosPreciosReglas.astro",
    ]) {
      const src = leer(archivo);
      expect(src, archivo).toContain("<BarraKpiInteractiva");
      expect(src, archivo).toContain("<MarcoListaAcotada");
      expect(src, archivo).toContain("kpi:seleccion");
      expect(src, archivo).toContain("aria-pressed");
      expect(src, archivo).toContain("pagehide");
      expect(src, archivo).toContain("min-height: 0;");
    }
  });

  it("envuelve Destinatarios en MarcoListaAcotada con altura adaptable", () => {
    const dest = leer("src/pages/panel/_secciones/AlertasDestinatarios.astro");
    expect(dest).toContain("<MarcoListaAcotada");
    expect(dest).toContain("min-height: 0;");
  });

  it("corrige ReferenceError de impuestos y comisiones en ProductosPreciosReglas y usa :global(td)", () => {
    const reglas = leer("src/pages/panel/_secciones/ProductosPreciosReglas.astro");
    expect(reglas).toContain('const impuestos = $("config-impuestos");');
    expect(reglas).toContain('const comisiones = $("config-comisiones");');
    expect(reglas).toContain("if (impuestos) impuestos.disabled = offline;");
    expect(reglas).toContain("if (comisiones) comisiones.disabled = offline;");
    expect(reglas).toContain("#recalcular-filas :global(td)");
  });

  it("sincroniza catalogoCompleto al editar código y limpia filtros de umbrales si hay errores ocultos", () => {
    const catalogo = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(catalogo).toContain("catalogoCompleto = catalogoCompleto.map(");
    const umbrales = leer("src/pages/panel/_secciones/AlertasUmbrales.astro");
    expect(umbrales).toContain("limpiarFiltrosUmbrales");
  });

  it("elimina colores hex hardcodeados de ProductosPrecios.astro y conserva TablaCatalogo", () => {
    const precios = leer("src/pages/panel/_secciones/ProductosPrecios.astro");
    expect(precios).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(precios).toContain("<TablaCatalogo");
    expect(leer("src/pages/panel/_secciones/ProductosCatalogo.astro")).toContain("<TablaCatalogo");
  });
});
