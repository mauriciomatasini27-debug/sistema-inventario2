import { describe, expect, it } from "vitest";
import {
  REDIRECCIONES_LEGACY,
  RUTAS_CANONICAS,
  redireccionLegacy,
  redireccionPanel,
  reglaLegacy,
} from "../src/lib/panel-rutas.js";

const base = (ruta: string) => new URL(ruta, "http://localhost");

describe("PANEL-583: mapa de rutas canónicas", () => {
  it("declara exactamente 10 rutas canónicas", () => {
    expect(RUTAS_CANONICAS).toHaveLength(10);
    expect(new Set(RUTAS_CANONICAS).size).toBe(10);
  });

  it("declara las 18 redirecciones legacy sin duplicados y con destino canónico", () => {
    expect(REDIRECCIONES_LEGACY).toHaveLength(18);
    expect(new Set(REDIRECCIONES_LEGACY.map((r) => r.desde)).size).toBe(18);
    for (const regla of REDIRECCIONES_LEGACY) {
      expect(RUTAS_CANONICAS).toContain(regla.destino);
      expect(reglaLegacy(regla.desde)).toBe(regla);
    }
  });
});

describe("PANEL-583: redirecciones 302 no-store", () => {
  it.each(REDIRECCIONES_LEGACY)("$desde → $destino", (regla) => {
    const res = redireccionLegacy(base(regla.desde));
    expect(res).not.toBeNull();
    expect(res?.status).toBe(302);
    expect(res?.headers.get("Cache-Control")).toBe("no-store");
    const location = new URL(res?.headers.get("Location") ?? "", "http://localhost");
    expect(location.pathname).toBe(regla.destino);
    for (const [clave, valor] of Object.entries(regla.params ?? {})) {
      expect(location.searchParams.get(clave)).toBe(valor);
    }
  });

  it("preserva query params viejos sin romper los fijos", () => {
    const res = redireccionPanel(
      base("/panel/stock?q=yerba&seccion=vieja"),
      "/panel/productos",
      { seccion: "catalogo" },
    );
    const location = new URL(res.headers.get("Location") ?? "", "http://localhost");
    expect(location.pathname).toBe("/panel/productos");
    expect(location.searchParams.get("q")).toBe("yerba");
    expect(location.searchParams.get("seccion")).toBe("catalogo");
  });

  it("devuelve null para una ruta que no es legacy", () => {
    expect(redireccionLegacy(base("/panel/productos"))).toBeNull();
    expect(reglaLegacy("/panel/productos")).toBeUndefined();
  });
});
