import { useRef, type KeyboardEvent } from "react";
import { resolverIndiceSegmento } from "../../lib/segmented-control.js";

export interface SegmentoItem {
  valor: string;
  etiqueta: string;
  href?: string;
}

interface Props {
  etiquetaAria: string;
  items: SegmentoItem[];
  valorActivo: string;
  alCambiar?: (valor: string) => void;
  clase?: string;
}

export function SegmentedControl({
  etiquetaAria,
  items,
  valorActivo,
  alCambiar,
  clase,
}: Props) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const esNavegacion = items.some((item) => Boolean(item.href));

  if (esNavegacion) {
    return (
      <nav
        className={clase ? `segmented-control ${clase}` : "segmented-control"}
        aria-label={etiquetaAria}
      >
        {items.map((item) => {
          const activo = item.valor === valorActivo;
          return (
            <a
              key={item.valor}
              href={item.href}
              className="segmented-item"
              data-valor={item.valor}
              aria-current={activo ? "page" : undefined}
            >
              {item.etiqueta}
            </a>
          );
        })}
      </nav>
    );
  }

  function manejarTecla(indice: number, ev: KeyboardEvent<HTMLButtonElement>) {
    const siguiente = resolverIndiceSegmento(indice, items.length, ev.key);
    if (siguiente === null) return;
    ev.preventDefault();
    refs.current[siguiente]?.focus();
    const item = items[siguiente];
    if (item) alCambiar?.(item.valor);
  }

  return (
    <div
      className={clase ? `segmented-control ${clase}` : "segmented-control"}
      role="tablist"
      aria-label={etiquetaAria}
    >
      {items.map((item, indice) => {
        const activo = item.valor === valorActivo;
        return (
          <button
            key={item.valor}
            ref={(el) => {
              refs.current[indice] = el;
            }}
            type="button"
            role="tab"
            className="segmented-item"
            data-valor={item.valor}
            aria-selected={activo}
            tabIndex={activo ? 0 : -1}
            onClick={() => alCambiar?.(item.valor)}
            onKeyDown={(ev) => manejarTecla(indice, ev)}
          >
            {item.etiqueta}
          </button>
        );
      })}
    </div>
  );
}

export default SegmentedControl;
