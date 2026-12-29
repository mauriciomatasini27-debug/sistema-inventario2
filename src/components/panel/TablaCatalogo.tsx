import { Fragment, forwardRef, useState, useSyncExternalStore, type ReactNode } from "react";
import NumberFlow from "@number-flow/react";
import {
  TableVirtuoso,
  type ContextProp,
  type ItemProps,
  type ScrollerProps,
  type TableComponents,
  type TableProps,
} from "react-virtuoso";
import {
  FORMATO_PRECIO,
  LOCALE_PRECIO,
  columnasCatalogo,
  etiquetaColumna,
  etiquetaPrecioCatalogo,
  leerAccionIngreso,
  leerCatalogo,
  leerCargandoCatalogo,
  leerEditorCodigo,
  leerSkuSeleccionado,
  pesosDesdeCentavos,
  recargoTexto,
  skuNormalizado,
  suscribirAccionIngreso,
  suscribirCatalogo,
  suscribirCargandoCatalogo,
  suscribirEditorCodigo,
  suscribirSkuSeleccionado,
  type ColumnaCatalogo,
  type EditorCodigo,
  type ProductoCatalogo,
  type RolCatalogo,
} from "../../lib/catalogo-panel.js";

type Columnas = "precios" | "stock";

interface Props {
  columnas: Columnas;
  etiqueta: string;
  rol: RolCatalogo;
  /** `ProductosCatalogo` ya renderiza `#catalogo-skel` en SSR; omitir el skeleton interno evita duplicarlo. */
  sinSkeleton?: boolean;
  enCardScroll?: boolean | undefined;
}

interface ContextoTabla {
  etiqueta: string;
  filas: number;
  columnas: Columnas;
  rol: RolCatalogo;
  skuSeleccionado: string | null;
}

const VACIO: ProductoCatalogo[] = [];
const sinItemsEnServidor = () => VACIO;
const cargandoEnServidor = () => true;
const sinSeleccionEnServidor = () => null;
const sinEditorEnServidor = () => null;
const sinAccionIngresoEnServidor = () => null;

function CeldaCodigoProducto({
  producto,
  editable,
  editor,
}: {
  producto: ProductoCatalogo;
  editable: boolean;
  editor: EditorCodigo | null;
}) {
  const [editando, setEditando] = useState(false);
  const [borrador, setBorrador] = useState(producto.codigo ?? "");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const codigoActual = producto.codigo?.trim() || null;

  const abrirEdicion = () => {
    setBorrador(codigoActual ?? "");
    setError(null);
    setEditando(true);
  };

  const cancelarEdicion = () => {
    setEditando(false);
    setError(null);
  };

  const errorInline = error ? (
    <span className="codigo-inline-error" role="status" aria-live="polite">
      {error}
    </span>
  ) : null;

  const guardar = async (valor: string) => {
    if (!editor || guardando) return;
    setGuardando(true);
    setError(null);
    const res = await editor(producto.sku, valor);
    setGuardando(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEditando(false);
  };

  if (editable && editor && editando) {
    return (
      <td className="sku">
        <form
          className="codigo-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void guardar(borrador);
          }}
        >
          <input
            type="text"
            className="codigo-inline-input"
            value={borrador}
            maxLength={64}
            autoFocus
            disabled={guardando}
            aria-label={`Código de producto para ${producto.nombre}`}
            placeholder="Ej. 7790895000997"
            onChange={(e) => setBorrador(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                cancelarEdicion();
              }
            }}
          />
          <span className="codigo-inline-acciones">
            <button type="submit" className="codigo-inline-btn" disabled={guardando}>
              Guardar
            </button>
            <button
              type="button"
              className="codigo-inline-btn"
              disabled={guardando}
              onClick={cancelarEdicion}
            >
              Cancelar
            </button>
            {codigoActual ? (
              <button
                type="button"
                className="codigo-inline-btn"
                disabled={guardando}
                aria-label={`Quitar código de ${producto.nombre}`}
                onClick={() => void guardar("")}
              >
                Quitar código
              </button>
            ) : null}
          </span>
          {errorInline}
        </form>
      </td>
    );
  }

  return (
    <td className="sku">
      <span className="codigo-valor">{codigoActual ?? "Sin código"}</span>
      {editable && codigoActual !== producto.sku ? <small className="sku-interno">SKU: {producto.sku}</small> : null}
      {editable && editor ? (
        <span className="codigo-inline-acciones">
          <button
            type="button"
            className="codigo-inline-btn"
            disabled={guardando}
            aria-label={`${codigoActual ? "Editar" : "Asignar"} código de ${producto.nombre}`}
            onClick={abrirEdicion}
          >
            {codigoActual ? "Editar código" : "Asignar código"}
          </button>
        </span>
      ) : null}
      {errorInline}
    </td>
  );
}

