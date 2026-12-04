// PROTOTIPO (desechable) — Secciones secundarias de /panel/productos según #575:
// - Alertas (?seccion=alertas&sub=umbrales|destinatarios|historial) + upsell inline opcional
// - Precios (?seccion=precios&sub=lista|reglas, solo Dueño)
import { useState } from "react";
import { Icono } from "./IconosReact.js";
import {
  formatearPesosProto,
  redondearConPaso,
  type AlertaHistorialProto,
  type DestinatarioAlertaProto,
  type ProductoProto,
  type ReglasPrecioProto,
} from "./datos.js";

export type SubAlertas = "umbrales" | "destinatarios" | "historial";
export type SubPrecios = "lista" | "reglas";

export function VistaAlertas({
  estilo,
  rol,
  sub,
  productos,
  destinatarios,
  historial,
  alCambiarSub,
  alSeleccionarProducto,
  alAlternarPausaDest,
  alNotificar,
}: {
  estilo: "agrupado" | "denso" | "tarjetas";
  rol: "dueno" | "empleado";
  sub: SubAlertas;
  productos: readonly ProductoProto[];
  destinatarios: readonly DestinatarioAlertaProto[];
  historial: readonly AlertaHistorialProto[];
  alCambiarSub: (s: SubAlertas) => void;
  alSeleccionarProducto: (p: ProductoProto) => void;
  alAlternarPausaDest: (id: string) => void;
  alNotificar: (texto: string) => void;
}) {
  const [simularSinPlan, setSimularSinPlan] = useState(false);

  return (
    <div className={`pp-sec-wrap pp-sec-wrap--${estilo}`}>
      <div className="pp-subbar">
        <div className="pp-subpills" role="tablist" aria-label="Sub-vistas de Alertas">
          {(
            [
              ["umbrales", "Umbrales"],
              ["destinatarios", "Destinatarios"],
              ["historial", "Historial"],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={sub === k}
              className={`pp-pill-btn modo-control ${sub === k ? "is-active" : ""}`}
              onClick={() => alCambiarSub(k)}
            >
              {lbl}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="pp-ghost-mini modo-control"
          onClick={() => setSimularSinPlan((v) => !v)}
          title="Probar cómo se ve el upsell inline si el plan no incluye alertas"
        >
          {simularSinPlan ? "Ver con plan activo" : "Probar upsell"}
        </button>
      </div>

      {simularSinPlan ? (
        <section className="pp-upsell-card">
          <span className="pp-upsell-ico">
            <Icono nombre="candado" tamano={22} />
          </span>
          <h3>Alertas de stock bajo en tu WhatsApp</h3>
          <p>
            Recibí cada mañana los productos bajo mínimo con la cantidad sugerida para reponer y
            armá el pedido al proveedor en un toque.
          </p>
          {rol === "dueno" ? (
            <button
              type="button"
              className="pp-btn pp-btn--prim modo-control"
              onClick={() => alNotificar("Ir a /panel/ajustes?seccion=plan")}
            >
              Ver planes
            </button>
          ) : (
            <p className="pp-muted-sm">
              Consultá con el dueño del comercio para activar las alertas en su plan.
            </p>
          )}
        </section>
      ) : null}

      {!simularSinPlan && sub === "umbrales" && (
        <div className="pp-sec-col">
          <div className="pp-sec-banner">
            <span>Tocá un producto para ajustar su stock mínimo y cantidad a reponer.</span>
          </div>
          <div className={`pp-lista-sec pp-lista-sec--${estilo}`}>
            {productos.slice(0, 10).map((p) => (
              <button
                key={p.sku}
                type="button"
                className="pp-row-sec modo-control"
                onClick={() => alSeleccionarProducto(p)}
              >
                <div className="pp-row-sec-main">
                  <strong>{p.nombre}</strong>
                  <span className="pp-muted-sm">
                    {p.categoria} · Stock actual {p.stock} u.
                  </span>
                </div>
                <div className="pp-row-sec-end">
                  <span className="pp-pill tnum">
                    Mín {p.minStock ?? "auto"} · Rep {p.reorderQty ?? "—"}
                  </span>
                  <Icono nombre="chevron" tamano={16} />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {!simularSinPlan && sub === "destinatarios" && (
        <div className={`pp-lista-sec pp-lista-sec--${estilo}`}>
          {destinatarios.map((d) => (
            <div key={d.id} className="pp-row-sec pp-row-sec--static">
              <div className="pp-row-sec-main">
                <strong>
                  {d.nombre} <span className="pp-muted-sm">· {d.rol}</span>
                </strong>
                <span className="pp-muted-sm">
                  {d.canal} todos los días a las {d.hora}
                </span>
              </div>
              <div className="pp-row-sec-end">
                <button
                  type="button"
                  className={`pp-pill-btn modo-control ${d.pausado ? "estado-aviso" : "estado-ok"}`}
                  onClick={() => alAlternarPausaDest(d.id)}
                >
                  {d.pausado ? "Pausado" : "Activo"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!simularSinPlan && sub === "historial" && (
        <div className={`pp-lista-sec pp-lista-sec--${estilo}`}>
          {historial.map((h) => (
            <div key={h.id} className="pp-row-sec pp-row-sec--static">
              <div className="pp-row-sec-main">
                <strong>{h.producto}</strong>
                <span className="pp-muted-sm tnum">
                  {h.fecha} · Stock {h.stock}/{h.minimo} · {h.canal}
                </span>
              </div>
              <div className="pp-row-sec-end">
                {h.urgente ? <span className="pp-pill estado-peligro">Urgente</span> : null}
                <button
                  type="button"
                  className="pp-btn-xs modo-control"
                  onClick={() => alNotificar(`Armar pedido (${h.sku}) → /panel/proveedores`)}
                >
                  Armar pedido
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function VistaPrecios({
  estilo,
  sub,
  productos,
  reglas,
  alCambiarSub,
  alSeleccionarProducto,
  alAplicarAjusteMasivo,
  alGuardarReglas,
}: {
  estilo: "agrupado" | "denso" | "tarjetas";
  sub: SubPrecios;
  productos: readonly ProductoProto[];
  reglas: ReglasPrecioProto;
  alCambiarSub: (s: SubPrecios) => void;
  alSeleccionarProducto: (p: ProductoProto) => void;
  alAplicarAjusteMasivo: (porcentaje: number) => void;
  alGuardarReglas: (r: ReglasPrecioProto) => void;
}) {
  const [pctAjuste, setPctAjuste] = useState("10");
  const [recargo, setRecargo] = useState(String(reglas.recargoDefectoPct));
  const [paso, setPaso] = useState<1 | 10 | 50 | 100>(reglas.pasoRedondeo);
  const [topeSuba, setTopeSuba] = useState(String(reglas.topeSubaPct));
  const [topeBaja, setTopeBaja] = useState(String(reglas.topeBajaPct));
  const [ejemploCosto, setEjemploCosto] = useState("1000");

  const pctNum = Number(pctAjuste) || 0;
  const simCosto = Number(ejemploCosto) || 0;
  const simRecargo = Number(recargo) || 0;
  const simFinal = redondearConPaso(simCosto * (1 + simRecargo / 100), paso);

  return (
    <div className={`pp-sec-wrap pp-sec-wrap--${estilo}`}>
      <div className="pp-subbar">
        <div className="pp-subpills" role="tablist" aria-label="Sub-vistas de Precios">
          <button
            type="button"
            role="tab"
            aria-selected={sub === "lista"}
            className={`pp-pill-btn modo-control ${sub === "lista" ? "is-active" : ""}`}
            onClick={() => alCambiarSub("lista")}
          >
            Lista y ajustes
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sub === "reglas"}
            className={`pp-pill-btn modo-control ${sub === "reglas" ? "is-active" : ""}`}
            onClick={() => alCambiarSub("reglas")}
          >
            Reglas y recálculo
          </button>
        </div>
      </div>

      {sub === "lista" ? (
        <div className="pp-sec-col">
          <div className="pp-ajuste-rapido">
            <div className="pp-ajuste-rapido-txt">
              <strong>Ajuste porcentual rápido</strong>
              <span className="pp-muted-sm">Previsualizá antes de confirmar (en memoria)</span>
            </div>
            <div className="pp-ajuste-rapido-ctrl">
              <input
                type="number"
                className="pp-input-sm tnum"
                value={pctAjuste}
                onChange={(e) => setPctAjuste(e.target.value)}
                aria-label="Porcentaje de ajuste"
              />
              <span className="pp-muted-sm">%</span>
              <button
                type="button"
                className="pp-btn pp-btn--prim modo-control"
                onClick={() => alAplicarAjusteMasivo(pctNum)}
              >
                Aplicar +{pctNum}%
              </button>
            </div>
          </div>

          <div className={`pp-lista-sec pp-lista-sec--${estilo}`}>
            {productos.slice(0, 12).map((p) => {
              const preview =
                p.precioVenta !== null
                  ? redondearConPaso(p.precioVenta * (1 + pctNum / 100), reglas.pasoRedondeo)
                  : null;
              return (
                <button
                  key={p.sku}
                  type="button"
                  className="pp-row-sec modo-control"
                  onClick={() => alSeleccionarProducto(p)}
                >
                  <div className="pp-row-sec-main">
                    <strong>{p.nombre}</strong>
                    <span className="pp-muted-sm tnum">
                      Costo {formatearPesosProto(p.costo)} · Recargo{" "}
                      {p.recargoPct !== null ? `${p.recargoPct}%` : "—"}
                    </span>
                  </div>
                  <div className="pp-row-sec-end">
                    <div className="pp-precio-stack tnum">
                      <strong>{formatearPesosProto(p.precioVenta)}</strong>
                      {preview !== null && pctNum !== 0 ? (
                        <small className="pp-txt-acento">→ {formatearPesosProto(preview)}</small>
                      ) : null}
                    </div>
                    <Icono nombre="chevron" tamano={16} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="pp-reglas-card">
          <h3>Reglas de precio por defecto</h3>
          <p className="pp-muted-sm">
            Antes vivía en /panel/configuracion — ahora vive acá en Precios → Reglas y recálculo.
          </p>
          <div className="pp-form-dos">
            <label className="pp-field">
              <span>Recargo por defecto (%)</span>
              <input
                type="number"
                value={recargo}
                onChange={(e) => setRecargo(e.target.value)}
              />
            </label>
            <label className="pp-field">
              <span>Redondeo</span>
              <select
                value={paso}
                onChange={(e) => setPaso(Number(e.target.value) as 1 | 10 | 50 | 100)}
              >
                <option value={1}>$ 1</option>
                <option value={10}>$ 10</option>
                <option value={50}>$ 50</option>
                <option value={100}>$ 100</option>
              </select>
            </label>
          </div>
          <div className="pp-form-dos">
            <label className="pp-field">
              <span>Tope de suba (%)</span>
              <input
                type="number"
                value={topeSuba}
                onChange={(e) => setTopeSuba(e.target.value)}
              />
            </label>
            <label className="pp-field">
              <span>Tope de baja (%)</span>
              <input
                type="number"
                value={topeBaja}
                onChange={(e) => setTopeBaja(e.target.value)}
              />
            </label>
          </div>

          <div className="pp-simulador">
            <div>
              <span className="pp-label-caps">Simulador en vivo</span>
              <div className="pp-simulador-fila">
                <label className="pp-sim-lbl">
                  Costo $
                  <input
                    type="number"
                    className="pp-input-sm tnum"
                    value={ejemploCosto}
                    onChange={(e) => setEjemploCosto(e.target.value)}
                  />
                </label>
                <span>+{simRecargo}% (redondeo ${paso}) =</span>
                <strong className="pp-sim-res tnum">{formatearPesosProto(simFinal)}</strong>
              </div>
            </div>
          </div>

          <div className="pp-btn-row">
            <button
              type="button"
              className="pp-btn pp-btn--prim modo-control"
              onClick={() =>
                alGuardarReglas({
                  recargoDefectoPct: Math.max(0, Number(recargo) || 0),
                  pasoRedondeo: paso,
                  topeSubaPct: Math.max(0, Number(topeSuba) || 0),
                  topeBajaPct: Math.max(0, Number(topeBaja) || 0),
                })
              }
            >
              Guardar reglas
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
