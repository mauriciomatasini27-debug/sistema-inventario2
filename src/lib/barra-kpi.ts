export type TonoKpi = "ok" | "aviso" | "vivo" | "pendiente" | "peligro";

export interface KpiInteractivoItem {
  valor: string;
  etiqueta: string;
  cifra: string;
  cifraId?: string;
  tono?: TonoKpi;
  href?: string;
  activo?: boolean;
}

export interface ControlBarraKpi {
  establecerActivo(valor: string): void;
  actualizarCifra(valor: string, cifra: string): void;
  destruir(): void;
}

export interface OpcionesBarraKpi {
  permitirDeseleccion?: boolean;
  alSeleccionar?: (valor: string) => void;
}

export function conectarBarraKpi(
  raiz: HTMLElement,
  opciones: OpcionesBarraKpi = {},
): ControlBarraKpi {
  const botones = Array.from(raiz.querySelectorAll<HTMLButtonElement>("button[data-kpi-valor]"));
  const permitirDeseleccion =
    opciones.permitirDeseleccion ?? raiz.dataset.kpiDeseleccion === "true";
  const ac = new AbortController();
  const signal = ac.signal;

  const establecerActivo = (valor: string): void => {
    for (const boton of botones) {
      const activo = valor.length > 0 && boton.dataset.kpiValor === valor;
      boton.setAttribute("aria-pressed", activo ? "true" : "false");
    }
  };

  const actualizarCifra = (valor: string, cifra: string): void => {
    const item = raiz.querySelector<HTMLElement>(`[data-kpi-valor="${CSS.escape(valor)}"]`);
    const nodo = item?.querySelector<HTMLElement>("[data-kpi-cifra]");
    if (nodo) nodo.textContent = cifra;
  };

  for (const boton of botones) {
    boton.addEventListener(
      "click",
      () => {
        const valor = boton.dataset.kpiValor ?? "";
        const yaActivo = boton.getAttribute("aria-pressed") === "true";
        const siguiente = permitirDeseleccion && yaActivo ? "" : valor;
        establecerActivo(siguiente);
        opciones.alSeleccionar?.(siguiente);
        raiz.dispatchEvent(
          new CustomEvent("kpi:seleccion", {
            bubbles: true,
            detail: { valor: siguiente },
          }),
        );
      },
      { signal },
    );
  }

  return {
    establecerActivo,
    actualizarCifra,
    destruir(): void {
      ac.abort();
    },
  };
}
