// PROTOTIPO (desechable) — hojas inferiores nativas (<dialog>.showModal(), decisión #572)
// con detents medium (~58 dvh) y large (~92 dvh), cierre explícito 44×44 y estado en memoria.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icono } from "./IconosReact.js";
import {
  CATEGORIAS_ORDEN,
  esStockBajo,
  formatearPesosProto,
  redondearConPaso,
  type CategoriaProducto,
  type ProductoProto,
  type ReglasPrecioProto,
} from "./datos.js";

export type DetentHoja = "medium" | "large";

export function HojaBase({
  abierta,
  titulo,
  subtitulo,
  detentInicial = "medium",
  permitirExpandir = true,
  alCerrar,
  children,
}: {
  abierta: boolean;
  titulo: string;
  subtitulo?: string | undefined;
  detentInicial?: DetentHoja;
  permitirExpandir?: boolean;
  alCerrar: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [detent, setDetent] = useState<DetentHoja>(detentInicial);

  useEffect(() => {
    setDetent(detentInicial);
  }, [abierta, detentInicial]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (abierta && !dlg.open) {
      dlg.showModal();
    } else if (!abierta && dlg.open) {
      dlg.close();
    }
  }, [abierta]);

  if (!abierta) return null;

  return (
    <dialog
      ref={ref}
      className={`pp-sheet pp-sheet--${detent}`}
      aria-label={titulo}
      onCancel={(e) => {
        e.preventDefault();
        alCerrar();
      }}
      onClick={(e) => {
        if (e.target === ref.current) alCerrar();
      }}
    >
      <div className="pp-sheet-handle-wrap">
        <span className="pp-sheet-handle" aria-hidden="true" />
      </div>
      <div className="pp-sheet-head">
        <div className="pp-sheet-head-txt">
          <h2>{titulo}</h2>
          {subtitulo ? <p className="pp-sheet-sub">{subtitulo}</p> : null}
        </div>
        <div className="pp-sheet-head-btns">
          {permitirExpandir ? (
            <button
              type="button"
              className="pp-ico-btn modo-control"
              onClick={() => setDetent((d) => (d === "medium" ? "large" : "medium"))}
              aria-label={detent === "medium" ? "Expandir hoja completa" : "Reducir hoja a mitad"}
              title={detent === "medium" ? "Expandir" : "Reducir"}
            >
              <Icono nombre={detent === "medium" ? "expandir" : "contraer"} tamano={18} />
            </button>
          ) : null}
          <button
            type="button"
            className="pp-ico-btn modo-control"
            onClick={alCerrar}
            aria-label="Cerrar hoja"
          >
            <Icono nombre="cerrar" tamano={18} />
          </button>
        </div>
      </div>
      <div className="pp-sheet-body">{children}</div>
    </dialog>
  );
}

export type AccionProductoDetalle = "ninguna" | "ingreso" | "conteo" | "codigo" | "precio" | "umbral";

