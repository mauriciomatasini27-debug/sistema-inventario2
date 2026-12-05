export type MotivoCierreHoja = "escape" | "backdrop" | "boton" | "programatico";

export interface FocoPort {
  focus(): void;
}

export interface DialogoHojaPort {
  open: boolean;
  showModal(): void;
  close(): void;
  addEventListener(tipo: string, listener: (ev: Event) => void): void;
  removeEventListener(tipo: string, listener: (ev: Event) => void): void;
  querySelectorAll<T = HTMLElement>(selector: string): Iterable<T>;
  querySelector<T = HTMLElement>(selector: string): T | null;
}

interface BotonCerrarPort {
  addEventListener(tipo: string, listener: (ev: Event) => void): void;
  removeEventListener(tipo: string, listener: (ev: Event) => void): void;
}

export interface OpcionesHojaModal {
  trigger?: FocoPort | null;
  focoInicial?: FocoPort | null;
  alCerrar?: (motivo: MotivoCierreHoja) => void;
  antesDeCerrar?: (motivo: Exclude<MotivoCierreHoja, "programatico">) => boolean;
}

export interface ControlHojaModal {
  abrir(triggerOverride?: FocoPort | null): void;
  cerrar(motivo?: MotivoCierreHoja): void;
  destruir(): void;
}

function capturarFocoActual(): FocoPort | null {
  if (typeof document === "undefined") return null;
  const activo = document.activeElement;
  return activo && typeof (activo as HTMLElement).focus === "function"
    ? (activo as HTMLElement)
    : null;
}

export function conectarHojaModal(
  dialogo: DialogoHojaPort,
  opciones: OpcionesHojaModal = {},
): ControlHojaModal {
  let triggerGuardado: FocoPort | null = null;
  let motivoPendiente: MotivoCierreHoja | null = null;
  let focoRestaurado = false;

  function restaurarFoco(): void {
    if (focoRestaurado) return;
    focoRestaurado = true;
    const objetivo = triggerGuardado;
    triggerGuardado = null;
    objetivo?.focus();
  }

  function finalizarCierre(motivo: MotivoCierreHoja): void {
    restaurarFoco();
    opciones.alCerrar?.(motivo);
  }

  function cerrar(motivo: MotivoCierreHoja = "programatico"): void {
    if (motivo !== "programatico" && opciones.antesDeCerrar?.(motivo) === false) {
      return;
    }
    motivoPendiente = motivo;
    if (dialogo.open) {
      dialogo.close();
      if (motivoPendiente !== null) {
        const m = motivoPendiente;
        motivoPendiente = null;
        finalizarCierre(m);
      }
    } else {
      motivoPendiente = null;
      finalizarCierre(motivo);
    }
  }

  function alCancelar(evento: { preventDefault?: () => void }): void {
    evento.preventDefault?.();
    cerrar("escape");
  }

  function alClick(evento: { target?: unknown }): void {
    if (evento.target === dialogo) {
      cerrar("backdrop");
    }
  }

  function alClose(): void {
    const m = motivoPendiente ?? "programatico";
    motivoPendiente = null;
    finalizarCierre(m);
  }

  function alClickCerrar(): void {
    cerrar("boton");
  }

  const botonesCerrar = Array.from(dialogo.querySelectorAll<BotonCerrarPort>("[data-hoja-cerrar]"));
  dialogo.addEventListener("cancel", alCancelar);
  dialogo.addEventListener("click", alClick);
  dialogo.addEventListener("close", alClose);
  for (const btn of botonesCerrar) {
    btn.addEventListener("click", alClickCerrar);
  }

  function abrir(triggerOverride?: FocoPort | null): void {
    triggerGuardado = triggerOverride !== undefined
      ? triggerOverride
      : (opciones.trigger ?? capturarFocoActual());
    focoRestaurado = false;
    motivoPendiente = null;
    if (!dialogo.open) {
      dialogo.showModal();
    }
    const foco = opciones.focoInicial ?? dialogo.querySelector<FocoPort>("[data-hoja-foco]");
    foco?.focus();
  }

  function destruir(): void {
    dialogo.removeEventListener("cancel", alCancelar);
    dialogo.removeEventListener("click", alClick);
    dialogo.removeEventListener("close", alClose);
    for (const btn of botonesCerrar) {
      btn.removeEventListener("click", alClickCerrar);
    }
  }

  return { abrir, cerrar, destruir };
}
