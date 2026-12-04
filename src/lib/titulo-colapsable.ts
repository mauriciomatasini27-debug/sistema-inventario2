export interface ElementoTituloPort {
  setAttribute(nombre: string, valor: string): void;
  getBoundingClientRect?: () => { height: number };
}

export interface ContenedorScrollPort {
  style: { scrollPaddingTop: string };
}

export interface EntradaInterseccionPort {
  isIntersecting: boolean;
}

export interface ObservadorInterseccionPort {
  observe(objetivo: unknown): void;
  disconnect(): void;
}

export type CrearObservadorInterseccion = (
  callback: (entradas: EntradaInterseccionPort[]) => void,
  opciones?: { threshold?: number | number[]; rootMargin?: string },
) => ObservadorInterseccionPort;

export interface OpcionesTituloColapsable {
  sentinela: ElementoTituloPort;
  barra: ElementoTituloPort;
  raizScroll?: ContenedorScrollPort | null;
  altoBarra?: number;
  crearObservador?: CrearObservadorInterseccion;
  alCambiarEstado?: (colapsado: boolean) => void;
}

export interface ControlTituloColapsable {
  destruir(): void;
}

const ALTO_BARRA_DEFECTO = 52;

function resolverAltoBarra(barra: ElementoTituloPort, altoExplicito?: number): number {
  if (typeof altoExplicito === "number" && altoExplicito > 0) {
    return Math.round(altoExplicito);
  }
  const medido = barra.getBoundingClientRect?.().height ?? 0;
  return medido > 0 ? Math.round(medido) : ALTO_BARRA_DEFECTO;
}

export function conectarTituloColapsable(
  opciones: OpcionesTituloColapsable,
): ControlTituloColapsable {
  const {
    sentinela,
    barra,
    raizScroll = typeof document !== "undefined" ? document.documentElement : null,
    altoBarra,
    alCambiarEstado,
  } = opciones;

  const crearObservador: CrearObservadorInterseccion | null =
    opciones.crearObservador ??
    (typeof IntersectionObserver !== "undefined"
      ? (cb, opts) => new IntersectionObserver(cb as IntersectionObserverCallback, opts)
      : null);

  const alto = resolverAltoBarra(barra, altoBarra);
  if (raizScroll) {
    raizScroll.style.scrollPaddingTop = `${alto}px`;
  }

  let colapsado = false;
  barra.setAttribute("data-colapsado", "false");
  barra.setAttribute("aria-hidden", "true");

  function aplicarEstado(siguiente: boolean): void {
    if (siguiente === colapsado) return;
    colapsado = siguiente;
    barra.setAttribute("data-colapsado", siguiente ? "true" : "false");
    barra.setAttribute("aria-hidden", siguiente ? "false" : "true");
    alCambiarEstado?.(siguiente);
  }

  const observador = crearObservador
    ? crearObservador(
        (entradas) => {
          const ultima = entradas[entradas.length - 1];
          if (!ultima) return;
          aplicarEstado(!ultima.isIntersecting);
        },
        { threshold: 0 },
      )
    : null;

  observador?.observe(sentinela);

  return {
    destruir(): void {
      observador?.disconnect();
      if (raizScroll) {
        raizScroll.style.scrollPaddingTop = "";
      }
    },
  };
}
