import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { redireccionLegacy } from "../src/lib/panel-rutas.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-601: /panel/proveedores con Proveedores · Pagos", () => {
  it("usa Segmented Control y separa Proveedores de Pagos", () => {
    const pagina = leer("src/pages/panel/proveedores.astro");
    expect(pagina).toContain("<SegmentedControl");
    expect(pagina).toContain("Proveedores");
    expect(pagina).toContain("Pagos");
    expect(pagina).toContain("<ProveedoresListado");
    expect(pagina).toContain("<ProveedoresPagos");
    expect(pagina).toContain("esDueno");
  });

  it("conserva alta, cuenta corriente, pagos y órdenes", () => {
    const listado = leer("src/pages/panel/_secciones/ProveedoresListado.astro");
    const pagos = leer("src/pages/panel/_secciones/ProveedoresPagos.astro");
    expect(listado).toContain('id="prov-form"');
    expect(listado).toContain('id="cta-q"');
    expect(pagos).toContain('id="pagos-body"');
    expect(pagos).toContain('id="pago-form"');
    expect(pagos).toContain("data-dueno");
  });

  it("confirmar Ya pagué y cancelar quedan solo para Dueño", () => {
    const pagos = leer("src/pages/panel/_secciones/ProveedoresPagos.astro");
    expect(pagos).toContain('esDuenoActual && (o.estado === "preparada" || o.estado === "vencida")');
    expect(pagos).toContain("confirmar({");
  });

  it("/panel/pagos redirige 302 no-store a proveedores?seccion=pagos", () => {
    const res = redireccionLegacy(new URL("http://x/panel/pagos?foo=1", "http://x"));
    const location = new URL(res?.headers.get("Location") ?? "", "http://x");
    expect(res?.status).toBe(302);
    expect(res?.headers.get("Cache-Control")).toBe("no-store");
    expect(location.pathname).toBe("/panel/proveedores");
    expect(location.searchParams.get("seccion")).toBe("pagos");
    expect(location.searchParams.get("foo")).toBe("1");
  });
});
