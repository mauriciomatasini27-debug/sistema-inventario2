import type { KpiInteractivoItem } from "../../lib/barra-kpi.js";

interface Props {
  etiquetaAria: string;
  items: KpiInteractivoItem[];
  valorActivo?: string;
  permitirDeseleccion?: boolean;
  alSeleccionar?: (valor: string) => void;
  clase?: string;
}

export function BarraKpiInteractiva({
  etiquetaAria,
  items,
  valorActivo,
  permitirDeseleccion = false,
  alSeleccionar,
  clase,
}: Props) {
  return (
    <div
      className={clase ? `barra-kpi ${clase}` : "barra-kpi"}
      role="group"
      aria-label={etiquetaAria}
    >
      {items.map((item) => {
        const activo = item.activo ?? (valorActivo !== undefined && item.valor === valorActivo);
        if (item.href) {
          return (
            <a
              key={item.valor}
              href={item.href}
              className="kpi-item"
              data-kpi-valor={item.valor}
              data-tono={item.tono}
              aria-current={activo ? "true" : undefined}
            >
              <span id={item.cifraId} className="kpi-item-valor tnum" data-kpi-cifra>
                {item.cifra}
              </span>
              <span className="kpi-item-etiqueta" data-kpi-etiqueta>
                {item.etiqueta}
              </span>
            </a>
          );
        }
        return (
          <button
            key={item.valor}
            type="button"
            className="kpi-item"
            data-kpi-valor={item.valor}
            data-tono={item.tono}
            aria-pressed={activo}
            onClick={() => {
              const siguiente = permitirDeseleccion && activo ? "" : item.valor;
              alSeleccionar?.(siguiente);
            }}
          >
            <span id={item.cifraId} className="kpi-item-valor tnum" data-kpi-cifra>
              {item.cifra}
            </span>
            <span className="kpi-item-etiqueta" data-kpi-etiqueta>
              {item.etiqueta}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export default BarraKpiInteractiva;
