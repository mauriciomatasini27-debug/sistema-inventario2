import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const leer = (p: string): string => readFileSync(join(process.cwd(), p), "utf8");

describe("PR 4: /venta Copy-on-Scan, chips 0ms solo dueño, escaneo continuo y Aplicar sugerido", () => {
  it("venta.astro implementa Copy-on-Scan, respeta data-crear-productos y saca el default 15000", () => {
    const s = leer("src/pages/venta.astro");
    expect(s).toContain("res.sugerenciaMaestro");
    expect(s).toContain('id="alta-maestro-aviso"');
    expect(s).toContain("document.body.dataset.crearProductos");
    expect(s).toContain("puedeCrearProductosEnVenta");
    expect(s).not.toContain("VENTA_WORST.precioCentavos : 15000");
  });

  it("venta.astro expone chips sin retiro y con retiro lado a lado en 0ms solo para dueño (PRECIOS-01-T6)", () => {
    const s = leer("src/pages/venta.astro");
    expect(s).toContain('const esDuenoVenta = navRol.rol === "dueno";');
    expect(s).toContain("{esDuenoVenta && (");
    expect(s).toContain('id="alta-sugeridos"');
    expect(s).toContain('id="chip-sugerido-sin-retiro"');
    expect(s).toContain('id="chip-sugerido-con-retiro"');
    expect(s).toContain("recomendarPrecio");
    expect(s).toContain("catalogo?.recomendacion");
  });

  it("venta.astro refresca localStorage online con agregarProvisorio, evita JSON crudo y agrega chips de medio + escaneo continuo", () => {
    const s = leer("src/pages/venta.astro");
    expect(s).toContain('id="visor-camara-continuo"');
    expect(s).toContain("leerContinuo");
    expect(s).toContain('id="medios-chips"');
    expect(s).toContain("data-medio-chip");
    expect(s).not.toContain('estado(r.status + " " + txt)');
    expect(s).not.toContain("JSON.stringify(th)");
    const llamadas = s.match(/agregarProvisorio\(/g) ?? [];
    expect(llamadas.length).toBeGreaterThanOrEqual(3);
  });

  it("ProductosPrecios.astro agrega botón Aplicar sugerido con confirmación de dueño y PATCH /api/products", () => {
    const s = leer("src/pages/panel/_secciones/ProductosPrecios.astro");
    expect(s).toContain("<th>Acciones</th>");
    expect(s).toContain("rec-aplicar");
    expect(s).toContain("Aplicar precio sugerido");
    expect(s).toContain('"/api/products?sku="');
    expect(s).toContain('method: "PATCH"');
    expect(s).toContain("confirmar({");
  });
});
