export type TonoKpi = "neutro" | "pendiente" | "aviso" | "peligro" | "ok";

export interface EstadoPillKpi {
  readonly id: string;
  readonly valor?: string | number | undefined;
  readonly tono?: TonoKpi | undefined;
  readonly oculto?: boolean | undefined;
  readonly activo?: boolean | undefined;
  readonly cargando?: boolean | undefined;
  readonly error?: boolean | undefined;
}

export interface FuncionKpiCard {
  readonly id: string;
  readonly domId?: string | undefined;
  readonly titulo: string;
  readonly valorInicial: string | number;
  readonly tonoInicial?: TonoKpi | undefined;
  readonly icono?: string | undefined;
  readonly href?: string | undefined;
  readonly accionModalId?: string | undefined;
  readonly accionModalDetent?: "medium" | "large" | undefined;
  readonly esToggle?: boolean | undefined;
  readonly esAccion?: boolean | undefined;
  readonly bloqueadoPlan?: boolean | undefined;
  readonly cargando?: boolean | undefined;
  readonly ocultoInicial?: boolean | undefined;
  readonly activo?: boolean | undefined;
  readonly soloDueno?: boolean | undefined;
}

export interface NodoKpiMinimo {
  hidden: boolean;
  dataset: Record<string, string | undefined>;
  textContent: string | null;
  tagName?: string | undefined;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute?(name: string): boolean;
  querySelector(selector: string): NodoKpiMinimo | Element | null;
}

export interface RaizKpiMinima {
  querySelector(selector: string): NodoKpiMinimo | Element | null;
}

function esNodoKpi(el: unknown): el is NodoKpiMinimo {
  return (
    typeof el === "object" &&
    el !== null &&
    "hidden" in el &&
    "dataset" in el &&
    "setAttribute" in el &&
    "removeAttribute" in el &&
    "querySelector" in el
  );
}

export function escaparSelectorKpi(id: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(id);
  }
  return id.replace(/["\\\]]/g, "\\$&");
}

export function sanitizarHrefSeguro(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const limpio = href.trim();
  if (limpio === "") return undefined;
  const esRutaInterna = limpio[0] === "/" && limpio[1] !== "/";
  if (esRutaInterna || limpio[0] === "?" || limpio[0] === "#") {
    return limpio;
  }
  try {
    const url = new URL(limpio);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function resolverTonoKpi(cantidad: number, tonoConPendientes: TonoKpi): TonoKpi {
  if (!Number.isFinite(cantidad) || cantidad <= 0) {
    return "neutro";
  }
  return tonoConPendientes;
}

export function filtrarFuncionesPorRol(
  funciones: readonly FuncionKpiCard[],
  esDueno: boolean,
): FuncionKpiCard[] {
  return funciones.filter((f) => Boolean(esDueno) || !f.soloDueno);
}

function sincronizarEstadoActivo(card: NodoKpiMinimo, activo: boolean): void {
  if (activo) {
    card.dataset.activo = "true";
  } else {
    card.removeAttribute("data-activo");
  }

  const etiqueta = (card.tagName ?? "").toUpperCase();
  const esBotonModal = Boolean(card.hasAttribute?.("data-abrir-hoja"));
  if (etiqueta === "BUTTON" && !esBotonModal) {
    card.setAttribute("aria-pressed", activo ? "true" : "false");
  } else if (etiqueta === "A") {
    if (activo) {
      card.setAttribute("aria-current", "page");
    } else {
      card.removeAttribute("aria-current");
    }
  }
}

export function aplicarEstadoPillKpi(raiz: RaizKpiMinima, estado: EstadoPillKpi): boolean {
  const idEscapado = escaparSelectorKpi(estado.id);
  const cardCruda = raiz.querySelector(`[data-kpi-pill="${idEscapado}"]`);
  if (!esNodoKpi(cardCruda)) return false;
  const card = cardCruda;

  const valorCrudo = card.querySelector("[data-kpi-valor]");
  const nodoValor = esNodoKpi(valorCrudo) ? valorCrudo : null;
  const skelCrudo = card.querySelector("[data-kpi-skel]");
  const skel = esNodoKpi(skelCrudo) ? skelCrudo : null;
  const cargandoCrudo = card.querySelector("[data-kpi-cargando]");
  const nodoCargando = esNodoKpi(cargandoCrudo) ? cargandoCrudo : null;

  if (typeof estado.oculto === "boolean") {
    card.hidden = estado.oculto;
  }

  if (estado.cargando === true) {
    card.setAttribute("aria-busy", "true");
    card.removeAttribute("data-kpi-estado");
    if (skel) skel.hidden = false;
    if (nodoCargando) nodoCargando.hidden = false;
    if (nodoValor) nodoValor.hidden = true;
    return true;
  }

  card.removeAttribute("aria-busy");
  if (skel) skel.hidden = true;
  if (nodoCargando) nodoCargando.hidden = true;
  if (nodoValor) nodoValor.hidden = false;

  if (estado.error === true) {
    if (nodoValor) nodoValor.textContent = "—";
    card.dataset.kpiTono = "neutro";
    card.dataset.kpiEstado = "error";
    return true;
  }

  card.removeAttribute("data-kpi-estado");

  if (nodoValor && estado.valor !== undefined) {
    nodoValor.textContent = String(estado.valor);
  }

  if (estado.tono) {
    card.dataset.kpiTono = estado.tono;
  }

  if (typeof estado.activo === "boolean") {
    sincronizarEstadoActivo(card, estado.activo);
  }

  return true;
}

export function hidratarPillsKpi(
  raiz: RaizKpiMinima,
  estados: readonly EstadoPillKpi[],
): number {
  let actualizadas = 0;
  for (const estado of estados) {
    if (aplicarEstadoPillKpi(raiz, estado)) actualizadas += 1;
  }
  return actualizadas;
}