export function ContenidoDetalleProducto({
  producto,
  rol,
  reglas,
  conPestanas = false,
  accionInicial = "ninguna",
  alActualizar,
  alNotificar,
}: {
  producto: ProductoProto;
  rol: "dueno" | "empleado";
  reglas: ReglasPrecioProto;
  conPestanas?: boolean;
  accionInicial?: AccionProductoDetalle;
  alActualizar: (sku: string, cambios: Partial<ProductoProto>, resumenAccion: string) => void;
  alNotificar: (texto: string) => void;
}) {
  const [tab, setTab] = useState<"resumen" | "lotes" | "precio">("resumen");
  const [modo, setModo] = useState<AccionProductoDetalle>(accionInicial);
  const [cantIngreso, setCantIngreso] = useState("6");
  const [loteNuevo, setLoteNuevo] = useState("");
  const [venceNuevo, setVenceNuevo] = useState("");
  const [stockConteo, setStockConteo] = useState(String(producto.stock));
  const [codigoBorrador, setCodigoBorrador] = useState(producto.codigo ?? "");
  const [precioBorrador, setPrecioBorrador] = useState(
    producto.precioVenta !== null ? String(producto.precioVenta) : "",
  );
  const [minBorrador, setMinBorrador] = useState(
    producto.minStock !== null ? String(producto.minStock) : "",
  );
  const [reponerBorrador, setReponerBorrador] = useState(
    producto.reorderQty !== null ? String(producto.reorderQty) : "",
  );
  const [avisoLocal, setAvisoLocal] = useState<string | null>(null);

  useEffect(() => {
    setModo(accionInicial);
    setStockConteo(String(producto.stock));
    setCodigoBorrador(producto.codigo ?? "");
    setPrecioBorrador(producto.precioVenta !== null ? String(producto.precioVenta) : "");
    setMinBorrador(producto.minStock !== null ? String(producto.minStock) : "");
    setReponerBorrador(producto.reorderQty !== null ? String(producto.reorderQty) : "");
    setAvisoLocal(null);
    if (rol === "empleado" && tab === "precio") setTab("resumen");
  }, [producto.sku, accionInicial, rol]);

  const esBajo = esStockBajo(producto);
  const sinStock = producto.stock <= 0;

  const guardarIngreso = () => {
    const n = Number.parseInt(cantIngreso, 10);
    if (!Number.isFinite(n) || n <= 0) {
      setAvisoLocal("Ingresá una cantidad mayor a 0.");
      return;
    }
    const lotes = [...producto.lotes];
    if (loteNuevo.trim() || venceNuevo) {
      lotes.unshift({
        id: `L-${Date.now()}`,
        codigoLote: loteNuevo.trim() || "LOTE-NUEVO",
        vence: venceNuevo || "2027-03-01",
        venceEnDias: 90,
        cantidad: n,
      });
    }
    alActualizar(
      producto.sku,
      { stock: producto.stock + n, lotes },
      `Ingreso +${n} u. en ${producto.nombre}`,
    );
    setModo("ninguna");
    setLoteNuevo("");
    setVenceNuevo("");
    setAvisoLocal(`+${n} unidades sumadas al stock (ahora ${producto.stock + n} u.).`);
  };

  const guardarConteo = () => {
    const n = Number.parseInt(stockConteo, 10);
    if (!Number.isFinite(n) || n < 0) {
      setAvisoLocal("El conteo tiene que ser 0 o mayor.");
      return;
    }
    const diff = n - producto.stock;
    alActualizar(
      producto.sku,
      { stock: n },
      `Conteo ${producto.sku}: ${n} u. (${diff >= 0 ? `+${diff}` : diff})`,
    );
    setModo("ninguna");
    setAvisoLocal(
      rol === "empleado"
        ? `Conteo registrado (${n} u.) — listo para revisar.`
        : `Conteo confirmado: stock actualizado a ${n} u.`,
    );
  };

  const guardarCodigo = () => {
    const limpio = codigoBorrador.trim() || null;
    alActualizar(
      producto.sku,
      { codigo: limpio },
      limpio ? `Código ${limpio} guardado` : `Código quitado de ${producto.sku}`,
    );
    setModo("ninguna");
    setAvisoLocal(limpio ? `Código actualizado: ${limpio}` : "Producto dejado sin código de barras.");
  };

  const guardarPrecio = () => {
    const n = Number(precioBorrador.replace(/[^\d.,]/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) {
      setAvisoLocal("Ingresá un precio válido mayor a 0.");
      return;
    }
    const nuevoRecargo =
      producto.costo && producto.costo > 0
        ? Math.round(((n - producto.costo) / producto.costo) * 100)
        : producto.recargoPct;
    alActualizar(
      producto.sku,
      { precioVenta: Math.round(n), recargoPct: nuevoRecargo },
      `Precio ${producto.sku} → ${formatearPesosProto(n)}`,
    );
    setModo("ninguna");
    setAvisoLocal(`Precio actualizado a ${formatearPesosProto(n)}.`);
  };

  const guardarUmbral = () => {
    const min = minBorrador.trim() === "" ? null : Number.parseInt(minBorrador, 10);
    const rep = reponerBorrador.trim() === "" ? null : Number.parseInt(reponerBorrador, 10);
    alActualizar(
      producto.sku,
      { minStock: min, reorderQty: rep },
      `Umbral ${producto.sku}: mín ${min ?? "—"} / rep ${rep ?? "—"}`,
    );
    setModo("ninguna");
    setAvisoLocal("Umbrales de alerta actualizados.");
  };

  const sugeridoPorRegla =
    producto.costo !== null
      ? redondearConPaso(
          producto.costo * (1 + reglas.recargoDefectoPct / 100),
          reglas.pasoRedondeo,
        )
      : null;

  const bloqueLotes = (
    <div className="pp-det-bloque">
      <div className="pp-det-bloque-head">
        <h3>Lotes FEFO</h3>
        <span className="pp-muted-sm">{producto.lotes.length} registrados</span>
      </div>
      {producto.lotes.length === 0 ? (
        <p className="pp-muted-sm">Sin lotes con vencimiento cargados.</p>
      ) : (
        <div className="pp-grupo-mini">
          {producto.lotes.map((l) => (
            <div key={l.id} className="pp-grupo-mini-row">
              <div>
                <strong>{l.codigoLote}</strong>
                <span className="pp-muted-sm">Vence {l.vence}</span>
              </div>
              <div className="pp-grupo-mini-der">
                <span className={`pp-pill tnum ${l.venceEnDias <= 7 ? "estado-aviso" : ""}`}>
                  {l.venceEnDias <= 7 ? `En ${l.venceEnDias} días` : `${l.cantidad} u.`}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const bloquePrecioDueno =
    rol === "dueno" ? (
      <div className="pp-det-bloque">
        <div className="pp-det-bloque-head">
          <h3>Precio y margen (solo Dueño)</h3>
        </div>
        <div className="pp-kv-grid">
          <div className="pp-kv">
            <span>Costo</span>
            <strong className="tnum">{formatearPesosProto(producto.costo)}</strong>
          </div>
          <div className="pp-kv">
            <span>Recargo</span>
            <strong className="tnum">
              {producto.recargoPct !== null ? `${producto.recargoPct}%` : "—"}
            </strong>
          </div>
          <div className="pp-kv">
            <span>Sugerido ({reglas.recargoDefectoPct}%)</span>
            <strong className="tnum">{formatearPesosProto(sugeridoPorRegla)}</strong>
          </div>
        </div>
        {conPestanas ? (
          <div className="pp-form-inline" style={{ marginTop: 12 }}>
            <label className="pp-field">
              <span>Nuevo precio de venta ($)</span>
              <input
                type="number"
                inputMode="decimal"
                value={precioBorrador}
                onChange={(e) => setPrecioBorrador(e.target.value)}
                placeholder={sugeridoPorRegla ? String(sugeridoPorRegla) : "Ej. 2500"}
              />
            </label>
            <div className="pp-btn-row">
              {sugeridoPorRegla ? (
                <button
                  type="button"
                  className="pp-btn pp-btn--sec modo-control"
                  onClick={() => setPrecioBorrador(String(sugeridoPorRegla))}
                >
                  Usar sugerido ({formatearPesosProto(sugeridoPorRegla)})
                </button>
              ) : null}
              <button
                type="button"
                className="pp-btn pp-btn--prim modo-control"
                onClick={guardarPrecio}
              >
                Aplicar precio
              </button>
            </div>
          </div>
        ) : null}
      </div>
    ) : null;

  return (
    <div className="pp-detalle">
      {/* Cabecera de métricas clave */}
      <div className="pp-det-resumen">
        <div className="pp-det-metric">
          <span className="pp-det-metric-lbl">Precio venta</span>
          <strong
            className={`pp-det-metric-val tnum ${producto.precioVenta === null ? "pp-txt-aviso" : ""}`}
          >
            {formatearPesosProto(producto.precioVenta)}
          </strong>
        </div>
        <div className="pp-det-metric">
          <span className="pp-det-metric-lbl">Stock actual</span>
          <strong
            className={`pp-det-metric-val tnum ${
              sinStock ? "pp-txt-peligro" : esBajo ? "pp-txt-aviso" : ""
            }`}
          >
            {producto.stock} u.
          </strong>
        </div>
        <div className="pp-det-metric">
          <span className="pp-det-metric-lbl">Mínimo</span>
          <strong className="pp-det-metric-val tnum">
            {producto.minStock !== null ? `${producto.minStock} u.` : "Sin fijar"}
          </strong>
        </div>
      </div>

      {/* Identificación rápida */}
      <div className="pp-det-meta-bar">
        <span className="pp-chip-meta">{producto.categoria}</span>
        <span className="pp-chip-meta tnum">SKU {producto.sku}</span>
        <span className={`pp-chip-meta tnum ${producto.codigo ? "" : "estado-aviso"}`}>
          {producto.codigo ?? "Sin código de barras"}
        </span>
      </div>

      {avisoLocal ? (
        <div className="pp-feedback-ok" role="status" aria-live="polite">
          <Icono nombre="check" tamano={16} />
          <span>{avisoLocal}</span>
        </div>
      ) : null}

      {/* Modo con pestañas internas (Variante C) vs grilla de acciones rápidas (Variante A/B) */}
      {conPestanas ? (
        <>
          <div className="pp-subtabs" role="tablist" aria-label="Detalle del producto">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "resumen"}
              className={`pp-subtab modo-control ${tab === "resumen" ? "is-active" : ""}`}
              onClick={() => setTab("resumen")}
            >
              Acciones
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "lotes"}
              className={`pp-subtab modo-control ${tab === "lotes" ? "is-active" : ""}`}
              onClick={() => setTab("lotes")}
            >
              Lotes ({producto.lotes.length})
            </button>
            {rol === "dueno" ? (
              <button
                type="button"
                role="tab"
                aria-selected={tab === "precio"}
                className={`pp-subtab modo-control ${tab === "precio" ? "is-active" : ""}`}
                onClick={() => setTab("precio")}
              >
                Precio
              </button>
            ) : null}
          </div>
          {tab === "lotes" ? bloqueLotes : null}
          {tab === "precio" ? bloquePrecioDueno : null}
        </>
      ) : null}

      {(!conPestanas || tab === "resumen") && (
        <>
          {/* Acciones rápidas en grilla 2×2 */}
          <div className="pp-det-acciones-grid">
            <button
              type="button"
              className={`pp-accion-tile modo-control ${modo === "ingreso" ? "is-active" : ""}`}
              onClick={() => setModo(modo === "ingreso" ? "ninguna" : "ingreso")}
            >
              <Icono nombre="ingreso" tamano={20} />
              <span>Ingreso</span>
            </button>
            <button
              type="button"
              className={`pp-accion-tile modo-control ${modo === "conteo" ? "is-active" : ""}`}
              onClick={() => setModo(modo === "conteo" ? "ninguna" : "conteo")}
            >
              <Icono nombre="conteo" tamano={20} />
              <span>Contar stock</span>
            </button>
            <button
              type="button"
              className={`pp-accion-tile modo-control ${modo === "codigo" ? "is-active" : ""}`}
              onClick={() => setModo(modo === "codigo" ? "ninguna" : "codigo")}
            >
              <Icono nombre="escanear" tamano={20} />
              <span>{producto.codigo ? "Editar código" : "Asignar código"}</span>
            </button>
            {rol === "dueno" && !conPestanas ? (
              <button
                type="button"
                className={`pp-accion-tile modo-control ${modo === "precio" ? "is-active" : ""}`}
                onClick={() => setModo(modo === "precio" ? "ninguna" : "precio")}
              >
                <Icono nombre="etiqueta" tamano={20} />
                <span>Ajustar precio</span>
              </button>
            ) : (
              <button
                type="button"
                className={`pp-accion-tile modo-control ${modo === "umbral" ? "is-active" : ""}`}
                onClick={() => setModo(modo === "umbral" ? "ninguna" : "umbral")}
              >
                <Icono nombre="alerta" tamano={20} />
                <span>Umbral alerta</span>
              </button>
            )}
          </div>

          {/* Mini-formularios contextuales dentro de la misma hoja (sin cambiar de página) */}
          {modo === "ingreso" && (
            <div className="pp-form-box">
              <h3>Registrar ingreso de mercadería</h3>
              <div className="pp-form-dos">
                <label className="pp-field">
                  <span>Cantidad que entra</span>
                  <input
                    type="number"
                    min="1"
                    inputMode="numeric"
                    value={cantIngreso}
                    onChange={(e) => setCantIngreso(e.target.value)}
                  />
                </label>
                <label className="pp-field">
                  <span>Lote (opcional)</span>
                  <input
                    type="text"
                    value={loteNuevo}
                    onChange={(e) => setLoteNuevo(e.target.value)}
                    placeholder="Ej. L-2612"
                  />
                </label>
              </div>
              <label className="pp-field">
                <span>Vencimiento FEFO (opcional)</span>
                <input
                  type="date"
                  value={venceNuevo}
                  onChange={(e) => setVenceNuevo(e.target.value)}
                />
              </label>
              <div className="pp-btn-row">
                <button
                  type="button"
                  className="pp-btn pp-btn--sec modo-control"
                  onClick={() => setModo("ninguna")}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="pp-btn pp-btn--prim modo-control"
                  onClick={guardarIngreso}
                >
                  Sumar al stock
                </button>
              </div>
            </div>
          )}

          {modo === "conteo" && (
            <div className="pp-form-box">
              <h3>Contar stock real</h3>
              <p className="pp-muted-sm">
                Sistema marca <strong className="tnum">{producto.stock} u.</strong>
                {rol === "empleado" ? " Tu conteo queda listo para revisar por el dueño." : ""}
              </p>
              <label className="pp-field">
                <span>Cantidad contada en góndola / depósito</span>
                <input
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={stockConteo}
                  onChange={(e) => setStockConteo(e.target.value)}
                />
              </label>
              <div className="pp-btn-row">
                <button
                  type="button"
                  className="pp-btn pp-btn--sec modo-control"
                  onClick={() => setModo("ninguna")}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="pp-btn pp-btn--prim modo-control"
                  onClick={guardarConteo}
                >
                  Guardar conteo
                </button>
              </div>
            </div>
          )}

          {modo === "codigo" && (
            <div className="pp-form-box">
              <h3>Código de barras</h3>
              <label className="pp-field">
                <span>EAN / código del producto</span>
                <input
                  type="text"
                  value={codigoBorrador}
                  onChange={(e) => setCodigoBorrador(e.target.value)}
                  placeholder="Escaneá o escribí el código"
                />
              </label>
              <div className="pp-btn-row">
                <button
                  type="button"
                  className="pp-btn pp-btn--sec modo-control"
                  onClick={() => {
                    setCodigoBorrador("7790895009999");
                    alNotificar("Código leído con cámara (demo)");
                  }}
                >
                  Simular escaneo
                </button>
                <button
                  type="button"
                  className="pp-btn pp-btn--prim modo-control"
                  onClick={guardarCodigo}
                >
                  Guardar código
                </button>
              </div>
            </div>
          )}

          {modo === "precio" && rol === "dueno" && (
            <div className="pp-form-box">
              <h3>Ajustar precio de venta</h3>
              <p className="pp-muted-sm">
                Costo: <strong className="tnum">{formatearPesosProto(producto.costo)}</strong> ·
                Sugerido ({reglas.recargoDefectoPct}%):{" "}
                <strong className="tnum">{formatearPesosProto(sugeridoPorRegla)}</strong>
              </p>
              <label className="pp-field">
                <span>Nuevo precio ($)</span>
                <input
                  type="number"
                  inputMode="decimal"
                  value={precioBorrador}
                  onChange={(e) => setPrecioBorrador(e.target.value)}
                />
              </label>
              <div className="pp-btn-row">
                <button
                  type="button"
                  className="pp-btn pp-btn--sec modo-control"
                  onClick={() => setModo("ninguna")}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="pp-btn pp-btn--prim modo-control"
                  onClick={guardarPrecio}
                >
                  Aplicar precio
                </button>
              </div>
            </div>
          )}

          {modo === "umbral" && (
            <div className="pp-form-box">
              <h3>Umbral de alerta</h3>
              <div className="pp-form-dos">
                <label className="pp-field">
                  <span>Stock mínimo</span>
                  <input
                    type="number"
                    min="0"
                    inputMode="numeric"
                    value={minBorrador}
                    onChange={(e) => setMinBorrador(e.target.value)}
                    placeholder="Vacío = auto"
                  />
                </label>
                <label className="pp-field">
                  <span>A reponer</span>
                  <input
                    type="number"
                    min="1"
                    inputMode="numeric"
                    value={reponerBorrador}
                    onChange={(e) => setReponerBorrador(e.target.value)}
                    placeholder="Ej. 12"
                  />
                </label>
              </div>
              <div className="pp-btn-row">
                <button
                  type="button"
                  className="pp-btn pp-btn--sec modo-control"
                  onClick={() => setModo("ninguna")}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="pp-btn pp-btn--prim modo-control"
                  onClick={guardarUmbral}
                >
                  Guardar umbral
                </button>
              </div>
            </div>
          )}

          {!conPestanas ? (
            <>
              {bloquePrecioDueno}
              {bloqueLotes}
              {rol === "dueno" && modo !== "umbral" ? (
                <button
                  type="button"
                  className="pp-link-fila modo-control"
                  onClick={() => setModo("umbral")}
                >
                  <span>Editar umbral de alerta (mínimo / a reponer)</span>
                  <Icono nombre="chevron" tamano={16} />
                </button>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

export function HojaAccionesSecundarias({
  abierta,
  pendientesCount,
  alCerrar,
  alElegir,
}: {
  abierta: boolean;
  pendientesCount: number;
  alCerrar: () => void;
  alElegir: (accion: "nuevo" | "escanear" | "importar" | "pendientes" | "conteo_rapido") => void;
}) {
  return (
    <HojaBase
      abierta={abierta}
      titulo="Acciones de catálogo"
      subtitulo="Todas en hoja inferior sin salir de Productos"
      detentInicial="medium"
      permitirExpandir={false}
      alCerrar={alCerrar}
    >
      <div className="pp-action-list">
        <button
          type="button"
          className="pp-action-row modo-control"
          onClick={() => alElegir("nuevo")}
        >
          <span className="pp-action-ico">
            <Icono nombre="mas" tamano={20} />
          </span>
          <span className="pp-action-txt">
            <strong>Agregar producto</strong>
            <small>Alta rápida con código, precio y stock inicial</small>
          </span>
          <Icono nombre="chevron" tamano={16} />
        </button>

        <button
          type="button"
          className="pp-action-row modo-control"
          onClick={() => alElegir("escanear")}
        >
          <span className="pp-action-ico">
            <Icono nombre="escanear" tamano={20} />
          </span>
          <span className="pp-action-txt">
            <strong>Escanear código de barras</strong>
            <small>Abre directo la ficha para ingreso o conteo</small>
          </span>
          <Icono nombre="chevron" tamano={16} />
        </button>

        <button
          type="button"
          className="pp-action-row modo-control"
          onClick={() => alElegir("importar")}
        >
          <span className="pp-action-ico">
            <Icono nombre="importar" tamano={20} />
          </span>
          <span className="pp-action-txt">
            <strong>Importar stock (CSV / Excel)</strong>
            <small>Antes en /panel/stock/importar — ahora acción aquí</small>
          </span>
          <Icono nombre="chevron" tamano={16} />
        </button>

        {pendientesCount > 0 ? (
          <button
            type="button"
            className="pp-action-row modo-control"
            onClick={() => alElegir("pendientes")}
          >
            <span className="pp-action-ico pp-action-ico--aviso">
              <Icono nombre="alerta" tamano={20} />
            </span>
            <span className="pp-action-txt">
              <strong>Revisar pendientes ({pendientesCount})</strong>
              <small>Productos sin precio o sin código de barras</small>
            </span>
            <Icono nombre="chevron" tamano={16} />
          </button>
        ) : null}
      </div>
    </HojaBase>
  );
}

export function HojaNuevoProducto({
  abierta,
  rol,
  reglas,
  alCerrar,
  alCrear,
}: {
  abierta: boolean;
  rol: "dueno" | "empleado";
  reglas: ReglasPrecioProto;
  alCerrar: () => void;
  alCrear: (nuevo: ProductoProto) => void;
}) {
  const [nombre, setNombre] = useState("");
  const [codigo, setCodigo] = useState("");
  const [categoria, setCategoria] = useState<CategoriaProducto>("Almacén");
  const [precio, setPrecio] = useState("");
  const [costo, setCosto] = useState("");
  const [stock, setStock] = useState("10");

  const sugerido =
    costo.trim() && Number(costo) > 0
      ? redondearConPaso(Number(costo) * (1 + reglas.recargoDefectoPct / 100), reglas.pasoRedondeo)
      : null;

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombre.trim()) return;
    const skuNum = String(Math.floor(100 + Math.random() * 899));
    const pref = categoria.slice(0, 3).toUpperCase();
    const pVenta = precio.trim() ? Math.round(Number(precio)) : sugerido;
    const cNum = costo.trim() ? Math.round(Number(costo)) : null;
    alCrear({
      sku: `${pref}-${skuNum}`,
      codigo: codigo.trim() || null,
      nombre: nombre.trim(),
      categoria,
      stock: Math.max(0, Number.parseInt(stock, 10) || 0),
      minStock: 5,
      reorderQty: 12,
      precioVenta: pVenta && Number.isFinite(pVenta) ? pVenta : null,
      costo: rol === "dueno" && cNum && Number.isFinite(cNum) ? cNum : null,
      recargoPct: rol === "dueno" ? reglas.recargoDefectoPct : null,
      lotes: [],
    });
    setNombre("");
    setCodigo("");
    setPrecio("");
    setCosto("");
    setStock("10");
    alCerrar();
  };

  return (
    <HojaBase
      abierta={abierta}
      titulo="Agregar producto"
      subtitulo="Si dejás el código vacío, se genera un SKU interno."
      detentInicial="large"
      alCerrar={alCerrar}
    >
      <form className="pp-form-stack" onSubmit={enviar}>
        <label className="pp-field">
          <span>Nombre *</span>
          <input
            type="text"
            required
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
            placeholder="Ej. Galletitas Criollitas 300 g"
          />
        </label>
        <div className="pp-form-dos">
          <label className="pp-field">
            <span>Categoría</span>
            <select
              value={categoria}
              onChange={(e) => setCategoria(e.target.value as CategoriaProducto)}
            >
              {CATEGORIAS_ORDEN.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="pp-field">
            <span>Stock inicial</span>
            <input
              type="number"
              min="0"
              inputMode="numeric"
              value={stock}
              onChange={(e) => setStock(e.target.value)}
            />
          </label>
        </div>
        <label className="pp-field">
          <span>Código de barras (opcional)</span>
          <input
            type="text"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            placeholder="779…"
          />
        </label>
        {rol === "dueno" ? (
          <div className="pp-form-dos">
            <label className="pp-field">
              <span>Costo ($)</span>
              <input
                type="number"
                min="0"
                inputMode="decimal"
                value={costo}
                onChange={(e) => setCosto(e.target.value)}
                placeholder="Ej. 1000"
              />
            </label>
            <label className="pp-field">
              <span>Precio venta ($)</span>
              <input
                type="number"
                min="0"
                inputMode="decimal"
                value={precio}
                onChange={(e) => setPrecio(e.target.value)}
                placeholder={sugerido ? `Sugerido ${sugerido}` : "Opcional"}
              />
            </label>
          </div>
        ) : (
          <label className="pp-field">
            <span>Precio venta ($, opcional)</span>
            <input
              type="number"
              min="0"
              inputMode="decimal"
              value={precio}
              onChange={(e) => setPrecio(e.target.value)}
              placeholder="Ej. 1500"
            />
          </label>
        )}
        <div className="pp-btn-row">
          <button type="button" className="pp-btn pp-btn--sec modo-control" onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className="pp-btn pp-btn--prim modo-control">
            Crear producto
          </button>
        </div>
      </form>
    </HojaBase>
  );
}

export function HojaImportarStock({
  abierta,
  alCerrar,
  alImportarDemo,
}: {
  abierta: boolean;
  alCerrar: () => void;
  alImportarDemo: () => void;
}) {
  const [paso, setPaso] = useState<"elegir" | "preview">("elegir");

  useEffect(() => {
    if (!abierta) setPaso("elegir");
  }, [abierta]);

  return (
    <HojaBase
      abierta={abierta}
      titulo="Importar stock"
      subtitulo="CSV o Excel · hasta 1.000 filas (ex /panel/stock/importar)"
      detentInicial="medium"
      alCerrar={alCerrar}
    >
      {paso === "elegir" ? (
        <div className="pp-form-stack">
          <p className="pp-muted-sm">
            La cantidad de cada fila se suma al stock actual; el precio se usa solo al crear un
            producto nuevo.
          </p>
          <div className="pp-dropzone">
            <Icono nombre="importar" tamano={24} />
            <strong>Subí tu archivo .csv o .xlsx</strong>
            <span className="pp-muted-sm">O probá la vista previa con un lote demo de 3 filas</span>
            <button
              type="button"
              className="pp-btn pp-btn--prim modo-control"
              onClick={() => setPaso("preview")}
            >
              Simular archivo (3 filas)
            </button>
          </div>
          <button
            type="button"
            className="pp-link-fila modo-control"
            onClick={() => setPaso("preview")}
          >
            <span>Descargar plantilla CSV de ejemplo</span>
            <Icono nombre="chevron" tamano={16} />
          </button>
        </div>
      ) : (
        <div className="pp-form-stack">
          <div className="pp-feedback-ok">
            <Icono nombre="check" tamano={16} />
            <span>Vista previa lista: 2 ingresos a existentes · 1 producto nuevo</span>
          </div>
          <div className="pp-grupo-mini">
            <div className="pp-grupo-mini-row">
              <div>
                <strong>Coca-Cola Sabor Original 2,25 L</strong>
                <span className="pp-muted-sm">BEB-001 · suma al stock</span>
              </div>
              <span className="pp-pill estado-ok tnum">+12 u.</span>
            </div>
            <div className="pp-grupo-mini-row">
              <div>
                <strong>Agua Mineral Villavicencio sin gas 2 L</strong>
                <span className="pp-muted-sm">BEB-003 · suma al stock</span>
              </div>
              <span className="pp-pill estado-ok tnum">+18 u.</span>
            </div>
            <div className="pp-grupo-mini-row">
              <div>
                <strong>Café Instantáneo La Virginia 170 g</strong>
                <span className="pp-muted-sm">Nuevo · $ 5.200</span>
              </div>
              <span className="pp-pill estado-pendiente tnum">+8 u.</span>
            </div>
          </div>
          <div className="pp-btn-row">
            <button
              type="button"
              className="pp-btn pp-btn--sec modo-control"
              onClick={() => setPaso("elegir")}
            >
              Volver
            </button>
            <button
              type="button"
              className="pp-btn pp-btn--prim modo-control"
              onClick={() => {
                alImportarDemo();
                alCerrar();
              }}
            >
              Confirmar y aplicar
            </button>
          </div>
        </div>
      )}
    </HojaBase>
  );
}

export function HojaEscaner({
  abierta,
  productos,
  alCerrar,
  alEncontrar,
}: {
  abierta: boolean;
  productos: readonly ProductoProto[];
  alCerrar: () => void;
  alEncontrar: (p: ProductoProto) => void;
}) {
  const muestras = productos.filter((p) => p.codigo !== null).slice(0, 3);
  return (
    <HojaBase
      abierta={abierta}
      titulo="Escanear código"
      subtitulo="Apuntá al código de barras para abrir la ficha directo"
      detentInicial="medium"
      permitirExpandir={false}
      alCerrar={alCerrar}
    >
      <div className="pp-form-stack">
        <div className="pp-scanner-mock">
          <div className="pp-scanner-frame" aria-hidden="true" />
          <span>Cámara de prueba (en el prototipo elegí un código abajo)</span>
        </div>
        <div className="pp-action-list">
          {muestras.map((p) => (
            <button
              key={p.sku}
              type="button"
              className="pp-action-row modo-control"
              onClick={() => {
                alEncontrar(p);
                alCerrar();
              }}
            >
              <span className="pp-action-ico">
                <Icono nombre="escanear" tamano={18} />
              </span>
              <span className="pp-action-txt">
                <strong>{p.nombre}</strong>
                <small className="tnum">{p.codigo}</small>
              </span>
              <Icono nombre="chevron" tamano={16} />
            </button>
          ))}
        </div>
      </div>
    </HojaBase>
  );
}

export type FiltroEstadoProto = "todos" | "bajo" | "sin_stock" | "pendientes";
export type OrdenCatalogoProto = "urgencia" | "nombre" | "stock_asc" | "precio_desc";

export function HojaFiltros({
  abierta,
  estado,
  categoria,
  orden,
  alCambiarEstado,
  alCambiarCategoria,
  alCambiarOrden,
  alLimpiar,
  alCerrar,
}: {
  abierta: boolean;
  estado: FiltroEstadoProto;
  categoria: CategoriaProducto | "Todas";
  orden: OrdenCatalogoProto;
  alCambiarEstado: (e: FiltroEstadoProto) => void;
  alCambiarCategoria: (c: CategoriaProducto | "Todas") => void;
  alCambiarOrden: (o: OrdenCatalogoProto) => void;
  alLimpiar: () => void;
  alCerrar: () => void;
}) {
  return (
    <HojaBase
      abierta={abierta}
      titulo="Filtros y orden"
      detentInicial="medium"
      permitirExpandir={false}
      alCerrar={alCerrar}
    >
      <div className="pp-form-stack">
        <div>
          <span className="pp-label-caps">Estado de stock</span>
          <div className="pp-chip-wrap">
            {(
              [
                ["todos", "Todos"],
                ["bajo", "Bajo mínimo"],
                ["sin_stock", "Sin stock"],
                ["pendientes", "Pendientes"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`pp-pill-btn modo-control ${estado === k ? "is-active" : ""}`}
                onClick={() => alCambiarEstado(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="pp-label-caps">Categoría</span>
          <div className="pp-chip-wrap">
            <button
              type="button"
              className={`pp-pill-btn modo-control ${categoria === "Todas" ? "is-active" : ""}`}
              onClick={() => alCambiarCategoria("Todas")}
            >
              Todas
            </button>
            {CATEGORIAS_ORDEN.map((c) => (
              <button
                key={c}
                type="button"
                className={`pp-pill-btn modo-control ${categoria === c ? "is-active" : ""}`}
                onClick={() => alCambiarCategoria(c)}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="pp-label-caps">Ordenar por</span>
          <div className="pp-chip-wrap">
            {(
              [
                ["urgencia", "Urgencia primero"],
                ["nombre", "Nombre A–Z"],
                ["stock_asc", "Menor stock"],
                ["precio_desc", "Mayor precio"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`pp-pill-btn modo-control ${orden === k ? "is-active" : ""}`}
                onClick={() => alCambiarOrden(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="pp-btn-row">
          <button type="button" className="pp-btn pp-btn--sec modo-control" onClick={alLimpiar}>
            Limpiar todo
          </button>
          <button type="button" className="pp-btn pp-btn--prim modo-control" onClick={alCerrar}>
            Ver resultados
          </button>
        </div>
      </div>
    </HojaBase>
  );
}
