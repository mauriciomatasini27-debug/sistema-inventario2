import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { redireccionLegacy } from "../src/lib/panel-rutas.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-599: /panel/reportes con Resumen · Ventas pendientes", () => {
  it("usa Segmented Control, segbar y separa Resumen de Pendientes", () => {
    const pagina = leer("src/pages/panel/reportes.astro");
    expect(pagina).toContain("<SegmentedControl");
    expect(pagina).toContain("Resumen");
    expect(pagina).toContain("Ventas pendientes");
    expect(pagina).toContain("<ReportesResumen");
    expect(pagina).toContain("<ReportesPendientes");
    expect(pagina).toContain("esDueno");
    expect(pagina).toContain("pendientes-contador");
  });

  it("Resumen conserva rotación y snapshots, agrega segbar y elimina la tabla duplicada de caja", () => {
    const resumen = leer("src/pages/panel/_secciones/ReportesResumen.astro");
    expect(resumen).toContain('id="segbar"');
    expect(resumen).toContain("pintarSegbar");
    expect(resumen).toContain("desde");
    expect(resumen).toContain("hasta");
    expect(resumen).toContain('id="snapshot-generar"');
    expect(resumen).not.toContain("historial-body");
    expect(resumen).not.toContain("Historial de caja");
  });

  it("Ventas pendientes conserva la lista y acciones", () => {
    const pendientes = leer("src/pages/panel/_secciones/ReportesPendientes.astro");
    expect(pendientes).toContain('id="lista-ventas"');
    expect(pendientes).toContain("/api/sync/no-aplicables");
  });

  it("/panel/ventas-pendientes redirige 302 no-store a reportes?seccion=pendientes", () => {
    const res = redireccionLegacy(new URL("http://x/panel/ventas-pendientes?foo=1", "http://x"));
    const location = new URL(res?.headers.get("Location") ?? "", "http://x");
    expect(res?.status).toBe(302);
    expect(res?.headers.get("Cache-Control")).toBe("no-store");
    expect(location.pathname).toBe("/panel/reportes");
    expect(location.searchParams.get("seccion")).toBe("pendientes");
    expect(location.searchParams.get("foo")).toBe("1");
  });
});
