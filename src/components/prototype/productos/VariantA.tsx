// PROTOTIPO Variante A — Clásica iOS: Título grande colapsable + Segmented Control
// + Buscador + Pills con contadores + Lista inset-grouped por categoría + Hoja inferior.
import { useEffect, useMemo, useRef, useState } from "react";
import { Icono } from "./IconosReact.js";
import {
  CATEGORIAS_ORDEN,
  esStockBajo,
  formatearPesosProto,
  proximoVencimiento,
  type AlertaHistorialProto,
  type DestinatarioAlertaProto,
  type ProductoProto,
  type ReglasPrecioProto,
} from "./datos.js";
import type { AccionProductoDetalle, FiltroEstadoProto } from "./HojasProto.js";
import {
  VistaAlertas,
  VistaPrecios,
  type SubAlertas,
  type SubPrecios,
} from "./SeccionesSecundarias.js";

export type SeccionProductos = "catalogo" | "alertas" | "precios";

export interface PropsVarianteProductos {
  rol: "dueno" | "empleado";
  seccion: SeccionProductos;
  subAlertas: SubAlertas;
  subPrecios: SubPrecios;
  productos: readonly ProductoProto[];
  destinatarios: readonly DestinatarioAlertaProto[];
  historial: readonly AlertaHistorialProto[];
  reglas: ReglasPrecioProto;
  alCambiarSeccion: (s: SeccionProductos) => void;
  alCambiarSubAlertas: (s: SubAlertas) => void;
  alCambiarSubPrecios: (s: SubPrecios) => void;
  alAbrirProducto: (p: ProductoProto, accion?: AccionProductoDetalle) => void;
  alAbrirAcciones: () => void;
  alAbrirNuevo: () => void;
  alAbrirEscaner: () => void;
  alAbrirImportar: () => void;
  alActualizarProducto: (sku: string, cambios: Partial<ProductoProto>, resumen: string) => void;
  alAlternarPausaDest: (id: string) => void;
  alAplicarAjusteMasivo: (pct: number) => void;
  alGuardarReglas: (r: ReglasPrecioProto) => void;
  alNotificar: (texto: string) => void;
}

