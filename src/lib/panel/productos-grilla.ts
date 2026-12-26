import {
  resolverTonoKpi,
  type EstadoPillKpi,
  type FuncionKpiCard,
} from "./grilla-funciones.js";

export interface ResumenProductosHttp {
  readonly total_productos: number;
  readonly precios_pendientes: number;
  readonly stock_inicial_pendiente: number;
  readonly alertas_stock_bajo: number;
}

export function crearFuncionesProductos(): FuncionKpiCard[] {
  return [
    {
      id: "precios-pendientes",
      domId: "kpi-precios-pendientes",
      titulo: "Precios pendientes",
      valorInicial: "—",
      tonoInicial: "neutro",
      icono: "tag",
      accionModalId: "hoja-precio-pendiente",
      accionModalDetent: "large",
      cargando: true,
      ocultoInicial: true,
      soloDueno: true,
    },
    {
      id: "stock-inicial",
      domId: "kpi-stock-inicial",
      titulo: "Stock inicial",
      valorInicial: "—",
      tonoInicial: "neutro",
      icono: "package",
      accionModalId: "hoja-stock-inicial",
      accionModalDetent: "large",
      cargando: true,
      ocultoInicial: true,
      soloDueno: true,
    },
    {
      id: "alertas-stock",
      domId: "kpi-alertas-stock",
      titulo: "Alertas de stock",
      valorInicial: "—",
      tonoInicial: "neutro",
      icono: "warning-circle",
      href: "/panel/productos?seccion=alertas",
      cargando: true,
    },
    {
      id: "ingreso-rapido",
      domId: "kpi-ingreso-rapido",
      titulo: "Ingreso rápido",
      valorInicial: "Cargar",
      tonoInicial: "ok",
      icono: "plus-circle",
      esAccion: true,
    },
  ];
}

export function mapearResumenAEstadosKpi(
  resumen: ResumenProductosHttp,
  esDueno: boolean,
): EstadoPillKpi[] {
  const precios = Number.isFinite(resumen.precios_pendientes) ? Math.max(0, resumen.precios_pendientes) : 0;
  const stockInicial = Number.isFinite(resumen.stock_inicial_pendiente)
    ? Math.max(0, resumen.stock_inicial_pendiente)
    : 0;
  const alertas = Number.isFinite(resumen.alertas_stock_bajo) ? Math.max(0, resumen.alertas_stock_bajo) : 0;
  const total = Number.isFinite(resumen.total_productos) ? Math.max(0, resumen.total_productos) : 0;

  return [
    {
      id: "precios-pendientes",
      valor: precios > 0 ? `${precios} sin $` : "Al día",
      tono: resolverTonoKpi(precios, "aviso"),
      oculto: !esDueno || precios <= 0,
    },
    {
      id: "stock-inicial",
      valor: stockInicial > 0 ? `${stockInicial} sin stock` : "Al día",
      tono: resolverTonoKpi(stockInicial, "pendiente"),
      oculto: !esDueno || stockInicial <= 0,
    },
    {
      id: "alertas-stock",
      valor: alertas > 0 ? `${alertas} crítica${alertas === 1 ? "" : "s"}` : "Al día",
      tono: resolverTonoKpi(alertas, "peligro"),
      oculto: false,
    },
    {
      id: "ingreso-rapido",
      valor: total === 0 ? "Empezar" : "Cargar",
      tono: "ok",
      oculto: false,
    },
  ];
}

export function estadosKpiErrorProductos(esDueno: boolean): EstadoPillKpi[] {
  const estados: EstadoPillKpi[] = [
    { id: "precios-pendientes", oculto: true, error: true },
    { id: "stock-inicial", oculto: true, error: true },
    { id: "alertas-stock", oculto: false, error: true },
    { id: "ingreso-rapido", valor: "Cargar", tono: "ok", oculto: false },
  ];
  return estados.filter((item) => esDueno || (item.id !== "precios-pendientes" && item.id !== "stock-inicial"));
}
