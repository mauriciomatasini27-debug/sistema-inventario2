import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BARRA_TABLERO,
  ENTRADAS_MAS,
  hrefModulo,
  MODULOS_INDICE,
  pillsPanel,
  type ModuloPanel,
} from "../src/lib/panel-modulos.js";
import { REDIRECCIONES_LEGACY, RUTAS_CANONICAS } from "../src/lib/panel-rutas.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

const API_PERMITIDA =
  /^\/api\/(cash\/|products|lots|locations(?:\/|$)|stock\/|prices\/|suppliers|purchase-orders|supplier-invoices\/|credit\/|service-accounts|utility-bills\/|payment-orders(?:\/|$)|payees|email-drafts(?:\/|$)|email\/|analytics\/|alertas\/(destinatarios|historial|armar-pedido)|bot-modulos|plan\/|sync\/|whatsapp\/(vinculos|vincular-code|desvincular|historial)|tickets|returns|counts(?:\/|$|\?)|sales\/resumen|fiscal\/(wizard|settings|delegacion-confirmada|delegacion\/proveedor-completo|history|export|emitir|retry|comprobante)|invitations|integrations\/|onboarding\/estado)/;

function urlsFetch(src: string): string[] {
  return [...src.matchAll(/fetch\(\s*"([^"]+)"/g)]
    .map((m) => m[1])
    .filter((u): u is string => u !== undefined);
}

function archivoDeRuta(ruta: string): string | null {
  const limpia = ruta.split(/[?#]/)[0] ?? "";
  const rel = limpia === "/" ? "index" : limpia.replace(/^\//, "");
  const candidatos = [join("src", "pages", `${rel}.astro`), join("src", "pages", rel, "index.astro")];
  return candidatos.find((c) => existsSync(join(RAIZ, c))) ?? null;
}

describe("PANEL-604: las 10 rutas canónicas existen", () => {
  it("cada ruta canónica resuelve a una página .astro real", () => {
    for (const ruta of RUTAS_CANONICAS) {
      expect(archivoDeRuta(ruta), ruta).not.toBeNull();
    }
  });

  it("las pantallas canónicas usan el shell y una primitiva del rediseño", () => {
    for (const ruta of RUTAS_CANONICAS) {
      if (ruta === "/panel") continue;
      const archivo = archivoDeRuta(ruta);
      expect(archivo, ruta).not.toBeNull();
      const src = leer(archivo!);
      expect(src, archivo!).toContain("<PanelShell");
      expect(src, archivo!).toMatch(/TituloColapsable|SegmentedControl/);
    }
  });
});

describe("PANEL-604: las 18 rutas viejas redirigen vía la tabla, sin hardcodear destino", () => {
  it.each(REDIRECCIONES_LEGACY)("$desde → $destino", (regla) => {
    const archivo = archivoDeRuta(regla.desde);
    expect(archivo, regla.desde).not.toBeNull();
    const src = leer(archivo!);
    expect(src, archivo!).toContain("redireccionLegacy(Astro.url)");
    expect(src, archivo!).not.toContain("redireccionPanel");
    expect(src, archivo!).toContain("prerender = false");
  });

  it("/panel/pronto deja de ser placeholder y redirige a /panel", () => {
    const src = leer("src/pages/panel/pronto.astro");
    expect(src).toContain("redireccionLegacy(Astro.url)");
    expect(src).not.toContain("Pantalla en construcción");
  });
});

describe("PANEL-604: productores internos sin rutas viejas", () => {
  it("el índice, la barra y Más apuntan sólo a rutas canónicas", () => {
    const productores = [
      "src/lib/panel-modulos.ts",
      "src/lib/modo.ts",
      "src/modules/ia/reportes.ts",
      "src/modules/onboarding/wizard.ts",
      "src/modules/reportes-comercio/contexto.ts",
    ];
    const viejas = REDIRECCIONES_LEGACY.map((r) => r.desde);
    for (const archivo of productores) {
      const src = leer(archivo);
      for (const vieja of viejas) {
        expect(src, `${archivo} no debe contener ${vieja}`).not.toContain(`"${vieja}`);
      }
    }
  });

  it("todos los hrefs de la barra, pills y Más resuelven a una página real", () => {
    const modulos: ModuloPanel[] = [
      "caja",
      "stock",
      "precios",
      "proveedores",
      "consumos",
      "fiado",
      "devoluciones",
      "reportes",
    ];
    const hrefs = new Set<string>([
      ...BARRA_TABLERO.map((a) => a.href),
      ...pillsPanel("dashboard").map((p) => p.href),
      ...MODULOS_INDICE.map((m) => m.href),
      ...ENTRADAS_MAS.filter((e) => !e.dialogo).map((e) => e.href),
      ...modulos.map((m) => hrefModulo(m)),
    ]);
    const faltantes = [...hrefs].filter((h) => !h.startsWith("#") && archivoDeRuta(h) === null);
    expect(faltantes).toEqual([]);
  });

  it("la barra inferior usa Productos y no Stock", () => {
    expect(BARRA_TABLERO.map((a) => a.label)).toEqual(["Inicio", "Productos", "Caja", "Vender"]);
    expect(BARRA_TABLERO.map((a) => a.href)).toEqual(["/panel", "/panel/productos", "/panel/caja", "/venta"]);
  });
});

describe("PANEL-604: guardrails del shell", () => {
  it("tokens-papel.css y tema.css quedan intactos", () => {
    expect(leer("src/styles/tokens-papel.css")).toContain("--color-canvas: #f7f5f2;");
    expect(leer("src/styles/tema.css")).toContain("--tema-fondo: var(--color-canvas);");
  });

  it("el shell no vuelve al menú Más ni a PanelTopbar", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    expect(shell).not.toContain("PanelTopbar");
    expect(leer("src/components/panel/NavTablero.astro")).not.toContain("data-nav-mas");
    expect(existsSync(join(RAIZ, "src/components/panel/PanelTopbar.astro"))).toBe(false);
  });

  it("el catálogo conserva el scroll horizontal y el harness de mil filas", () => {
    expect(leer("src/components/panel/TablaCatalogo.tsx")).toContain("tabla-catalogo-scroll");
    expect(leer("src/pages/panel/_secciones/ProductosCatalogo.astro")).toContain("modoHarnessCatalogo");
  });

  it("ninguna pantalla ni sección del panel llama a endpoints fuera de la allowlist", () => {
    const seccionesDir = join(RAIZ, "src/pages/panel/_secciones");
    const secciones = readdirSync(seccionesDir)
      .filter((f) => f.endsWith(".astro"))
      .map((f) => `src/pages/panel/_secciones/${f}`);
    const paginas = RUTAS_CANONICAS.map((r) => archivoDeRuta(r)).filter((f): f is string => f !== null);
    for (const archivo of [...paginas, ...secciones]) {
      const urls = urlsFetch(leer(archivo)).filter((u) => u.startsWith("/api/"));
      expect(
        urls.filter((u) => !API_PERMITIDA.test(u)),
        archivo,
      ).toEqual([]);
    }
  });
});
