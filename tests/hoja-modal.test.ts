import { describe, expect, it, vi } from "vitest";
import { conectarHojaModal, type DialogoHojaPort, type FocoPort } from "../src/lib/hoja-modal.js";

function crearDialogoFalso(botonesCerrar: FakeBoton[] = []): DialogoHojaPort & {
  disparar: (tipo: string, ev?: Record<string, unknown>) => void;
  showModal: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  const listeners = new Map<string, Set<(ev: any) => void>>();
  const dialogo: any = {
    open: false,
    showModal: vi.fn(() => {
      dialogo.open = true;
    }),
    close: vi.fn(() => {
      if (!dialogo.open) return;
      dialogo.open = false;
      dialogo.disparar("close", {});
    }),
    addEventListener(tipo: string, fn: (ev: any) => void) {
      if (!listeners.has(tipo)) listeners.set(tipo, new Set());
      listeners.get(tipo)!.add(fn);
    },
    removeEventListener(tipo: string, fn: (ev: any) => void) {
      listeners.get(tipo)?.delete(fn);
    },
    querySelectorAll(selector: string) {
      if (selector === "[data-hoja-cerrar]") return botonesCerrar;
      return [];
    },
    querySelector() {
      return null;
    },
    disparar(tipo: string, ev: Record<string, unknown> = {}) {
      for (const fn of listeners.get(tipo) ?? []) fn(ev);
    },
  };
  return dialogo;
}

class FakeBoton {
  private listeners = new Map<string, Set<(ev: any) => void>>();
  addEventListener(tipo: string, fn: (ev: any) => void) {
    if (!this.listeners.has(tipo)) this.listeners.set(tipo, new Set());
    this.listeners.get(tipo)!.add(fn);
  }
  removeEventListener(tipo: string, fn: (ev: any) => void) {
    this.listeners.get(tipo)?.delete(fn);
  }
  click() {
    for (const fn of this.listeners.get("click") ?? []) fn({});
  }
}

describe("conectarHojaModal (<dialog>.showModal() compartida)", () => {
  it("abre con showModal() y restaura foco al trigger al cerrar", () => {
    const trigger: FocoPort = { focus: vi.fn() };
    const dialogo = crearDialogoFalso();
    const alCerrar = vi.fn();

    const hoja = conectarHojaModal(dialogo, { alCerrar });
    hoja.abrir(trigger);

    expect(dialogo.showModal).toHaveBeenCalledTimes(1);
    expect(dialogo.open).toBe(true);

    hoja.cerrar();
    expect(dialogo.close).toHaveBeenCalledTimes(1);
    expect(dialogo.open).toBe(false);
    expect(trigger.focus).toHaveBeenCalledTimes(1);
    expect(alCerrar).toHaveBeenCalledWith("programatico");
  });

  it("cierra con Escape (evento cancel), previene default y restaura foco", () => {
    const trigger: FocoPort = { focus: vi.fn() };
    const dialogo = crearDialogoFalso();
    const alCerrar = vi.fn();

    const hoja = conectarHojaModal(dialogo, { alCerrar });
    hoja.abrir(trigger);

    const preventDefault = vi.fn();
    dialogo.disparar("cancel", { preventDefault });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(dialogo.close).toHaveBeenCalledTimes(1);
    expect(trigger.focus).toHaveBeenCalledTimes(1);
    expect(alCerrar).toHaveBeenCalledWith("escape");
  });

  it("cierra al hacer click en el backdrop (target === dialogo) pero no en el contenido interno", () => {
    const trigger: FocoPort = { focus: vi.fn() };
    const dialogo = crearDialogoFalso();
    const alCerrar = vi.fn();

    const hoja = conectarHojaModal(dialogo, { alCerrar });
    hoja.abrir(trigger);

    dialogo.disparar("click", { target: {} });
    expect(dialogo.open).toBe(true);
    expect(alCerrar).not.toHaveBeenCalled();

    dialogo.disparar("click", { target: dialogo });
    expect(dialogo.open).toBe(false);
    expect(trigger.focus).toHaveBeenCalledTimes(1);
    expect(alCerrar).toHaveBeenCalledWith("backdrop");
  });

  it("cierra al presionar botón explícito [data-hoja-cerrar] y restaura foco", () => {
    const trigger: FocoPort = { focus: vi.fn() };
    const btnCerrar = new FakeBoton();
    const dialogo = crearDialogoFalso([btnCerrar]);
    const alCerrar = vi.fn();

    const hoja = conectarHojaModal(dialogo, { alCerrar });
    hoja.abrir(trigger);

    btnCerrar.click();
    expect(dialogo.open).toBe(false);
    expect(trigger.focus).toHaveBeenCalledTimes(1);
    expect(alCerrar).toHaveBeenCalledWith("boton");
  });

  it("restaura foco al trigger también ante cierre nativo (evento close)", () => {
    const trigger: FocoPort = { focus: vi.fn() };
    const dialogo = crearDialogoFalso();
    const alCerrar = vi.fn();

    const hoja = conectarHojaModal(dialogo, { alCerrar });
    hoja.abrir(trigger);

    dialogo.open = false;
    dialogo.disparar("close", {});

    expect(trigger.focus).toHaveBeenCalledTimes(1);
    expect(alCerrar).toHaveBeenCalledWith("programatico");
  });
});