function CeldaMonto({
  centavos,
  claseExtra,
}: {
  centavos: number | string | null | undefined;
  claseExtra?: string | undefined;
}) {
  const clase = claseExtra ? `tnum monto ${claseExtra}` : "tnum monto";
  if (centavos === null || centavos === undefined) return <td className={clase}>—</td>;
  return (
    <td className={clase}>
      <NumberFlow
        value={pesosDesdeCentavos(centavos)}
        locales={LOCALE_PRECIO}
        format={FORMATO_PRECIO}
        respectMotionPreference
        transformTiming={{ duration: 240, easing: "ease-out" }}
        opacityTiming={{ duration: 160 }}
      />
    </td>
  );
}

function CeldaPrecio({
  centavos,
  porPeso,
  unidadVenta,
}: {
  centavos: number | string;
  porPeso?: boolean | undefined;
  unidadVenta?: "unidad" | "kg" | "docena" | undefined;
}) {
  const unidad = unidadVenta ?? (porPeso === true ? "kg" : "unidad");
  const sufijo = unidad === "kg" ? " / kg" : unidad === "docena" ? " / doc" : " / unidad";
  const marca = unidad === "kg" ? "Por peso" : unidad === "docena" ? "Por docena" : null;
  return (
    <td className="tnum precio" aria-label={etiquetaPrecioCatalogo({ precioCentavos: centavos, porPeso, unidadVenta: unidad })}>
      <NumberFlow
        value={pesosDesdeCentavos(centavos)}
        locales={LOCALE_PRECIO}
        format={FORMATO_PRECIO}
        respectMotionPreference
        transformTiming={{ duration: 240, easing: "ease-out" }}
        opacityTiming={{ duration: 160 }}
      />
      <span className={unidad === "unidad" ? "por-peso-unidad unidad-simple" : "por-peso-unidad"}>{sufijo}</span>
      {marca ? <span className="por-peso-marca">{marca}</span> : null}
    </td>
  );
}

