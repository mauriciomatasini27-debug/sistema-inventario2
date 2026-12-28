export type TonoEstadoEntidad = "ok" | "aviso" | "vivo" | "pendiente" | "peligro";

export interface DatosFilaEntidad {
  titulo: string;
  valor?: string;
  codigo?: string;
  subtitulo?: string;
  estadoTexto?: string;
  estadoTono?: TonoEstadoEntidad;
  href?: string;
  interactivo?: boolean;
  mostrarChevron?: boolean;
  id?: string;
  clase?: string;
  datos?: Record<string, string>;
  alClick?: () => void;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function crearChevron(): HTMLSpanElement {
  const wrap = document.createElement("span");
  wrap.className = "fila-entidad-chevron";
  wrap.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("fill", "currentColor");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute(
    "d",
    "M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z",
  );
  svg.appendChild(path);
  wrap.appendChild(svg);
  return wrap;
}

export function crearFilaEntidad(datos: DatosFilaEntidad): HTMLElement {
  const esInteractivo = Boolean(datos.interactivo || datos.alClick);
  const el: HTMLElement = datos.href
    ? document.createElement("a")
    : esInteractivo
      ? document.createElement("button")
      : document.createElement("div");

  if (el instanceof HTMLAnchorElement && datos.href) {
    el.href = datos.href;
  } else if (el instanceof HTMLButtonElement) {
    el.type = "button";
  }

  el.className = datos.clase ? `fila-inset fila-entidad ${datos.clase}` : "fila-inset fila-entidad";
  if (datos.id) el.id = datos.id;
  if (datos.datos) {
    for (const [k, v] of Object.entries(datos.datos)) {
      el.setAttribute(`data-${k}`, v);
    }
  }
  if (datos.alClick) {
    el.addEventListener("click", datos.alClick);
  }

  const cuerpo = document.createElement("span");
  cuerpo.className = "fila-entidad-cuerpo";

  const l1 = document.createElement("span");
  l1.className = "fila-entidad-linea-1";

  const titulo = document.createElement("span");
  titulo.className = "fila-entidad-titulo";
  titulo.textContent = datos.titulo;
  l1.appendChild(titulo);

  if (datos.valor) {
    const valor = document.createElement("span");
    valor.className = "fila-entidad-valor tnum";
    valor.textContent = datos.valor;
    l1.appendChild(valor);
  }

  cuerpo.appendChild(l1);

  if (datos.codigo || datos.subtitulo || datos.estadoTexto) {
    const l2 = document.createElement("span");
    l2.className = "fila-entidad-linea-2";

    const meta = document.createElement("span");
    meta.className = "fila-entidad-meta";

    if (datos.codigo) {
      const cod = document.createElement("span");
      cod.className = "fila-entidad-codigo tnum";
      cod.textContent = datos.codigo;
      meta.appendChild(cod);
    }

    if (datos.subtitulo) {
      const sub = document.createElement("span");
      sub.className = "fila-entidad-subtitulo";
      sub.textContent = datos.subtitulo;
      meta.appendChild(sub);
    }

    l2.appendChild(meta);

    if (datos.estadoTexto) {
      const badge = document.createElement("span");
      const tono = datos.estadoTono ?? "pendiente";
      badge.className = `fila-entidad-badge estado-${tono}`;
      badge.textContent = datos.estadoTexto;
      l2.appendChild(badge);
    }

    cuerpo.appendChild(l2);
  }

  el.appendChild(cuerpo);

  const conChevron = datos.mostrarChevron ?? Boolean(datos.href || esInteractivo);
  if (conChevron) {
    el.appendChild(crearChevron());
  }

  return el;
}
