export interface PillPort {
  setAttribute(nombre: string, valor: string): void;
  getAttribute(nombre: string): string | null;
  addEventListener(tipo: string, listener: (ev: Event) => void): void;
  removeEventListener(tipo: string, listener: (ev: Event) => void): void;
}

export interface TiraPillsPort {
  querySelectorAll<T = PillPort>(selector: string): Iterable<T>;
}

export interface ControlTiraPills {
  destruir(): void;
}

const FORMATO_CONTADOR = new Intl.NumberFormat("es-AR");

export function formatearContadorPill(cantidad?: number | null): string | null {
  if (typeof cantidad !== "number" || !Number.isFinite(cantidad)) {
    return null;
  }
  const entero = Math.max(0, Math.trunc(cantidad));
  return FORMATO_CONTADOR.format(entero);
}

export function conectarTiraPills(
  raiz: TiraPillsPort,
  alSeleccionar?: (valor: string) => void,
): ControlTiraPills {
  const pills = Array.from(raiz.querySelectorAll<PillPort>("[data-pill-valor]"));
  const limpiadores: Array<() => void> = [];

  pills.forEach((pill, indice) => {
    const alClick = () => {
      pills.forEach((item, idx) => {
        item.setAttribute("aria-pressed", idx === indice ? "true" : "false");
      });
      const valor = pill.getAttribute("data-pill-valor") ?? "";
      alSeleccionar?.(valor);
    };
    pill.addEventListener("click", alClick);
    limpiadores.push(() => {
      pill.removeEventListener("click", alClick);
    });
  });

  return {
    destruir(): void {
      for (const fn of limpiadores) fn();
    },
  };
}
