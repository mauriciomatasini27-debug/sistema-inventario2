import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { redireccionLegacy } from "../src/lib/panel-rutas.js";
import { accesoSuperficie } from "../src/lib/panel-upsell.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-603: /panel/bot canónico", () => {
  it("usa Segmented Control Configuración · Historial y monta las dos secciones", () => {
    const pagina = leer("src/pages/panel/bot/index.astro");
    expect(pagina).toContain("<SegmentedControl");
    expect(pagina).toContain("Configuración");
    expect(pagina).toContain("Historial");
    expect(pagina).toContain("<BotConfig");
    expect(pagina).toContain("<BotHistorial");
    expect(pagina).toContain('seccion === "historial"');
  });

  it("mantiene el gate completo de plan bot_consulta con UpsellPantalla", () => {
    const pagina = leer("src/pages/panel/bot/index.astro");
    expect(pagina).toContain('<UpsellPantalla superficie="bot">');
    expect(pagina).toContain("</UpsellPantalla>");
    const config = leer("src/pages/panel/_secciones/BotConfig.astro");
    expect(config).toContain("BotModulosCard");

    const emp = accesoSuperficie({ superficie: "bot", planId: null, rol: "empleado" });
    expect(emp.tipo).toBe("upsell");
    if (emp.tipo === "upsell") expect(emp.pantalla.cta).toBe("pedile_al_dueno");

    const dueno = accesoSuperficie({ superficie: "bot", planId: null, rol: "dueno" });
    expect(dueno.tipo).toBe("upsell");
    if (dueno.tipo === "upsell") expect(dueno.pantalla.cta).toBe("ver_planes");
  });

  it("las rutas viejas de bot redirigen 302 no-store preservando query", () => {
    for (const [ruta, seccion] of [
      ["/panel/bot/config", "configuracion"],
      ["/panel/bot/historial", "historial"],
    ] as const) {
      const res = redireccionLegacy(new URL(`http://x${ruta}?foo=1`, "http://x"));
      expect(res?.status).toBe(302);
      expect(res?.headers.get("Cache-Control")).toBe("no-store");
      const location = new URL(res?.headers.get("Location") ?? "", "http://x");
      expect(location.pathname).toBe("/panel/bot");
      expect(location.searchParams.get("seccion")).toBe(seccion);
      expect(location.searchParams.get("foo")).toBe("1");
    }
    expect(leer("src/pages/panel/bot/config.astro")).toContain("redireccionLegacy(Astro.url)");
    expect(leer("src/pages/panel/bot/historial.astro")).toContain("redireccionLegacy(Astro.url)");
  });
});