function celdaCatalogo(
  columna: ColumnaCatalogo,
  p: ProductoCatalogo,
  editableCodigo: boolean,
  editorCodigo: EditorCodigo | null,
): ReactNode {
  switch (columna) {
    case "sku":
      return <CeldaCodigoProducto producto={p} editable={editableCodigo} editor={editorCodigo} />;
    case "nombre":
      return <td className="nombre">{p.nombre}</td>;
    case "costo":
      return <CeldaMonto centavos={p.costo_referencia_centavos} claseExtra="col-costo" />;
    case "recargo":
      return <td className="tnum recargo col-recargo">{recargoTexto(p.recargo_bp)}</td>;
    case "precio":
      return <CeldaPrecio centavos={p.precioCentavos} porPeso={p.porPeso} unidadVenta={p.unidadVenta ?? p.unidad_venta} />;
    case "ganancia": {
      const tieneNeto = p.margen_neto_bp !== undefined && p.margen_neto_bp !== null;
      const alerta = p.alerta_margen_neto === true || (tieneNeto && (p.margen_neto_bp as number) <= 0);
      if (!tieneNeto) return <CeldaMonto centavos={p.ganancia_centavos} claseExtra="col-ganancia" />;
      return (
        <td className={alerta ? "tnum monto col-ganancia margen-neto-alerta" : "tnum monto col-ganancia"}>
          <NumberFlow
            value={pesosDesdeCentavos(p.ganancia_neta_centavos ?? p.ganancia_centavos ?? 0)}
            locales={LOCALE_PRECIO}
            format={FORMATO_PRECIO}
            respectMotionPreference
            transformTiming={{ duration: 240, easing: "ease-out" }}
            opacityTiming={{ duration: 160 }}
          />
          <small className="margen-neto-detalle">
            {" "}Margen neto: {recargoTexto(p.margen_neto_bp)}
          </small>
          {alerta ? (
            <span className="badge-alerta-margen">
              Margen neto ≤ 0
            </span>
          ) : null}
        </td>
      );
    }
    case "stock":
      return (
        <td
          className="tnum cantidad col-stock"
          title={p.stock_disponible === null || p.stock_disponible === undefined ? "Sin Stock disponible verificable" : undefined}
        >
          {typeof p.stock_disponible === "number" ? p.stock_disponible.toLocaleString(LOCALE_PRECIO) : "—"}
        </td>
      );
    case "minimo":
      return (
        <td
          className="tnum cantidad col-minimo"
          title={p.min_stock === null || p.min_stock === undefined ? "Sin mínimo cargado: la alerta usa rotación de 7 días" : undefined}
        >
          {p.min_stock ?? "—"}
        </td>
      );
  }
}

function TablaHtml({ children, style, context }: TableProps & ContextProp<ContextoTabla>) {
  return (
    <table
      className={`tabla-catalogo tabla-catalogo--${context.columnas}${context.columnas === "stock" || context.columnas === "precios" ? " tabla-catalogo--tarjetas" : ""}`}
      style={style}
      aria-label={context.etiqueta}
      aria-rowcount={context.filas}
    >
      {children}
    </table>
  );
}

function FilaCatalogo({ item, context, children, ...resto }: ItemProps<ProductoCatalogo> & ContextProp<ContextoTabla>) {
  const seleccionada = context.skuSeleccionado !== null && skuNormalizado(item.sku) === context.skuSeleccionado;
  return (
    <tr {...resto} data-seleccionada={seleccionada ? "true" : undefined} aria-current={seleccionada ? "true" : undefined}>
      {children}
    </tr>
  );
}

const ScrollerCatalogo = forwardRef<HTMLDivElement, ScrollerProps & ContextProp<ContextoTabla>>(
  function ScrollerCatalogo({ context, ...resto }, ref) {
    return (
      <div
        {...resto}
        ref={ref}
        role="group"
        tabIndex={0}
        aria-label={`${context.etiqueta}: deslizá si no entra la tabla`}
      />
    );
  },
);

const COMPONENTS: TableComponents<ProductoCatalogo, ContextoTabla> = { Table: TablaHtml, TableRow: FilaCatalogo };
const COMPONENTS_CARD: TableComponents<ProductoCatalogo, ContextoTabla> = {
  Table: TablaHtml,
  TableRow: FilaCatalogo,
  Scroller: ScrollerCatalogo,
};