export function VariantA(props: PropsVarianteProductos) {
  const {
    rol,
    seccion,
    subAlertas,
    subPrecios,
    productos,
    destinatarios,
    historial,
    reglas,
    alCambiarSeccion,
    alCambiarSubAlertas,
    alCambiarSubPrecios,
    alAbrirProducto,
    alAbrirAcciones,
    alAbrirNuevo,
    alAbrirEscaner,
    alAlternarPausaDest,
    alAplicarAjusteMasivo,
    alGuardarReglas,
    alNotificar,
  } = props;

  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState<FiltroEstadoProto>("todos");
  const [tituloCompacto, setTituloCompacto] = useState(false);
  const sentinelaRef = useRef<HTMLDivElement | null>(null);

  // Large Title iOS: barra compacta sticky controlada con IntersectionObserver (#572)
  useEffect(() => {
    const el = sentinelaRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        const e = entries[0];
        if (e) setTituloCompacto(!e.isIntersecting);
      },
      { threshold: 0 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const contadores = useMemo(() => {
    let bajos = 0;
    let sinStock = 0;
    let pendientes = 0;
    for (const p of productos) {
      if (p.stock <= 0) sinStock++;
      else if (esStockBajo(p)) bajos++;
      if (p.precioVenta === null || p.codigo === null) pendientes++;
    }
    return { total: productos.length, bajos, sinStock, pendientes };
  }, [productos]);

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return productos.filter((p) => {
      if (filtro === "bajo" && !esStockBajo(p)) return false;
      if (filtro === "sin_stock" && p.stock > 0) return false;
      if (filtro === "pendientes" && p.precioVenta !== null && p.codigo !== null) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.codigo?.toLowerCase().includes(q) ?? false) ||
        p.categoria.toLowerCase().includes(q)
      );
    });
  }, [productos, busqueda, filtro]);

  const grupos = useMemo(() => {
    return CATEGORIAS_ORDEN.map((cat) => ({
      categoria: cat,
      items: filtrados.filter((p) => p.categoria === cat),
    })).filter((g) => g.items.length > 0);
  }, [filtrados]);

  const seccionesVisibles: readonly { id: SeccionProductos; label: string; badge?: number }[] =
    rol === "dueno"
      ? [
          { id: "catalogo", label: "Catálogo" },
          { id: "alertas", label: "Alertas", badge: contadores.bajos + contadores.sinStock },
          { id: "precios", label: "Precios" },
        ]
      : [
          { id: "catalogo", label: "Catálogo" },
          { id: "alertas", label: "Alertas", badge: contadores.bajos + contadores.sinStock },
        ];

  return (
    <div className="pp-va" data-proto-variante="A">
      {/* Barra superior compacta que aparece al scrollear el título grande */}
      <div className={`pp-va-sticky ${tituloCompacto ? "is-visible" : ""}`}>
        <span className="pp-va-sticky-title">Productos</span>
        <div className="pp-va-header-btns">
          <button
            type="button"
            className="pp-ico-btn modo-control"
            onClick={alAbrirAcciones}
            aria-label="Más acciones de catálogo"
          >
            <Icono nombre="puntos" tamano={20} />
          </button>
          <button
            type="button"
            className="pp-btn-add-circle modo-control"
            onClick={alAbrirNuevo}
            aria-label="Agregar producto"
          >
            <Icono nombre="mas" tamano={18} />
          </button>
        </div>
      </div>

      <div ref={sentinelaRef} className="pp-va-sentinel" aria-hidden="true" />

      {/* Encabezado Large Title */}
      <header className="pp-va-head">
        <div>
          <h1>Productos</h1>
        </div>
        <div className="pp-va-header-btns">
          <button
            type="button"
            className="pp-ico-btn modo-control"
            onClick={alAbrirAcciones}
            aria-label="Más acciones de catálogo (importar, escanear, pendientes)"
          >
            <Icono nombre="puntos" tamano={20} />
          </button>
          <button
            type="button"
            className="pp-btn pp-btn--prim pp-btn--compact modo-control"
            onClick={alAbrirNuevo}
          >
            <Icono nombre="mas" tamano={16} />
            <span>Nuevo</span>
          </button>
        </div>
      </header>

      {/* Segmented Control estilo iOS */}
      <div className="pp-va-segmented" role="tablist" aria-label="Secciones de Productos">
        {seccionesVisibles.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={seccion === s.id}
            className={`pp-va-seg-btn modo-control ${seccion === s.id ? "is-active" : ""}`}
            onClick={() => alCambiarSeccion(s.id)}
          >
            <span>{s.label}</span>
            {s.badge && s.badge > 0 ? (
              <span className="pp-va-seg-badge tnum">{s.badge}</span>
            ) : null}
          </button>
        ))}
      </div>

      {seccion === "catalogo" && (
        <div className="pp-va-body">
          {/* Buscador redondeado con botón de escáner integrado */}
          <div className="pp-search-wrap">
            <span className="pp-search-ico">
              <Icono nombre="buscar" tamano={18} />
            </span>
            <input
              type="search"
              className="pp-search-input"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar producto, SKU o código…"
              aria-label="Buscar producto, SKU o código"
            />
            {busqueda ? (
              <button
                type="button"
                className="pp-search-act modo-control"
                onClick={() => setBusqueda("")}
                aria-label="Limpiar búsqueda"
              >
                <Icono nombre="cerrar" tamano={16} />
              </button>
            ) : (
              <button
                type="button"
                className="pp-search-act modo-control"
                onClick={alAbrirEscaner}
                aria-label="Escanear código de barras"
                title="Escanear código"
              >
                <Icono nombre="escanear" tamano={18} />
              </button>
            )}
          </div>

          {/* Tira horizontal de pills con contadores integrados (sin tarjetas KPI gigantes) */}
          <div className="pp-pills-scroll" role="group" aria-label="Filtros rápidos de catálogo">
            <button
              type="button"
              className={`pp-pill-btn modo-control ${filtro === "todos" ? "is-active" : ""}`}
              onClick={() => setFiltro("todos")}
            >
              Todos <span className="tnum">{contadores.total}</span>
            </button>
            <button
              type="button"
              className={`pp-pill-btn modo-control ${filtro === "bajo" ? "is-active" : ""}`}
              onClick={() => setFiltro("bajo")}
            >
              Bajo mínimo <span className="tnum">{contadores.bajos}</span>
            </button>
            <button
              type="button"
              className={`pp-pill-btn modo-control ${filtro === "sin_stock" ? "is-active" : ""}`}
              onClick={() => setFiltro("sin_stock")}
            >
              Sin stock <span className="tnum">{contadores.sinStock}</span>
            </button>
            <button
              type="button"
              className={`pp-pill-btn modo-control ${filtro === "pendientes" ? "is-active" : ""}`}
              onClick={() => setFiltro("pendientes")}
            >
              Pendientes <span className="tnum">{contadores.pendientes}</span>
            </button>
          </div>

          {/* Lista Inset-Grouped por categoría */}
          {grupos.length === 0 ? (
            <div className="pp-empty">
              <p>No hay productos que coincidan con ese filtro.</p>
              <button
                type="button"
                className="pp-btn pp-btn--sec modo-control"
                onClick={() => {
                  setBusqueda("");
                  setFiltro("todos");
                }}
              >
                Mostrar todo el catálogo
              </button>
            </div>
          ) : (
            <div className="pp-va-grupos">
              {grupos.map((g) => (
                <section key={g.categoria} className="pp-va-grupo">
                  <div className="pp-va-grupo-head">
                    <h2>{g.categoria}</h2>
                    <span className="tnum">{g.items.length}</span>
                  </div>
                  <div className="pp-inset-group">
                    {g.items.map((p) => {
                      const sinStock = p.stock <= 0;
                      const bajo = esStockBajo(p);
                      const prox = proximoVencimiento(p);
                      return (
                        <button
                          key={p.sku}
                          type="button"
                          className="pp-inset-row modo-control"
                          onClick={() => alAbrirProducto(p)}
                        >
                          <div className="pp-inset-main">
                            <span className="pp-inset-title">{p.nombre}</span>
                            <span className="pp-inset-sub">
                              <span className="tnum">{p.codigo ?? "Sin código"}</span>
                              {prox && prox.venceEnDias <= 7 ? (
                                <span className="pp-mini-tag estado-aviso">
                                  Vence en {prox.venceEnDias} d
                                </span>
                              ) : null}
                            </span>
                          </div>
                          <div className="pp-inset-end">
                            <span
                              className={`pp-inset-price tnum ${
                                p.precioVenta === null ? "pp-txt-aviso" : ""
                              }`}
                            >
                              {formatearPesosProto(p.precioVenta)}
                            </span>
                            <span
                              className={`pp-stock-pill tnum ${
                                sinStock
                                  ? "estado-peligro"
                                  : bajo
                                    ? "estado-aviso"
                                    : "pp-stock-pill--ok"
                              }`}
                            >
                              {sinStock ? "Sin stock" : `${p.stock} u.`}
                            </span>
                          </div>
                          <span className="pp-row-chev">
                            <Icono nombre="chevron" tamano={16} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {seccion === "alertas" && (
        <VistaAlertas
          estilo="agrupado"
          rol={rol}
          sub={subAlertas}
          productos={productos}
          destinatarios={destinatarios}
          historial={historial}
          alCambiarSub={alCambiarSubAlertas}
          alSeleccionarProducto={(p) => alAbrirProducto(p, "umbral")}
          alAlternarPausaDest={alAlternarPausaDest}
          alNotificar={alNotificar}
        />
      )}

      {seccion === "precios" && rol === "dueno" && (
        <VistaPrecios
          estilo="agrupado"
          sub={subPrecios}
          productos={productos}
          reglas={reglas}
          alCambiarSub={alCambiarSubPrecios}
          alSeleccionarProducto={(p) => alAbrirProducto(p, "precio")}
          alAplicarAjusteMasivo={alAplicarAjusteMasivo}
          alGuardarReglas={alGuardarReglas}
        />
      )}
    </div>
  );
}
