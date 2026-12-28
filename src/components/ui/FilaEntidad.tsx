import type { TonoEstadoEntidad } from "../../lib/fila-entidad.js";

interface Props {
  titulo: string;
  valor?: string;
  codigo?: string;
  subtitulo?: string;
  estadoTexto?: string;
  estadoTono?: TonoEstadoEntidad;
  href?: string;
  onClick?: () => void;
  mostrarChevron?: boolean;
  clase?: string;
}

function Chevron() {
  return (
    <span className="fila-entidad-chevron" aria-hidden="true">
      <svg viewBox="0 0 256 256" width="16" height="16" fill="currentColor">
        <path d="M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z" />
      </svg>
    </span>
  );
}

export function FilaEntidad({
  titulo,
  valor,
  codigo,
  subtitulo,
  estadoTexto,
  estadoTono = "pendiente",
  href,
  onClick,
  mostrarChevron,
  clase,
}: Props) {
  const clases = clase ? `fila-inset fila-entidad ${clase}` : "fila-inset fila-entidad";
  const tieneLinea2 = Boolean(codigo || subtitulo || estadoTexto);
  const conChevron = mostrarChevron ?? Boolean(href || onClick);
  const badgeClase = `fila-entidad-badge estado-${estadoTono}`;

  const contenido = (
    <>
      <span className="fila-entidad-cuerpo">
        <span className="fila-entidad-linea-1">
          <span className="fila-entidad-titulo">{titulo}</span>
          {valor && <span className="fila-entidad-valor tnum">{valor}</span>}
        </span>
        {tieneLinea2 && (
          <span className="fila-entidad-linea-2">
            <span className="fila-entidad-meta">
              {codigo && <span className="fila-entidad-codigo tnum">{codigo}</span>}
              {subtitulo && <span className="fila-entidad-subtitulo">{subtitulo}</span>}
            </span>
            {estadoTexto && <span className={badgeClase}>{estadoTexto}</span>}
          </span>
        )}
      </span>
      {conChevron && <Chevron />}
    </>
  );

  if (href) {
    return (
      <a href={href} className={clases}>
        {contenido}
      </a>
    );
  }

  if (onClick) {
    return (
      <button type="button" className={clases} onClick={onClick}>
        {contenido}
      </button>
    );
  }

  return <div className={clases}>{contenido}</div>;
}

export default FilaEntidad;
