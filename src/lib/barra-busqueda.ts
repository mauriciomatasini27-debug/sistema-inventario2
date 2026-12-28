export interface ControlBarraBusqueda {
  limpiar(): void;
  setContador(texto: string): void;
  sincronizar(): void;
  destruir(): void;
}

export interface OpcionesBarraBusqueda {
  alCambiar?: (valor: string) => void;
  alEscanear?: () => void;
}

export function conectarBarraBusqueda(
  raiz: HTMLElement,
  opciones: OpcionesBarraBusqueda = {},
): ControlBarraBusqueda {
  const input = raiz.querySelector<HTMLInputElement>("[data-busqueda-input]");
  const btnLimpiar = raiz.querySelector<HTMLButtonElement>("[data-busqueda-limpiar]");
  const btnEscanear = raiz.querySelector<HTMLButtonElement>("[data-busqueda-escanear]");
  const contador = raiz.querySelector<HTMLElement>("[data-busqueda-contador]");
  const form = input?.closest("form") ?? null;
  const ac = new AbortController();
  const signal = ac.signal;

  const sincronizar = (): void => {
    if (!btnLimpiar || !input) return;
    btnLimpiar.hidden = input.value.length === 0;
  };

  const emitirCambio = (): void => {
    if (!input) return;
    sincronizar();
    opciones.alCambiar?.(input.value);
    raiz.dispatchEvent(
      new CustomEvent("busqueda:cambio", {
        bubbles: true,
        detail: { valor: input.value },
      }),
    );
  };

  const limpiar = (): void => {
    if (!input) return;
    input.value = "";
    sincronizar();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (input.isConnected) input.focus();
  };

  const setContador = (texto: string): void => {
    if (contador) contador.textContent = texto;
  };

  input?.addEventListener("input", emitirCambio, { signal });

  input?.addEventListener(
    "keydown",
    (ev) => {
      if (ev.key === "Escape" && input.value.length > 0) {
        ev.preventDefault();
        ev.stopPropagation();
        limpiar();
      }
    },
    { signal },
  );

  btnLimpiar?.addEventListener("click", limpiar, { signal });

  btnEscanear?.addEventListener(
    "click",
    () => {
      opciones.alEscanear?.();
      raiz.dispatchEvent(new CustomEvent("busqueda:escanear", { bubbles: true }));
    },
    { signal },
  );

  form?.addEventListener(
    "reset",
    () => {
      queueMicrotask(sincronizar);
    },
    { signal },
  );

  if (typeof window !== "undefined") {
    window.addEventListener("pageshow", sincronizar, { signal });
  }

  sincronizar();

  return {
    limpiar,
    setContador,
    sincronizar,
    destruir(): void {
      ac.abort();
    },
  };
}
