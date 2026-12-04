// PROTOTIPO Variante B — Alta velocidad de mostrador:
// Encabezado compacto + tabs subrayadas + barra de mando sticky (buscador + hoja de filtros)
// + lista plana ultra-densa con acción rápida `+` por fila (y columnas tipo tabla en desktop).
import { useMemo, useState } from "react";
import { Icono } from "./IconosReact.js";
import {
  esStockBajo,
  formatearPesosProto,
  proximoVencimiento,
  type CategoriaProducto,
  type ProductoProto,
} from "./datos.js";
import {
  HojaFiltros,
  type FiltroEstadoProto,
  type OrdenCatalogoProto,
} from "./HojasProto.js";
import { VistaAlertas, VistaPrecios } from "./SeccionesSecundarias.js";
import type { PropsVarianteProductos, SeccionProductos } from "./VariantA.js";

function pesoUrgencia(p: ProductoProto): number {
  if (p.stock <= 0) return 0;
  if (p.precioVenta === null) return 1;
  if (esStockBajo(p)) return 2;
  return 3;
}

export function VariantB(props: PropsVarianteProductos) {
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
  const [estado, setEstado] = useState<FiltroEstadoProto>("todos");
  const [categoria, setCategoria] = useState<CategoriaProducto | "Todas">("Todas");
  const [orden, setOrden] = useState<OrdenCatalogoProto>("urgencia");
  const [hojaFiltros, setHojaFiltros] = useState(false);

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

  const filtrosActivos =
    (estado !== "todos" ? 1 : 0) +
    (categoria !== "Todas" ? 1 : 0) +
    (orden !== "urgencia" ? 1 : 0);

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    const lista = productos.filter((p) => {
      if (estado === "bajo" && !esStockBajo(p)) return false;
      if (estado === "sin_stock" && p.stock > 0) return false;
      if (estado === "pendientes" && p.precioVenta !== null && p.codigo !== null) return false;
      if (categoria !== "Todas" && p.categoria !== categoria) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.codigo?.toLowerCase().includes(q) ?? false) ||
        p.categoria.toLowerCase().includes(q)
      );
    });
    return [...lista].sort((a, b) => {
      if (orden === "urgencia") {
        const diff = pesoUrgencia(a) - pesoUrgencia(b);
        return diff !== 0 ? diff : a.nombre.localeCompare(b.nombre, "es");
      }
      if (orden === "nombre") return a.nombre.localeCompare(b.nombre, "es");
      if (orden === "stock_asc") return a.stock - b.stock;
      return (b.precioVenta ?? -1) - (a.precioVenta ?? -1);
    });
  }, [productos, busqueda, estado, categoria, orden]);

  const seccionesVisibles: readonly { id: SeccionProductos; label: string; count?: number }[] =
    rol === "dueno"
      ? [
          { id: "catalogo", label: "Catálogo", count: contadores.total },
          { id: "alertas", label: "Alertas", count: contadores.bajos + contadores.sinStock },
          { id: "precios", label: "Precios" },
        ]
      : [
          { id: "catalogo", label: "Catálogo", count: contadores.total },
          { id: "alertas", label: "Alertas", count: contadores.bajos + contadores.sinStock },
        ];

  const limpiarFiltros = () => {
    setEstado("todos");
    setCategoria("Todas");
    setOrden("urgencia");
    setBusqueda("");
  };

  return (
    <div className="pp-vb" data-proto-variante="B">
      {/* Encabezado compacto + tabs subrayadas para maximizar filas visibles */}
      <header className="pp-vb-top">
        <div className="pp-vb-title-row">
          <h1>Productos</h1>
          <div className="pp-vb-top-actions">
            <button
              type="button"
              className="pp-btn pp-btn--sec pp-btn--compact modo-control"
              onClick={alAbrirAcciones}
            >
              Acciones
            </button>
            <button
              type="button"
              className="pp-btn pp-btn--prim pp-btn--compact modo-control"
              onClick={alAbrirNuevo}
            >
              <Icono nombre="mas" tamano={15} />
              <span>Nuevo</span>
            </button>
          </div>
        </div>

        <nav className="pp-vb-tabs" role="tablist" aria-label="Secciones de Productos">
          {seccionesVisibles.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={seccion === s.id}
              className={`pp-vb-tab modo-control ${seccion === s.id ? "is-active" : ""}`}
              onClick={() => alCambiarSeccion(s.id)}
            >
              <span>{s.label}</span>
              {s.count !== undefined ? <small className="tnum">{s.count}</small> : null}
            </button>
          ))}
        </nav>
      </header>

      {seccion === "catalogo" && (
        <div className="pp-vb-body">
          {/* Barra de mando sticky: buscador + botón Filtros (abre hoja) + Escáner */}
          <div className="pp-vb-cmdbar">
            <div className="pp-search-wrap pp-search-wrap--compact">
              <span className="pp-search-ico">
                <Icono nombre="buscar" tamano={17} />
              </span>
              <input
                type="search"
                className="pp-search-input"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Buscar producto…"
                aria-label="Buscar producto, SKU o código"
              />
              <button
                type="button"
                className="pp-search-act modo-control"
                onClick={alAbrirEscaner}
                aria-label="Escanear código"
              >
                <Icono nombre="escanear" tamano={18} />
              </button>
            </div>
            <button
              type="button"
              className={`pp-vb-filter-btn modo-control ${filtrosActivos > 0 ? "is-active" : ""}`}
              onClick={() => setHojaFiltros(true)}
              aria-label="Abrir filtros y orden"
            >
              <Icono nombre="filtros" tamano={18} />
              <span>Filtros</span>
              {filtrosActivos > 0 ? (
                <span className="pp-vb-filter-badge tnum">{filtrosActivos}</span>
              ) : null}
            </button>
          </div>

          {/* Tira de estado ultra-delgada y presionable (1 sola línea, cero tarjetas) */}
          <div className="pp-vb-strip" role="group" aria-label="Atajos de estado">
            <button
              type="button"
              className={`pp-vb-strip-item modo-control ${estado === "todos" ? "is-active" : ""}`}
              onClick={() => setEstado("todos")}
            >
              <strong className="tnum">{filtrados.length}</strong> visibles
            </button>
            <button
              type="button"
              className={`pp-vb-strip-item modo-control ${estado === "bajo" ? "is-active" : ""}`}
              onClick={() => setEstado(estado === "bajo" ? "todos" : "bajo")}
            >
              <span className="pp-dot pp-dot--aviso" aria-hidden="true" />
              <strong className="tnum">{contadores.bajos}</strong> bajos
            </button>
            <button
              type="button"
              className={`pp-vb-strip-item modo-control ${estado === "sin_stock" ? "is-active" : ""}`}
              onClick={() => setEstado(estado === "sin_stock" ? "todos" : "sin_stock")}
            >
              <span className="pp-dot pp-dot--peligro" aria-hidden="true" />
              <strong className="tnum">{contadores.sinStock}</strong> sin stock
            </button>
            <button
              type="button"
              className={`pp-vb-strip-item modo-control ${estado === "pendientes" ? "is-active" : ""}`}
              onClick={() => setEstado(estado === "pendientes" ? "todos" : "pendientes")}
            >
              <strong className="tnum">{contadores.pendientes}</strong> pend.
            </button>
          </div>

          {/* Encabezado de columnas visible solo en desktop (≥900px) */}
          <div className="pp-vb-table-head" aria-hidden="true">
            <span>Producto</span>
            <span>Código</span>
            <span>Categoría</span>
            <span className="pp-col-num">Stock</span>
            <span className="pp-col-num">Precio</span>
            <span className="pp-col-act">+Ing.</span>
          </div>

          {/* Lista plana densa */}
          {filtrados.length === 0 ? (
            <div className="pp-empty">
              <p>Sin resultados para los filtros activos.</p>
              <button
                type="button"
                className="pp-btn pp-btn--sec modo-control"
                onClick={limpiarFiltros}
              >
                Limpiar filtros
              </button>
            </div>
          ) : (
            <div className="pp-vb-list">
              {filtrados.map((p) => {
                const sinStock = p.stock <= 0;
                const bajo = esStockBajo(p);
                const prox = proximoVencimiento(p);
                const tono = sinStock ? "peligro" : bajo ? "aviso" : "ok";
                return (
                  <div key={p.sku} className={`pp-vb-row pp-vb-row--${tono}`}>
                    <button
                      type="button"
                      className="pp-vb-row-main modo-control"
                      onClick={() => alAbrirProducto(p)}
                    >
                      <span className={`pp-vb-bar pp-vb-bar--${tono}`} aria-hidden="true" />
                      <div className="pp-vb-col-name">
                        <strong>{p.nombre}</strong>
                        <span className="pp-vb-meta-mob">
                          {p.categoria} ·{" "}
                          <span className="tnum">
                            {sinStock
                              ? "0 u."
                              : `${p.stock} u.${p.minStock !== null ? ` / mín ${p.minStock}` : ""}`}
                          </span>
                          {prox && prox.venceEnDias <= 7 ? ` · Vence ${prox.venceEnDias}d` : ""}
                        </span>
                      </div>
                      <span className="pp-vb-col-code tnum">
                        {p.codigo ?? "Sin código"}
                      </span>
                      <span className="pp-vb-col-cat">{p.categoria}</span>
                      <span className={`pp-vb-col-stock tnum pp-txt-${tono === "ok" ? "neutro" : tono}`}>
                        {sinStock ? "0 u." : `${p.stock} u.`}
                      </span>
                      <span
                        className={`pp-vb-col-price tnum ${
                          p.precioVenta === null ? "pp-txt-aviso" : ""
                        }`}
                      >
                        {formatearPesosProto(p.precioVenta)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="pp-vb-quick-add modo-control"
                      onClick={() => alAbrirProducto(p, "ingreso")}
                      aria-label={`Registrar ingreso rápido en ${p.nombre}`}
                      title="Ingreso rápido"
                    >
                      <Icono nombre="mas" tamano={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <HojaFiltros
            abierta={hojaFiltros}
            estado={estado}
            categoria={categoria}
            orden={orden}
            alCambiarEstado={setEstado}
            alCambiarCategoria={setCategoria}
            alCambiarOrden={setOrden}
            alLimpiar={limpiarFiltros}
            alCerrar={() => setHojaFiltros(false)}
          />
        </div>
      )}

      {seccion === "alertas" && (
        <VistaAlertas
          estilo="denso"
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
          estilo="denso"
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
