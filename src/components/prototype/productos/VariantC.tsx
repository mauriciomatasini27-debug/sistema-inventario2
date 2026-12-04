// PROTOTIPO Variante C — Selector de sección en título + Tarjetas de resumen accionables
// (estética #576) + Tarjetas con barra visual de stock + Maestro-Detalle en iPad/desktop
// (y hoja inferior con pestañas internas en mobile).
import { useMemo, useState } from "react";
import { Icono } from "./IconosReact.js";
import {
  CATEGORIAS_ORDEN,
  esStockBajo,
  formatearPesosProto,
  proximoVencimiento,
  type CategoriaProducto,
  type ProductoProto,
} from "./datos.js";
import {
  ContenidoDetalleProducto,
  HojaBase,
  type FiltroEstadoProto,
} from "./HojasProto.js";
import { VistaAlertas, VistaPrecios } from "./SeccionesSecundarias.js";
import type { PropsVarianteProductos, SeccionProductos } from "./VariantA.js";

const ETIQUETA_SECCION: Record<SeccionProductos, string> = {
  catalogo: "Catálogo",
  alertas: "Alertas",
  precios: "Precios",
};

export function VariantC(props: PropsVarianteProductos) {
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
    alAbrirNuevo,
    alAbrirEscaner,
    alAbrirImportar,
    alActualizarProducto,
    alAlternarPausaDest,
    alAplicarAjusteMasivo,
    alGuardarReglas,
    alNotificar,
  } = props;

  const [busqueda, setBusqueda] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<FiltroEstadoProto>("todos");
  const [categoria, setCategoria] = useState<CategoriaProducto | "Todas">("Todas");
  const [hojaSecciones, setHojaSecciones] = useState(false);
  const [skuInspector, setSkuInspector] = useState<string>(productos[0]?.sku ?? "BEB-001");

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
      if (filtroEstado === "bajo" && !esStockBajo(p)) return false;
      if (filtroEstado === "sin_stock" && p.stock > 0) return false;
      if (filtroEstado === "pendientes" && p.precioVenta !== null && p.codigo !== null)
        return false;
      if (categoria !== "Todas" && p.categoria !== categoria) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.codigo?.toLowerCase().includes(q) ?? false) ||
        p.categoria.toLowerCase().includes(q)
      );
    });
  }, [productos, busqueda, filtroEstado, categoria]);

  const seleccionadoDesktop =
    productos.find((p) => p.sku === skuInspector) ?? filtrados[0] ?? productos[0] ?? null;

  const tocarProducto = (p: ProductoProto) => {
    setSkuInspector(p.sku);
    // En pantallas chicas abre hoja inferior con pestañas; en desktop actualiza el panel Maestro-Detalle
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
      alNotificar(`Inspector: ${p.nombre}`);
      return;
    }
    alAbrirProducto(p);
  };

  return (
    <div className="pp-vc" data-proto-variante="C">
      {/* Encabezado limpio con selector desplegable en el título (cero barra de tabs arriba) */}
      <header className="pp-vc-head">
        <button
          type="button"
          className="pp-vc-picker modo-control"
          onClick={() => setHojaSecciones(true)}
          aria-haspopup="dialog"
          aria-label={`Cambiar vista de Productos, actual: ${ETIQUETA_SECCION[seccion]}`}
        >
          <span className="pp-vc-picker-sup">Productos</span>
          <span className="pp-vc-picker-main">
            <h1>{ETIQUETA_SECCION[seccion]}</h1>
            <span className="pp-vc-picker-chev">
              <Icono nombre="chevronAbajo" tamano={18} />
            </span>
          </span>
        </button>

        <div className="pp-va-header-btns">
          <button
            type="button"
            className="pp-ico-btn modo-control"
            onClick={alAbrirEscaner}
            aria-label="Escanear código de barras"
            title="Escanear código"
          >
            <Icono nombre="escanear" tamano={19} />
          </button>
          <button
            type="button"
            className="pp-btn pp-btn--prim pp-btn--compact modo-control"
            onClick={alAbrirNuevo}
          >
            <Icono nombre="mas" tamano={16} />
            <span>Producto</span>
          </button>
        </div>
      </header>

      {seccion === "catalogo" && (
        <div className="pp-vc-split">
          <div className="pp-vc-master">
            {/* 4 mini-tarjetas de resumen accionables (estética Tarjetas de acceso #576) */}
            <div className="pp-vc-summary" role="group" aria-label="Resumen y filtro rápido">
              <button
                type="button"
                className={`pp-vc-stat modo-control ${filtroEstado === "todos" ? "is-active" : ""}`}
                onClick={() => setFiltroEstado("todos")}
              >
                <span className="pp-vc-stat-val tnum">{contadores.total}</span>
                <span className="pp-vc-stat-lbl">Catálogo</span>
              </button>
              <button
                type="button"
                className={`pp-vc-stat pp-vc-stat--aviso modo-control ${
                  filtroEstado === "bajo" ? "is-active" : ""
                }`}
                onClick={() =>
                  setFiltroEstado(filtroEstado === "bajo" ? "todos" : "bajo")
                }
              >
                <span className="pp-vc-stat-val tnum">{contadores.bajos}</span>
                <span className="pp-vc-stat-lbl">Bajo mínimo</span>
              </button>
              <button
                type="button"
                className={`pp-vc-stat pp-vc-stat--peligro modo-control ${
                  filtroEstado === "sin_stock" ? "is-active" : ""
                }`}
                onClick={() =>
                  setFiltroEstado(filtroEstado === "sin_stock" ? "todos" : "sin_stock")
                }
              >
                <span className="pp-vc-stat-val tnum">{contadores.sinStock}</span>
                <span className="pp-vc-stat-lbl">Sin stock</span>
              </button>
              <button
                type="button"
                className={`pp-vc-stat modo-control ${
                  filtroEstado === "pendientes" ? "is-active" : ""
                }`}
                onClick={() =>
                  setFiltroEstado(filtroEstado === "pendientes" ? "todos" : "pendientes")
                }
              >
                <span className="pp-vc-stat-val tnum">{contadores.pendientes}</span>
                <span className="pp-vc-stat-lbl">Pendientes</span>
              </button>
            </div>

            {/* Buscador + pills de categoría */}
            <div className="pp-search-wrap">
              <span className="pp-search-ico">
                <Icono nombre="buscar" tamano={18} />
              </span>
              <input
                type="search"
                className="pp-search-input"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar en el catálogo…"
                aria-label="Buscar en el catálogo"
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
              ) : null}
            </div>

            <div className="pp-pills-scroll" role="group" aria-label="Filtrar por categoría">
              <button
                type="button"
                className={`pp-pill-btn modo-control ${categoria === "Todas" ? "is-active" : ""}`}
                onClick={() => setCategoria("Todas")}
              >
                Todas
              </button>
              {CATEGORIAS_ORDEN.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`pp-pill-btn modo-control ${categoria === c ? "is-active" : ""}`}
                  onClick={() => setCategoria(c)}
                >
                  {c}
                </button>
              ))}
            </div>

            {/* Tarjetas individuales con barra visual de stock vs mínimo */}
            {filtrados.length === 0 ? (
              <div className="pp-empty">
                <p>No encontramos productos con esos criterios.</p>
                <button
                  type="button"
                  className="pp-btn pp-btn--sec modo-control"
                  onClick={() => {
                    setBusqueda("");
                    setFiltroEstado("todos");
                    setCategoria("Todas");
                  }}
                >
                  Ver todos
                </button>
              </div>
            ) : (
              <div className="pp-vc-cards">
                {filtrados.map((p) => {
                  const sinStock = p.stock <= 0;
                  const bajo = esStockBajo(p);
                  const prox = proximoVencimiento(p);
                  const ratio =
                    p.minStock && p.minStock > 0
                      ? Math.min(100, Math.round((p.stock / (p.minStock * 2)) * 100))
                      : p.stock > 0
                        ? 80
                        : 0;
                  const activoDesktop = seleccionadoDesktop?.sku === p.sku;

                  return (
                    <button
                      key={p.sku}
                      type="button"
                      className={`pp-vc-card modo-control ${activoDesktop ? "is-selected" : ""}`}
                      onClick={() => tocarProducto(p)}
                    >
                      <div className="pp-vc-card-top">
                        <div className="pp-vc-card-title-col">
                          <span className="pp-vc-cat">{p.categoria}</span>
                          <strong>{p.nombre}</strong>
                        </div>
                        <div className="pp-vc-card-price-col tnum">
                          <strong
                            className={p.precioVenta === null ? "pp-txt-aviso" : undefined}
                          >
                            {formatearPesosProto(p.precioVenta)}
                          </strong>
                          {rol === "dueno" && p.recargoPct !== null ? (
                            <small>+{p.recargoPct}% rec.</small>
                          ) : null}
                        </div>
                      </div>

                      <div className="pp-vc-meter-row">
                        <div className="pp-vc-meter-track" aria-hidden="true">
                          <div
                            className={`pp-vc-meter-fill ${
                              sinStock
                                ? "is-peligro"
                                : bajo
                                  ? "is-aviso"
                                  : "is-ok"
                            }`}
                            style={{ width: `${Math.max(sinStock ? 4 : 8, ratio)}%` }}
                          />
                        </div>
                        <span
                          className={`pp-vc-meter-lbl tnum ${
                            sinStock ? "pp-txt-peligro" : bajo ? "pp-txt-aviso" : ""
                          }`}
                        >
                          {sinStock
                            ? "Sin stock"
                            : `${p.stock} u.${p.minStock !== null ? ` / mín ${p.minStock}` : ""}`}
                        </span>
                      </div>

                      <div className="pp-vc-card-foot">
                        <span className="pp-muted-xs tnum">
                          {p.codigo ?? "Sin código de barras"}
                        </span>
                        {prox && prox.venceEnDias <= 7 ? (
                          <span className="pp-mini-tag estado-aviso">
                            Lote vence en {prox.venceEnDias} d
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Panel Maestro-Detalle visible en iPad/Desktop (≥1024px) */}
          <aside className="pp-vc-detail-pane" aria-label="Inspector de producto">
            {seleccionadoDesktop ? (
              <div className="pp-vc-inspector-card">
                <div className="pp-vc-inspector-head">
                  <div>
                    <span className="pp-vc-cat">{seleccionadoDesktop.categoria}</span>
                    <h2>{seleccionadoDesktop.nombre}</h2>
                  </div>
                </div>
                <ContenidoDetalleProducto
                  producto={seleccionadoDesktop}
                  rol={rol}
                  reglas={reglas}
                  conPestanas
                  alActualizar={alActualizarProducto}
                  alNotificar={alNotificar}
                />
              </div>
            ) : null}
          </aside>
        </div>
      )}

      {seccion === "alertas" && (
        <VistaAlertas
          estilo="tarjetas"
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
          estilo="tarjetas"
          sub={subPrecios}
          productos={productos}
          reglas={reglas}
          alCambiarSub={alCambiarSubPrecios}
          alSeleccionarProducto={(p) => alAbrirProducto(p, "precio")}
          alAplicarAjusteMasivo={alAplicarAjusteMasivo}
          alGuardarReglas={alGuardarReglas}
        />
      )}

      {/* Hoja inferior de navegación de secciones + acción secundaria Importar */}
      <HojaBase
        abierta={hojaSecciones}
        titulo="Productos"
        subtitulo="Elegí sección o acción secundaria"
        detentInicial="medium"
        permitirExpandir={false}
        alCerrar={() => setHojaSecciones(false)}
      >
        <div className="pp-action-list">
          <button
            type="button"
            className={`pp-action-row modo-control ${seccion === "catalogo" ? "is-current" : ""}`}
            onClick={() => {
              alCambiarSeccion("catalogo");
              setHojaSecciones(false);
            }}
          >
            <span className="pp-action-ico">
              <Icono nombre="caja" tamano={20} />
            </span>
            <span className="pp-action-txt">
              <strong>Catálogo</strong>
              <small>{contadores.total} productos · lotes FEFO y códigos</small>
            </span>
            {seccion === "catalogo" ? <Icono nombre="check" tamano={18} /> : null}
          </button>

          <button
            type="button"
            className={`pp-action-row modo-control ${seccion === "alertas" ? "is-current" : ""}`}
            onClick={() => {
              alCambiarSeccion("alertas");
              setHojaSecciones(false);
            }}
          >
            <span className="pp-action-ico pp-action-ico--aviso">
              <Icono nombre="alerta" tamano={20} />
            </span>
            <span className="pp-action-txt">
              <strong>Alertas de stock</strong>
              <small>Umbrales, destinatarios e historial ({contadores.bajos + contadores.sinStock} activos)</small>
            </span>
            {seccion === "alertas" ? <Icono nombre="check" tamano={18} /> : null}
          </button>

          {rol === "dueno" ? (
            <button
              type="button"
              className={`pp-action-row modo-control ${seccion === "precios" ? "is-current" : ""}`}
              onClick={() => {
                alCambiarSeccion("precios");
                setHojaSecciones(false);
              }}
            >
              <span className="pp-action-ico">
                <Icono nombre="etiqueta" tamano={20} />
              </span>
              <span className="pp-action-txt">
                <strong>Precios y reglas</strong>
                <small>Ajustes masivos, recargo por defecto y redondeo</small>
              </span>
              {seccion === "precios" ? <Icono nombre="check" tamano={18} /> : null}
            </button>
          ) : null}

          <div className="pp-sheet-sep" aria-hidden="true" />

          <button
            type="button"
            className="pp-action-row modo-control"
            onClick={() => {
              setHojaSecciones(false);
              alAbrirImportar();
            }}
          >
            <span className="pp-action-ico">
              <Icono nombre="importar" tamano={20} />
            </span>
            <span className="pp-action-txt">
              <strong>Importar stock (CSV / Excel)</strong>
              <small>Acción secundaria en hoja inferior</small>
            </span>
            <Icono nombre="chevron" tamano={16} />
          </button>
        </div>
      </HojaBase>
    </div>
  );
}
