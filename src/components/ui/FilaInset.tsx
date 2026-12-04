import type { ReactNode } from "react";

interface Props {
  titulo: string;
  detalle?: string;
  href?: string;
  onClick?: () => void;
  inicio?: ReactNode;
  extra?: ReactNode;
  clase?: string;
}

export function FilaInset({
  titulo,
  detalle,
  href,
  onClick,
  inicio,
  extra,
  clase,
}: Props) {
  const clases = clase ? `fila-inset ${clase}` : "fila-inset";

  if (href) {
    return (
      <a href={href} className={clases}>
        {inicio && <span className="fila-inset-inicio">{inicio}</span>}
        <span className="fila-inset-cuerpo">
          <span className="fila-inset-titulo">{titulo}</span>
          {detalle && <span className="fila-inset-detalle">{detalle}</span>}
        </span>
        {extra && <span className="fila-inset-extra">{extra}</span>}
      </a>
    );
  }

  if (onClick) {
    return (
      <button type="button" className={clases} onClick={onClick}>
        {inicio && <span className="fila-inset-inicio">{inicio}</span>}
        <span className="fila-inset-cuerpo">
          <span className="fila-inset-titulo">{titulo}</span>
          {detalle && <span className="fila-inset-detalle">{detalle}</span>}
        </span>
        {extra && <span className="fila-inset-extra">{extra}</span>}
      </button>
    );
  }

  return (
    <div className={clases}>
      {inicio && <span className="fila-inset-inicio">{inicio}</span>}
      <div className="fila-inset-cuerpo">
        <span className="fila-inset-titulo">{titulo}</span>
        {detalle && <span className="fila-inset-detalle">{detalle}</span>}
      </div>
      {extra && <div className="fila-inset-extra">{extra}</div>}
    </div>
  );
}

export default FilaInset;
