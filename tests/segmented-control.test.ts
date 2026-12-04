import { describe, expect, it, vi } from "vitest";
import {
  conectarSegmentedControl,
  resolverIndiceSegmento,
  type ListaSegmentosPort,
  type TabSegmentoPort,
} from "../src/lib/segmented-control.js";

function crearTabFalso(valor: string, seleccionado: boolean): TabSegmentoPort & {
  disparar: (tipo: string, ev?: Record<string, unknown>) => void;
  focus: ReturnType<typeof vi.fn<() => void>>;
  getAttribute: (k: string) => string | null;
} {
  const attrs = new Map<string, string>([
    ["data-valor", valor],
    ["aria-selected", seleccionado ? "true" : "false"],
    ["tabindex", seleccionado ? "0" : "-1"],
  ]);
  const listeners = new Map<string, Set<(ev: any) => void>>();
  return {
    focus: vi.fn<() => void>(),
    setAttribute(k: string, v: string) {
      attrs.set(k, v);
    },
    getAttribute(k: string) {
      return attrs.get(k) ?? null;
    },
    addEventListener(tipo: string, fn: (ev: any) => void) {
      if (!listeners.has(tipo)) listeners.set(tipo, new Set());
      listeners.get(tipo)!.add(fn);
    },
    removeEventListener(tipo: string, fn: (ev: any) => void) {
      listeners.get(tipo)?.delete(fn);
    },
    disparar(tipo: string, ev: Record<string, unknown> = {}) {
      for (const fn of listeners.get(tipo) ?? []) fn(ev);
    },
  };
}

function crearListaFalsa(tabs: TabSegmentoPort[]): ListaSegmentosPort {
  return {
    querySelectorAll: <T = TabSegmentoPort>() => tabs as unknown as Iterable<T>,
  };
}

describe("resolverIndiceSegmento (teclado WAI-ARIA)", () => {
  it("navega con ArrowRight, ArrowLeft, Home y End haciendo wrap", () => {
    expect(resolverIndiceSegmento(0, 3, "ArrowRight")).toBe(1);
    expect(resolverIndiceSegmento(2, 3, "ArrowRight")).toBe(0);
    expect(resolverIndiceSegmento(0, 3, "ArrowLeft")).toBe(2);
    expect(resolverIndiceSegmento(2, 3, "Home")).toBe(0);
    expect(resolverIndiceSegmento(0, 3, "End")).toBe(2);
    expect(resolverIndiceSegmento(1, 3, "Enter")).toBeNull();
    expect(resolverIndiceSegmento(0, 0, "ArrowRight")).toBeNull();
  });
});

describe("conectarSegmentedControl", () => {
  it("actualiza aria-selected, tabindex y foco con teclado y click", () => {
    const tab0 = crearTabFalso("catalogo", true);
    const tab1 = crearTabFalso("alertas", false);
    const tab2 = crearTabFalso("precios", false);
    const tabs = [tab0, tab1, tab2];
    const alCambiar = vi.fn();
    const ctrl = conectarSegmentedControl(crearListaFalsa(tabs), alCambiar);

    const preventDefault = vi.fn();
    tab0.disparar("keydown", { key: "ArrowRight", preventDefault });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(tab1.focus).toHaveBeenCalledTimes(1);
    expect(tab0.getAttribute("aria-selected")).toBe("false");
    expect(tab0.getAttribute("tabindex")).toBe("-1");
    expect(tab1.getAttribute("aria-selected")).toBe("true");
    expect(tab1.getAttribute("tabindex")).toBe("0");
    expect(alCambiar).toHaveBeenCalledWith("alertas", 1);

    tab2.disparar("click");
    expect(tab1.getAttribute("aria-selected")).toBe("false");
    expect(tab2.getAttribute("aria-selected")).toBe("true");
    expect(alCambiar).toHaveBeenCalledWith("precios", 2);

    ctrl.destruir();
    tab0.disparar("click");
    expect(alCambiar).toHaveBeenCalledTimes(2);
  });
});