export default function TablaCatalogo({ columnas, etiqueta, rol, sinSkeleton = false, enCardScroll = false }: Props) {
  const items = useSyncExternalStore(suscribirCatalogo, leerCatalogo, sinItemsEnServidor);
  const cargando = useSyncExternalStore(suscribirCargandoCatalogo, leerCargandoCatalogo, cargandoEnServidor);
  const skuSeleccionado = useSyncExternalStore(suscribirSkuSeleccionado, leerSkuSeleccionado, sinSeleccionEnServidor);
  const editorCodigo = useSyncExternalStore(suscribirEditorCodigo, leerEditorCodigo, sinEditorEnServidor);
  const accionIngreso = useSyncExternalStore(suscribirAccionIngreso, leerAccionIngreso, sinAccionIngresoEnServidor);
  const columnasVisibles = columnasCatalogo(columnas, rol);
  const editableCodigo = columnas === "stock";
  const conTarjetasMovil = columnas === "stock" || columnas === "precios";
  const conAccionIngreso = columnas === "stock";

  return (
    <>
      {/* TB-AUDIT-MOBILE: en 360px cinco columnas fijas rompían “A reponer”; scroll horizontal conserva lectura. */}
      <div
        className={`${enCardScroll ? "tabla-catalogo-scroll tabla-catalogo-scroll--card" : "tabla-catalogo-scroll"}${conTarjetasMovil ? " tabla-catalogo-scroll--tarjetas" : ""}`}
        {...(enCardScroll || conTarjetasMovil ? {} : { role: "group", tabIndex: 0, "aria-label": `${etiqueta}: deslizá si no entra la tabla` })}
      >
      <TableVirtuoso
        data={items}
        useWindowScroll={!enCardScroll}
        {...(enCardScroll ? { style: { height: "100%" } } : {})}
        increaseViewportBy={conTarjetasMovil ? 400 : 200}
        {...(conTarjetasMovil ? {} : { defaultItemHeight: 38 })}
        computeItemKey={(_, item) => item.sku}
        context={{ etiqueta, filas: items.length, columnas, rol, skuSeleccionado }}
        components={enCardScroll ? COMPONENTS_CARD : COMPONENTS}
        fixedHeaderContent={() => (
          <tr>
            {columnasVisibles.map((columna) => (
              <th key={columna} scope="col" className={`col-${columna}`}>
                {etiquetaColumna(columna)}
              </th>
            ))}
            {conAccionIngreso ? (
              <th scope="col" className="col-accion-rapida">
                <span className="sr-only">Acción</span>
              </th>
            ) : null}
          </tr>
        )}
        itemContent={(_, item) => (
          <>
            {columnasVisibles.map((columna) => (
              <Fragment key={columna}>{celdaCatalogo(columna, item, editableCodigo, editorCodigo)}</Fragment>
            ))}
            {conAccionIngreso ? (
              <td className="celda-accion-rapida">
                <button
                  type="button"
                  className="btn-ingreso-rapido"
                  disabled={!accionIngreso}
                  aria-label={`Ingreso de ${item.nombre}`}
                  onClick={() => accionIngreso?.(item)}
                >
                  + Ingreso
                </button>
              </td>
            ) : null}
          </>
        )}
      />
      {!sinSkeleton && cargando && items.length === 0 ? (
        <div className="skel-tabla" aria-hidden="true" data-testid="tabla-catalogo-skel">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skel-tabla-fila"><i className="skel skel-linea" /></div>
          ))}
        </div>
      ) : null}
      </div>
      <style>{`
        .tabla-catalogo-scroll {
          max-width: 100%;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
          background:
            linear-gradient(to right, var(--tema-superficie) 30%, transparent),
            linear-gradient(to right, transparent, var(--tema-superficie) 70%) 100% 0,
            radial-gradient(farthest-side at 0 50%, color-mix(in srgb, var(--tema-texto) 14%, transparent), transparent),
            radial-gradient(farthest-side at 100% 50%, color-mix(in srgb, var(--tema-texto) 14%, transparent), transparent) 100% 0;
          background-repeat: no-repeat;
          background-size: 28px 100%, 28px 100%, 12px 100%, 12px 100%;
          background-attachment: local, local, scroll, scroll;
        }
        .tabla-catalogo { width: 100%; table-layout: auto; border-collapse: collapse; font-size: .875rem; }
        /* thead th / tbody td para ganarle a las reglas genéricas de tabla de PanelShell (13px, padding 8px 6px). */
        .tabla-catalogo thead th, .tabla-catalogo tbody td { font-size: .875rem; padding: .5rem .625rem; border-bottom: 1px solid var(--tema-linea); vertical-align: middle; }
        .tabla-catalogo thead th { position: sticky; top: 0; z-index: 1; background: var(--tema-superficie); text-align: start; color: var(--tema-texto-suave); font-weight: 600; border-bottom: 2px solid var(--tema-borde-encabezado); white-space: nowrap; }
        .tabla-catalogo td.nombre { min-width: 10rem; max-width: 18rem; overflow-wrap: break-word; }
        .tabla-catalogo td.precio, .tabla-catalogo td.monto, .tabla-catalogo td.tnum { white-space: nowrap; }
        .tabla-catalogo td.precio, .tabla-catalogo td.monto { min-width: 5.5rem; }
        .tabla-catalogo .por-peso-unidad { color: var(--tema-texto-suave); }
        .tabla-catalogo .por-peso-marca { display: block; color: var(--tema-acento); font-size: .75rem; }
        .tabla-catalogo .tnum { font-variant-numeric: tabular-nums; }
        .tabla-catalogo tbody td { color: var(--tema-texto); }
        .tabla-catalogo tbody td.sku, .tabla-catalogo tbody td.cantidad { font-weight: 500; color: var(--tema-enfasis); }
        .tabla-catalogo .codigo-valor, .tabla-catalogo .sku-interno { white-space: nowrap; }
        .tabla-catalogo .sku-interno { display: block; font-size: .75rem; font-weight: 400; color: var(--tema-texto-suave); }
        .tabla-catalogo .codigo-inline-form { display: flex; flex-direction: column; gap: .25rem; min-width: 9rem; }
        .tabla-catalogo .codigo-inline-input { width: 100%; min-width: 0; font: inherit; font-size: .8125rem; padding: .2rem .35rem; scroll-margin-top: 48px; scroll-margin-bottom: 76px; }
        .tabla-catalogo .codigo-inline-acciones { display: flex; flex-wrap: wrap; gap: .35rem; margin-top: .25rem; }
        .tabla-catalogo .codigo-inline-btn { font: inherit; font-size: .75rem; font-weight: 600; padding: .2rem .6rem; min-height: 30px; border-radius: 999px; border: 1px solid var(--tema-linea); background: var(--tema-superficie); color: var(--tema-acento); white-space: nowrap; cursor: pointer; scroll-margin-top: 48px; scroll-margin-bottom: 76px; }
        .tabla-catalogo .codigo-inline-btn:focus-visible { outline: 2px solid var(--tema-acento); outline-offset: 2px; }
        @media (hover: hover) and (pointer: fine) {
          .tabla-catalogo .codigo-inline-btn:hover { border-color: var(--tema-acento); background: var(--tema-fila-hover); }
        }
        @media (prefers-reduced-motion: no-preference) {
          .tabla-catalogo .codigo-inline-btn:not(:disabled):active { transform: scale(0.96); }
        }
        @media (pointer: coarse) {
          .tabla-catalogo .codigo-inline-btn { min-height: 44px; padding: .35rem .75rem; }
        }
        @media (pointer: coarse), (max-width: 899px) {
          .tabla-catalogo .codigo-inline-input { font-size: 1rem; }
        }
        .tabla-catalogo .codigo-inline-error { display: block; font-size: .75rem; font-weight: 400; color: var(--estado-peligro); }
        .tabla-catalogo td.celda-accion-rapida { width: 1%; white-space: nowrap; text-align: end; }
        .tabla-catalogo .btn-ingreso-rapido {
          font: inherit;
          font-size: .8125rem;
          font-weight: 600;
          padding: .3rem .75rem;
          min-height: 34px;
          border-radius: 999px;
          border: 1px solid var(--tema-acento);
          background: var(--tema-superficie);
          color: var(--tema-acento);
          white-space: nowrap;
          cursor: pointer;
          scroll-margin-top: 180px;
          scroll-margin-bottom: 140px;
        }
        .tabla-catalogo .btn-ingreso-rapido:focus-visible { outline: 2px solid var(--tema-acento); outline-offset: 2px; }
        @media (hover: hover) and (pointer: fine) {
          .tabla-catalogo .btn-ingreso-rapido:not(:disabled):hover { background: var(--tema-fila-hover); }
        }
        @media (pointer: coarse) {
          .tabla-catalogo .btn-ingreso-rapido { min-height: 44px; padding: .45rem .9rem; }
        }
        @media (min-width: 900px) {
          .tabla-catalogo--stock.tabla-catalogo--tarjetas { min-width: 54rem; }
        }
        .tabla-catalogo tbody tr { background: transparent; scroll-margin-top: 160px; scroll-margin-bottom: 120px; }
        .tabla-catalogo tbody tr:hover { background: var(--tema-fila-hover); }
        .tabla-catalogo tbody tr[data-seleccionada="true"] { background: var(--tema-fila-seleccionada); }
        .tabla-catalogo--stock, .tabla-catalogo--precios { min-width: 48rem; }
        .tabla-catalogo-scroll--card {
          display: flex;
          flex-direction: column;
          flex: 1 1 auto;
          min-height: 240px;
          height: 100%;
          overflow: hidden;
          background: none;
        }
        .tabla-catalogo-scroll--card [data-virtuoso-scroller] {
          height: 100% !important;
          overflow: auto !important;
          -webkit-overflow-scrolling: touch;
          overscroll-behavior: contain;
          scroll-padding-top: 44px;
          scroll-padding-bottom: 72px;
        }
        .tabla-catalogo-scroll--card [data-virtuoso-scroller]:focus-visible {
          outline: 2px solid var(--tema-acento);
          outline-offset: -2px;
        }
        .tabla-catalogo-scroll--card .tabla-catalogo {
          margin-bottom: 84px;
        }
        @media (max-width: 899px) {
          .tabla-catalogo--stock, .tabla-catalogo--precios { table-layout: auto; min-width: 22rem; width: max-content; max-width: none; }
          .tabla-catalogo--stock thead th, .tabla-catalogo--precios thead th { white-space: nowrap; }
          .tabla-catalogo-scroll--tarjetas {
            overflow-x: visible;
            overflow-anchor: none;
            background: none;
          }
          .tabla-catalogo--tarjetas {
            position: relative;
            display: block;
            width: 100%;
            min-width: 0;
            max-width: 100%;
            border-collapse: separate;
            border-spacing: 0;
          }
          .tabla-catalogo--tarjetas thead {
            display: block;
            position: absolute !important;
            top: 0;
            left: 0;
            width: 1px;
            height: 1px;
            overflow: hidden;
            clip-path: inset(50%);
            white-space: nowrap;
            pointer-events: none;
          }
          .tabla-catalogo--tarjetas tbody {
            display: block;
            width: 100%;
          }
          .tabla-catalogo--tarjetas tbody tr:not([data-index]) {
            display: block;
            padding: 0;
            margin: 0;
            border: 0;
            border-radius: 0;
            background: transparent;
            box-shadow: none;
            pointer-events: none;
          }
          .tabla-catalogo--tarjetas tbody tr[data-index] {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            gap: 6px 10px;
            align-items: start;
            padding: 12px;
            margin-bottom: 0;
            border: 0;
            border-bottom: 10px solid transparent;
            border-radius: 12px;
            background: var(--tema-superficie);
            background-clip: padding-box;
            box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tema-texto) 14%, transparent);
            box-sizing: border-box;
            scroll-margin-top: 180px;
            scroll-margin-bottom: 140px;
          }
          .tabla-catalogo--tarjetas tbody tr[data-index]:hover {
            background: var(--tema-fila-hover);
          }
          .tabla-catalogo--tarjetas tbody tr[data-index][data-seleccionada="true"] {
            background: var(--tema-fila-seleccionada);
            background-clip: padding-box;
            box-shadow: inset 0 0 0 1px var(--tema-acento);
          }
          .tabla-catalogo--tarjetas tbody td {
            display: block;
            border-bottom: 0;
            padding: 0;
            min-width: 0;
            max-width: none;
          }
          .tabla-catalogo--tarjetas tbody td.nombre {
            grid-column: 1;
            grid-row: 1;
            font-size: .9375rem;
            font-weight: 600;
            line-height: 1.3;
            overflow-wrap: anywhere;
            word-break: break-word;
          }
          .tabla-catalogo--tarjetas tbody td.precio {
            grid-column: 2;
            grid-row: 1;
            text-align: end;
            font-size: .9375rem;
            font-weight: 600;
            white-space: normal;
          }
          .tabla-catalogo--tarjetas tbody td.precio .por-peso-unidad {
            display: block;
            white-space: nowrap;
            font-size: .75rem;
            font-weight: 400;
          }
          .tabla-catalogo--tarjetas tbody td.precio .unidad-simple,
          .tabla-catalogo--tarjetas tbody td.precio .por-peso-marca {
            display: none;
          }
          .tabla-catalogo--tarjetas tbody td.sku {
            grid-column: 1;
            grid-row: 2;
            font-size: .8125rem;
            overflow: hidden;
          }
          .tabla-catalogo--stock.tabla-catalogo--tarjetas tbody tr[data-index]:not(:has(td.col-stock)) td.sku,
          .tabla-catalogo--precios.tabla-catalogo--tarjetas tbody td.sku,
          .tabla-catalogo--tarjetas tbody td.sku:has(.codigo-inline-form) {
            grid-column: 1 / -1;
          }
          .tabla-catalogo--tarjetas .codigo-valor,
          .tabla-catalogo--tarjetas .sku-interno {
            white-space: normal;
            overflow-wrap: anywhere;
          }
          .tabla-catalogo--tarjetas .codigo-inline-form {
            min-width: 0;
            width: 100%;
          }
          .tabla-catalogo--tarjetas tbody td.col-stock {
            grid-column: 2;
            grid-row: 2;
            text-align: end;
            font-size: .875rem;
          }
          .tabla-catalogo--tarjetas tbody td.col-stock::before {
            content: "Stock: ";
            font-weight: 400;
            color: var(--tema-texto-suave);
          }
          .tabla-catalogo--tarjetas tbody td.col-costo,
          .tabla-catalogo--tarjetas tbody td.col-recargo,
          .tabla-catalogo--tarjetas tbody td.col-ganancia,
          .tabla-catalogo--tarjetas tbody td.col-minimo {
            display: none;
          }
          .tabla-catalogo--precios.tabla-catalogo--tarjetas tbody td.sku {
            font-size: .875rem;
          }
          .tabla-catalogo--precios.tabla-catalogo--tarjetas tbody td.col-ganancia {
            display: flex;
            flex-wrap: wrap;
            align-items: baseline;
            justify-content: space-between;
            gap: 4px 8px;
            grid-column: 1 / -1;
            grid-row: 3;
            padding-top: 6px;
            border-top: 1px solid var(--tema-linea);
            text-align: start;
            font-size: .8125rem;
            white-space: normal;
          }
          .tabla-catalogo--precios.tabla-catalogo--tarjetas tbody td.col-ganancia::before {
            content: "Ganancia: ";
            font-weight: 400;
            color: var(--tema-texto-suave);
          }
          .tabla-catalogo--precios.tabla-catalogo--tarjetas tbody td.col-ganancia .margen-neto-detalle {
            font-size: .75rem;
            color: var(--tema-texto-suave);
          }
          .tabla-catalogo--precios.tabla-catalogo--tarjetas tbody td.col-ganancia .badge-alerta-margen {
            display: inline-block;
            padding: 1px 7px;
            border-radius: 999px;
            background: var(--estado-peligro-tint);
            color: var(--estado-peligro);
            font-size: .75rem;
            font-weight: 600;
            white-space: nowrap;
          }
          .tabla-catalogo--tarjetas tbody td.celda-accion-rapida {
            width: auto;
            grid-column: 1 / -1;
            grid-row: 3;
            display: flex;
            justify-content: flex-end;
            padding-top: 8px;
            margin-top: 2px;
            border-top: 1px solid var(--tema-linea);
          }
          .tabla-catalogo--tarjetas .btn-ingreso-rapido {
            width: 100%;
            min-height: 44px;
            padding: .45rem .95rem;
            font-size: .875rem;
          }
        }
      `}</style>
    </>
  );
}
