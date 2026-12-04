import { describe, expect, it, vi } from "vitest";
import {
  conectarTiraPills,
  formatearContadorPill,
  type PillPort,
  type TiraPillsPort,
} from "../src/lib/tira-pills.js";

function crearPillFalsa(valor: string, activa: boolean): PillPort & {
  click: () => void;
  getAttribute: (k: string) => string | null;
} {
  const attrs = new Map<string, string>([
    ["data-pill-valor", valor],
    ["aria-pressed", activa ? "true" : "false"],
  ]);
  const listeners = new Map<string, Set<(ev: any) => void>>();
  return {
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
    click() {
      for (const fn of listeners.get("click") ?? []) fn({});
    },
  };
}

function crearTiraFalsa(pills: PillPort[]): TiraPillsPort {
  return {
    querySelectorAll: <T = PillPort>() => pills as unknown as Iterable<T>,
  };
}

describe("formatearContadorPill", () => {
  it("omite null, undefined y NaN; trunca y acota negativos a 0", () => {
    expect(formatearContadorPill(undefined)).toBeNull();
    expect(formatearContadorPill(null)).toBeNull();
    expect(formatearContadorPill(Number.NaN)).toBeNull();
    expect(formatearContadorPill(-5)).toBe("0");
    expect(formatearContadorPill(0)).toBe("0");
    expect(formatearContadorPill(42.9)).toBe("42");
  });
});

describe("conectarTiraPills", () => {
  it("actualiza aria-pressed al hacer click y dispara alSeleccionar", () => {
    const pill0 = crearPillFalsa("todos", true);
    const pill1 = crearPillFalsa("bajo_stock", false);
    const pill2 = crearPillFalsa("sin_stock", false);
    const pills = [pill0, pill1, pill2];
    const alSeleccionar = vi.fn();
    const ctrl = conectarTiraPills(crearTiraFalsa(pills), alSeleccionar);

    pill1.click();
    expect(pill0.getAttribute("aria-pressed")).toBe("false");
    expect(pill1.getAttribute("aria-pressed")).toBe("true");
    expect(pill2.getAttribute("aria-pressed")).toBe("false");
    expect(alSeleccionar).toHaveBeenCalledWith("bajo_stock");

    ctrl.destruir();
    pill2.click();
    expect(alSeleccionar).toHaveBeenCalledTimes(1);
  });
});
