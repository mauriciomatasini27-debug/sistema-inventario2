import { describe, expect, it, vi } from "vitest";
import {
  conectarTituloColapsable,
  type EntradaInterseccionPort,
} from "../src/lib/titulo-colapsable.js";

function crearElementoFalso(alto = 52) {
  const attrs = new Map<string, string>();
  return {
    attrs,
    setAttribute: vi.fn((k: string, v: string) => {
      attrs.set(k, v);
    }),
    getAttribute(k: string) {
      return attrs.get(k) ?? null;
    },
    getBoundingClientRect: () => ({ height: alto }),
  };
}

describe("conectarTituloColapsable (IntersectionObserver + scroll-padding-top)", () => {
  it("inicializa la barra compacta oculta, aplica scroll-padding-top y observa el título", () => {
    const sentinela = crearElementoFalso(44);
    const barra = crearElementoFalso(52);
    const raizScroll = { style: { scrollPaddingTop: "" } };
    const observe = vi.fn();
    const disconnect = vi.fn();
    const crearObservador = vi.fn(() => ({ observe, disconnect }));

    const ctrl = conectarTituloColapsable({
      sentinela,
      barra,
      raizScroll,
      crearObservador,
    });

    expect(barra.getAttribute("data-colapsado")).toBe("false");
    expect(barra.getAttribute("aria-hidden")).toBe("true");
    expect(raizScroll.style.scrollPaddingTop).toBe("52px");
    expect(crearObservador).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledWith(sentinela);

    ctrl.destruir();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(raizScroll.style.scrollPaddingTop).toBe("");
  });

  it("colapsa a la barra compacta cuando el h1 sale de intersección y restaura al volver", () => {
    const sentinela = crearElementoFalso(44);
    const barra = crearElementoFalso(56);
    const raizScroll = { style: { scrollPaddingTop: "" } };
    const alCambiarEstado = vi.fn();

    let disparar!: (entradas: EntradaInterseccionPort[]) => void;
    const crearObservador = vi.fn((cb) => {
      disparar = cb;
      return { observe: vi.fn(), disconnect: vi.fn() };
    });

    conectarTituloColapsable({
      sentinela,
      barra,
      raizScroll,
      crearObservador,
      alCambiarEstado,
    });

    disparar([{ isIntersecting: false }]);
    expect(barra.getAttribute("data-colapsado")).toBe("true");
    expect(barra.getAttribute("aria-hidden")).toBe("false");
    expect(alCambiarEstado).toHaveBeenCalledTimes(1);
    expect(alCambiarEstado).toHaveBeenLastCalledWith(true);

    // Repetir el mismo estado no dispara de nuevo el callback.
    disparar([{ isIntersecting: false }]);
    expect(alCambiarEstado).toHaveBeenCalledTimes(1);

    disparar([{ isIntersecting: true }]);
    expect(barra.getAttribute("data-colapsado")).toBe("false");
    expect(barra.getAttribute("aria-hidden")).toBe("true");
    expect(alCambiarEstado).toHaveBeenCalledTimes(2);
    expect(alCambiarEstado).toHaveBeenLastCalledWith(false);
  });

  it("permite altoBarra explícito cuando getBoundingClientRect devuelve 0", () => {
    const sentinela = crearElementoFalso(0);
    const barra = crearElementoFalso(0);
    const raizScroll = { style: { scrollPaddingTop: "" } };
    const crearObservador = vi.fn(() => ({ observe: vi.fn(), disconnect: vi.fn() }));

    conectarTituloColapsable({
      sentinela,
      barra,
      raizScroll,
      altoBarra: 48,
      crearObservador,
    });

    expect(raizScroll.style.scrollPaddingTop).toBe("48px");
  });
});
