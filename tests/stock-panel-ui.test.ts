import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const leer = (p: string): string => readFileSync(p, "utf8");

describe("STOCK-R8: contrato visual del catálogo simplificado", () => {
  it("la tabla de stock arma las columnas acordadas según el rol", () => {
    const tabla = leer("src/components/panel/TablaCatalogo.tsx");
    expect(tabla).toContain("columnasCatalogo(columnas, rol)");
    expect(tabla).toContain("etiquetaColumna(columna)");
    expect(tabla).not.toContain('"A reponer"');
    expect(tabla).toContain("p.stock_disponible");
    expect(tabla).toContain("Sin mínimo cargado: la alerta usa rotación de 7 días");
  });

  it("/panel/stock pide el catálogo derivado y muestra el KPI correcto", () => {
    const stock = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(stock).toContain('url: "/api/products?panel=1"');
    expect(stock).toContain("<small>Bajo mínimo</small>");
    expect(stock).toContain("sin verificar");
    expect(stock).not.toContain("<small>Con stock mínimo</small>");
  });

  it("el campo de código es único y el conteo usa el rol efectivo", () => {
    const stock = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(stock).toContain('id="codigo-producto"');
    expect(stock).toContain("Registrar ingreso");
    expect(stock).toContain("Contar stock");
    expect(stock).toContain("Consultar lotes");
    expect(stock).not.toContain('rol: "dueno"');
    expect(stock).toContain("rolActual()");
    expect(stock).toContain("clavesIdempotencia");
  });

  it("el catálogo y la acción se acomodan por ancho de pantalla", () => {
    const stock = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(stock).toContain("panel-stock-layout");
    expect(stock).toContain(".panel-stock-catalogo { order: 2; min-width: 0; }");
    expect(stock).toContain(".panel-stock-accion { order: 1; min-width: 0; }");
    expect(stock).toContain("@media (min-width: 900px)");
  });

  it("usa grilla KPI L2 y mueve colas de precio y stock inicial a HojaModal large (ADR-0154)", () => {
    const stock = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(stock).toContain("<GrillaFunciones");
    expect(stock).toContain('id="productos-grilla-kpi"');
    expect(stock).toContain('etiquetaAria="Accesos rápidos de productos"');
    expect(stock).toContain("esDueno={esDueno}");
    expect(stock).toContain('fetch("/api/products/resumen"');
    expect(stock).toContain("hidratarPillsKpi");
    expect(stock).toContain("conectarHojaModal");
    expect(stock).toContain('<HojaModal id="hoja-precio-pendiente" detent="large"');
    expect(stock).toContain('<HojaModal id="hoja-stock-inicial" detent="large"');
    expect(stock).not.toContain('id="cola-cabecera"');
    expect(stock).toContain("derivarProximaAccion");
    expect(stock).toContain('id="aviso-minimo"');
  });

  it("muestra aviso de costo en 0 y oculta motivo de conteo al Empleado", () => {
    const stock = leer("src/pages/panel/_secciones/ProductosCatalogo.astro");
    expect(stock).toContain("avisoCostoCero");
    expect(stock).toContain('id="conteo-motivo-wrap"');
    expect(stock).toContain('rolActual() === "empleado"');
    expect(stock).toContain("mensajeResultadoConteo");
  });
});
