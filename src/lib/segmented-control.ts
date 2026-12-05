export interface TabSegmentoPort {
  focus(): void;
  setAttribute(nombre: string, valor: string): void;
  getAttribute(nombre: string): string | null;
  addEventListener(tipo: string, listener: (ev: Event) => void): void;
  removeEventListener(tipo: string, listener: (ev: Event) => void): void;
}

export interface ListaSegmentosPort {
  querySelectorAll<T = TabSegmentoPort>(selector: string): Iterable<T>;
}

export interface ControlSegmented {
  destruir(): void;
}

export function resolverIndiceSegmento(
  actual: number,
  total: number,
  tecla: string,
): number | null {
  if (total <= 0) return null;
  if (tecla === "ArrowRight") return (actual + 1) % total;
  if (tecla === "ArrowLeft") return (actual - 1 + total) % total;
  if (tecla === "Home") return 0;
  if (tecla === "End") return total - 1;
  return null;
}

export function conectarSegmentedControl(
  raiz: ListaSegmentosPort,
  alCambiar?: (valor: string, indice: number) => void,
): ControlSegmented {
  const tabs = Array.from(raiz.querySelectorAll<TabSegmentoPort>('[role="tab"]'));
  const limpiadores: Array<() => void> = [];

  function activar(indice: number, moverFoco: boolean): void {
    const objetivo = tabs[indice];
    if (!objetivo) return;
    tabs.forEach((tab, idx) => {
      const activo = idx === indice;
      tab.setAttribute("aria-selected", activo ? "true" : "false");
      tab.setAttribute("tabindex", activo ? "0" : "-1");
    });
    if (moverFoco) {
      objetivo.focus();
    }
    const valor = objetivo.getAttribute("data-valor") ?? String(indice);
    alCambiar?.(valor, indice);
  }

  tabs.forEach((tab, indice) => {
    const alClick = () => {
      activar(indice, false);
    };
    const alKeydown = (ev: { key?: string; preventDefault?: () => void }) => {
      const siguiente = resolverIndiceSegmento(indice, tabs.length, ev.key ?? "");
      if (siguiente === null) return;
      ev.preventDefault?.();
      activar(siguiente, true);
    };
    tab.addEventListener("click", alClick);
    tab.addEventListener("keydown", alKeydown);
    limpiadores.push(() => {
      tab.removeEventListener("click", alClick);
      tab.removeEventListener("keydown", alKeydown);
    });
  });

  return {
    destruir(): void {
      for (const fn of limpiadores) fn();
    },
  };
}
