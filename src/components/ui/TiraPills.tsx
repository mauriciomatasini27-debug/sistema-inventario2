import { formatearContadorPill } from "../../lib/tira-pills.js";

export interface PillFiltroItem {
  valor: string;
  etiqueta: string;
  cantidad?: number | null;
  href?: string;
}

interface Props {
  etiquetaAria: string;
  items: PillFiltroItem[];
  valorActivo: string;
  alSeleccionar?: (valor: string) => void;
  clase?: string;
}

export function TiraPills({
  etiquetaAria,
  items,
  valorActivo,
  alSeleccionar,
  clase,
}: Props) {
  return (
    <div
      className={clase ? `tira-pills ${clase}` : "tira-pills"}
      role="group"
      aria-label={etiquetaAria}
    >
      {items.map((item) => {
        const activa = item.valor === valorActivo;
        const contador = formatearContadorPill(item.cantidad);
        if (item.href) {
          return (
            <a
              key={item.valor}
              href={item.href}
              className="pill-filtro"
              data-pill-valor={item.valor}
              aria-current={activa ? "true" : undefined}
            >
              <span>{item.etiqueta}</span>
              {contador !== null && <span className="pill-contador">{contador}</span>}
            </a>
          );
        }
        return (
          <button
            key={item.valor}
            type="button"
            className="pill-filtro"
            data-pill-valor={item.valor}
            aria-pressed={activa}
            onClick={() => alSeleccionar?.(item.valor)}
          >
            <span>{item.etiqueta}</span>
            {contador !== null && <span className="pill-contador">{contador}</span>}
          </button>
        );
      })}
    </div>
  );
}

export default TiraPills;
