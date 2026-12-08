import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { redireccionLegacy } from "../src/lib/panel-rutas.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

function redirect(ruta: string): { status: number; location: URL; cache: string | null } {
  const res = redireccionLegacy(new URL(`http://x${ruta}?foo=1`, "http://x"));
  return {
    status: res?.status ?? 0,
    location: new URL(res?.headers.get("Location") ?? "", "http://x"),
    cache: res?.headers.get("Cache-Control") ?? null,
  };
}

describe("PANEL-591: /panel/productos Catálogo e Importar stock", () => {
  it("la página canónica usa Segmented Control, Catálogo y el menú ···", () => {
    const pagina = leer("src/pages/panel/productos.astro");
    expect(pagina).toContain("<SegmentedControl");
    expect(pagina).toContain("<ProductosCatalogo");
    expect(pagina).toContain("<ProductosImportar");
    expect(pagina).toContain('accion === "importar"');
    expect(pagina).toContain("hoja-productos-acciones");
    expect(pagina).toContain("Importar stock");
  });

  it("el catálogo es virtualizado y conserva el harness ?data=mil|worst|empty|one", () => {
    const catalogo = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(catalogo).toContain("<TablaCatalogo");
    expect(catalogo).toContain("modoHarnessCatalogo");
    expect(catalogo).toContain("data-harness={harness}");
    expect(catalogo).toContain('id="card-catalogo"');
    expect(catalogo).toContain('id="lote-buscar"');
  });

  it("Importar stock mantiene su formulario y vista previa", () => {
    const importar = leer("src/pages/panel/_secciones/ProductosImportar.astro");
    expect(importar).toContain('id="form-importar"');
    expect(importar).toContain('id="preview-importar"');
    expect(importar).toContain('id="confirmar-importar"');
  });

  it("las rutas viejas de stock e importar redirigen preservando query", () => {
    const stock = redirect("/panel/stock");
    expect(stock.status).toBe(302);
    expect(stock.cache).toBe("no-store");
    expect(stock.location.pathname).toBe("/panel/productos");
    expect(stock.location.searchParams.get("seccion")).toBe("catalogo");
    expect(stock.location.searchParams.get("foo")).toBe("1");

    const importar = redirect("/panel/stock/importar");
    expect(importar.location.pathname).toBe("/panel/productos");
    expect(importar.location.searchParams.get("accion")).toBe("importar");
  });
});

describe("PANEL-592: Alertas dentro de /panel/productos", () => {
  it("ofrece las 3 sub-vistas con pills y upsell", () => {
    const pagina = leer("src/pages/panel/productos.astro");
    expect(pagina).toContain("pillsAlertas");
    expect(pagina).toContain("Umbrales");
    expect(pagina).toContain("Destinatarios");
    expect(pagina).toContain("Historial");
    expect(pagina).toContain("<AlertasUmbrales");
    expect(pagina).toContain("<AlertasDestinatarios");
    expect(pagina).toContain("<AlertasHistorial");
    for (const archivo of ["AlertasUmbrales", "AlertasDestinatarios", "AlertasHistorial"]) {
      expect(leer(`src/pages/panel/_secciones/${archivo}.astro`), archivo).toContain("UpsellPantalla");
    }
  });

  it("BannerSupresion apunta a Destinatarios canónico", () => {
    expect(leer("src/components/panel/BannerSupresion.astro")).toContain(
      "/panel/productos?seccion=alertas&sub=destinatarios",
    );
  });

  it("las 3 rutas viejas de alertas redirigen a su sub-vista", () => {
    for (const [ruta, sub] of [
      ["/panel/alertas/umbrales", "umbrales"],
      ["/panel/alertas/destinatarios", "destinatarios"],
      ["/panel/alertas/historial", "historial"],
    ] as const) {
      const r = redirect(ruta);
      expect(r.status).toBe(302);
      expect(r.cache).toBe("no-store");
      expect(r.location.pathname).toBe("/panel/productos");
      expect(r.location.searchParams.get("seccion")).toBe("alertas");
      expect(r.location.searchParams.get("sub")).toBe(sub);
      expect(r.location.searchParams.get("foo")).toBe("1");
    }
  });
});

describe("PANEL-593: Precios dentro de /panel/productos", () => {
  it("Precios es solo Dueño y el Empleado cae a Catálogo", () => {
    const pagina = leer("src/pages/panel/productos.astro");
    expect(pagina).toContain('esDueno && pedida === "precios"');
    expect(pagina).toContain("<ProductosPrecios");
    expect(pagina).toContain("<ProductosPreciosReglas");
  });

  it("Reglas conserva simulador, guardia beforeunload y hoja large con RECALCULAR", () => {
    const reglas = leer("src/pages/panel/_secciones/ProductosPreciosReglas.astro");
    expect(reglas).toContain("Probalo en vivo");
    expect(reglas).toContain('id="ejemplo-costo"');
    expect(reglas).toContain("beforeunload");
    expect(reglas).toContain("Guardar y ver impacto");
    expect(reglas).toContain('<HojaModal id="hoja-recalculo" detent="large"');
    expect(reglas).toContain('nombreRequerido: "RECALCULAR"');
  });

  it("las rutas viejas de precios y configuración redirigen", () => {
    const precios = redirect("/panel/precios");
    expect(precios.location.pathname).toBe("/panel/productos");
    expect(precios.location.searchParams.get("seccion")).toBe("precios");
    expect(precios.location.searchParams.get("sub")).toBe("lista");

    const config = redirect("/panel/configuracion");
    expect(config.location.pathname).toBe("/panel/productos");
    expect(config.location.searchParams.get("seccion")).toBe("precios");
    expect(config.location.searchParams.get("sub")).toBe("reglas");
  });
});

describe("DS-S23-F10: pulido visual 360px en Alertas", () => {
  it("umbrales apila campos masivos en 360px, contiene tabla y usa tnum", () => {
    const umbrales = leer("src/pages/panel/_secciones/AlertasUmbrales.astro");
    expect(umbrales).toContain("umb-masivo-fila");
    expect(umbrales).toContain("flex: 1 1 200px");
    expect(umbrales).toContain("min-height: 44px");
    expect(umbrales).toContain("tnum");
    expect(umbrales).not.toContain("umb-dest");
  });

  it("destinatarios e historial contienen tablas, áreas táctiles >= 44px y tnum", () => {
    const dest = leer("src/pages/panel/_secciones/AlertasDestinatarios.astro");
    expect(dest).toContain("min-height: 44px");
    expect(dest).toContain("tnum");
    expect(dest).not.toContain("dest-volver");

    const hist = leer("src/pages/panel/_secciones/AlertasHistorial.astro");
    expect(hist).toContain("tabla-scroll");
    expect(hist).toContain("overflow-x: auto");
    expect(hist).toContain("min-height: 44px");
    expect(hist).toContain("tnum");
  });
});
