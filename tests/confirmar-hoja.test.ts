import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmar } from "../src/lib/confirmar-dom.js";

function crearElementosMock() {
  const listenersDialogo = new Map<string, Set<(ev: any) => void>>();
  const listenersInput = new Map<string, Set<(ev: any) => void>>();
  const listenersAceptar = new Map<string, Set<(ev: any) => void>>();
  const listenersCancelar = new Map<string, Set<(ev: any) => void>>();

  const titulo = { textContent: "" };
  const mensaje = { textContent: "" };
  const esperadoNombre = { textContent: "" };
  const campoNombre = { hidden: true };

  const inputNombre: any = {
    value: "",
    focus: vi.fn(),
    addEventListener(t: string, fn: (ev: any) => void) {
      if (!listenersInput.has(t)) listenersInput.set(t, new Set());
      listenersInput.get(t)!.add(fn);
    },
    removeEventListener(t: string, fn: (ev: any) => void) {
      listenersInput.get(t)?.delete(fn);
    },
  };

  const accion: any = {
    textContent: "",
    disabled: false,
    focus: vi.fn(),
    addEventListener(t: string, fn: (ev: any) => void) {
      if (!listenersAceptar.has(t)) listenersAceptar.set(t, new Set());
      listenersAceptar.get(t)!.add(fn);
    },
    removeEventListener(t: string, fn: (ev: any) => void) {
      listenersAceptar.get(t)?.delete(fn);
    },
    click() {
      for (const fn of listenersAceptar.get("click") ?? []) fn({ preventDefault: vi.fn() });
      if (!accion.disabled) dialogo.close();
    },
  };

  const cancelar: any = {
    focus: vi.fn(),
    addEventListener(t: string, fn: (ev: any) => void) {
      if (!listenersCancelar.has(t)) listenersCancelar.set(t, new Set());
      listenersCancelar.get(t)!.add(fn);
    },
    removeEventListener(t: string, fn: (ev: any) => void) {
      listenersCancelar.get(t)?.delete(fn);
    },
    click() {
      for (const fn of listenersCancelar.get("click") ?? []) fn({});
    },
  };

  const dialogo: any = {
    open: false,
    showModal: vi.fn(() => {
      dialogo.open = true;
    }),
    close: vi.fn(() => {
      if (!dialogo.open) return;
      dialogo.open = false;
      for (const fn of listenersDialogo.get("close") ?? []) fn({});
    }),
    addEventListener(t: string, fn: (ev: any) => void) {
      if (!listenersDialogo.has(t)) listenersDialogo.set(t, new Set());
      listenersDialogo.get(t)!.add(fn);
    },
    removeEventListener(t: string, fn: (ev: any) => void) {
      listenersDialogo.get(t)?.delete(fn);
    },
    querySelector(sel: string) {
      if (sel === "#confirmar-titulo") return titulo;
      if (sel === "#confirmar-mensaje") return mensaje;
      if (sel === "#confirmar-aceptar") return accion;
      if (sel === "#confirmar-cancelar") return cancelar;
      if (sel === "#confirmar-nombre-campo") return campoNombre;
      if (sel === "#confirmar-nombre") return inputNombre;
      if (sel === "#confirmar-nombre-esperado") return esperadoNombre;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    disparar(t: string, ev: Record<string, unknown> = {}) {
      for (const fn of listenersDialogo.get(t) ?? []) fn(ev);
    },
  };

  return { dialogo, accion, cancelar, inputNombre };
}

describe("confirmar() sobre HojaModal compartida", () => {
  const docOriginal = globalThis.document;

  afterEach(() => {
    if (docOriginal === undefined) {
      // @ts-expect-error restauración en entorno node
      delete globalThis.document;
    } else {
      globalThis.document = docOriginal;
    }
  });

  it("cierra con false al hacer click en el backdrop y restaura foco al trigger", async () => {
    const { dialogo } = crearElementosMock();
    const trigger = { focus: vi.fn() };
    globalThis.document = {
      activeElement: trigger,
      getElementById: (id: string) => (id === "confirmar-dialogo" ? dialogo : null),
    } as unknown as Document;

    const promesa = confirmar({ titulo: "Eliminar", mensaje: "¿Seguro?" });
    expect(dialogo.showModal).toHaveBeenCalledTimes(1);

    dialogo.disparar("click", { target: dialogo });
    const resultado = await promesa;
    expect(resultado).toBe(false);
    expect(dialogo.open).toBe(false);
    expect(trigger.focus).toHaveBeenCalledTimes(1);
  });

  it("resuelve true al confirmar y restaura foco al trigger", async () => {
    const { dialogo, accion } = crearElementosMock();
    const trigger = { focus: vi.fn() };
    globalThis.document = {
      activeElement: trigger,
      getElementById: (id: string) => (id === "confirmar-dialogo" ? dialogo : null),
    } as unknown as Document;

    const promesa = confirmar({ titulo: "Cerrar caja", mensaje: "¿Continuar?" });
    accion.click();

    const resultado = await promesa;
    expect(resultado).toBe(true);
    expect(trigger.focus).toHaveBeenCalledTimes(1);
  });
});
