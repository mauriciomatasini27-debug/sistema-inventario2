import { describe, expect, it } from "vitest";
import {
  aplicarEstadoPillKpi,
  escaparSelectorKpi,
  filtrarFuncionesPorRol,
  hidratarPillsKpi,
  resolverTonoKpi,
  sanitizarHrefSeguro,
  type FuncionKpiCard,
  type NodoKpiMinimo,
  type RaizKpiMinima,
} from "../src/lib/panel/grilla-funciones.js";

function crearNodoFalso(inicial?: {
  hidden?: boolean;
  textContent?: string;
  tagName?: string;
  atributos?: Record<string, string>;
}): NodoKpiMinimo & {
  atributos: Record<string, string>;
  hijos: Record<string, NodoKpiMinimo>;
} {
  const atributos: Record<string, string> = { ...(inicial?.atributos ?? {}) };
  const hijos: Record<string, NodoKpiMinimo> = {};
  return {
    hidden: inicial?.hidden ?? false,
    dataset: {},
    textContent: inicial?.textContent ?? "",
    tagName: inicial?.tagName ?? "BUTTON",
    atributos,
    hijos,
    setAttribute(name: string, value: string) {
      atributos[name] = value;
    },
    removeAttribute(name: string) {
      delete atributos[name];
      if (name === "data-activo") delete this.dataset.activo;
      if (name === "data-kpi-estado") delete this.dataset.kpiEstado;
    },
    hasAttribute(name: string) {
      return Object.prototype.hasOwnProperty.call(atributos, name);
    },
    querySelector(selector: string) {
      return hijos[selector] ?? null;
    },
  };
}

function crearRaizConTarjetas(
  tarjetas: ReadonlyArray<{
    id: string;
    tagName?: string;
    atributos?: Record<string, string>;
  }>,
) {
  const mapa = new Map<
    string,
    {
      card: ReturnType<typeof crearNodoFalso>;
      valor: ReturnType<typeof crearNodoFalso>;
      skel: ReturnType<typeof crearNodoFalso>;
      cargando: ReturnType<typeof crearNodoFalso>;
    }
  >();

  for (const t of tarjetas) {
    const card = crearNodoFalso({ tagName: t.tagName ?? "BUTTON", atributos: t.atributos ?? {} });
    const valor = crearNodoFalso({ hidden: true, textContent: "—", tagName: "SPAN" });
    const skel = crearNodoFalso({ hidden: false, tagName: "SPAN" });
    const cargando = crearNodoFalso({ hidden: false, textContent: "Cargando", tagName: "SPAN" });
    card.setAttribute("aria-busy", "true");
    card.hijos["[data-kpi-valor]"] = valor;
    card.hijos["[data-kpi-skel]"] = skel;
    card.hijos["[data-kpi-cargando]"] = cargando;
    mapa.set(`[data-kpi-pill="${escaparSelectorKpi(t.id)}"]`, { card, valor, skel, cargando });
  }

  const raiz: RaizKpiMinima = {
    querySelector(selector: string) {
      return mapa.get(selector)?.card ?? null;
    },
  };

  return {
    raiz,
    obtener(id: string) {
      const item = mapa.get(`[data-kpi-pill="${escaparSelectorKpi(id)}"]`);
      if (!item) throw new Error(`tarjeta faltante: ${id}`);
      return item;
    },
  };
}

function verificarAsignabilidadDom(doc: Document, el: HTMLElement): [RaizKpiMinima, RaizKpiMinima] {
  return [doc, el];
}

describe("grilla-funciones (ADR-0154)", () => {
  it("mantiene asignabilidad estricta de Document y HTMLElement a RaizKpiMinima", () => {
    expect(typeof verificarAsignabilidadDom).toBe("function");
  });

  it("resuelve tonos degradando 0, negativos y no finitos a neutro", () => {
    expect(resolverTonoKpi(0, "peligro")).toBe("neutro");
    expect(resolverTonoKpi(0, "aviso")).toBe("neutro");
    expect(resolverTonoKpi(0, "pendiente")).toBe("neutro");
    expect(resolverTonoKpi(-3, "peligro")).toBe("neutro");
    expect(resolverTonoKpi(Number.NaN, "peligro")).toBe("neutro");
    expect(resolverTonoKpi(Number.POSITIVE_INFINITY, "aviso")).toBe("neutro");
    expect(resolverTonoKpi(Number.NEGATIVE_INFINITY, "peligro")).toBe("neutro");
    expect(resolverTonoKpi(3, "peligro")).toBe("peligro");
    expect(resolverTonoKpi(12, "aviso")).toBe("aviso");
  });

  it("filtra funciones soloDueno para empleado (fail-closed)", () => {
    const lista: FuncionKpiCard[] = [
      { id: "precios", titulo: "Precios pendientes", valorInicial: "—", soloDueno: true },
      { id: "alertas", titulo: "Alertas de stock", valorInicial: "—" },
    ];
    expect(filtrarFuncionesPorRol(lista, false).map((f) => f.id)).toEqual(["alertas"]);
    expect(filtrarFuncionesPorRol(lista, true).map((f) => f.id)).toEqual(["precios", "alertas"]);
  });

  it("sanitiza href bloqueando esquemas inseguros y protocol-relative", () => {
    expect(sanitizarHrefSeguro("/panel/productos?seccion=alertas")).toBe("/panel/productos?seccion=alertas");
    expect(sanitizarHrefSeguro("?seccion=alertas")).toBe("?seccion=alertas");
    expect(sanitizarHrefSeguro("#alertas")).toBe("#alertas");
    expect(sanitizarHrefSeguro("https://modoops.com.ar/panel")).toBe("https://modoops.com.ar/panel");
    expect(sanitizarHrefSeguro("javascript:alert(1)")).toBeUndefined();
    expect(sanitizarHrefSeguro("data:text/html,<h1>x</h1>")).toBeUndefined();
    expect(sanitizarHrefSeguro("//evil.example/phish")).toBeUndefined();
    expect(sanitizarHrefSeguro("   ")).toBeUndefined();
  });

  it("hidrata valor 0, preserva tono omitido, soporta ocultar y desactivar toggle", () => {
    const { raiz, obtener } = crearRaizConTarjetas([
      { id: "filtro", tagName: "BUTTON" },
      { id: "otra", tagName: "BUTTON" },
    ]);
    const filtro = obtener("filtro");
    const otra = obtener("otra");

    expect(
      aplicarEstadoPillKpi(raiz, {
        id: "filtro",
        valor: 0,
        tono: "aviso",
        activo: true,
        oculto: false,
      }),
    ).toBe(true);
    expect(filtro.valor.textContent).toBe("0");
    expect(filtro.valor.hidden).toBe(false);
    expect(filtro.skel.hidden).toBe(true);
    expect(filtro.cargando.hidden).toBe(true);
    expect(filtro.card.dataset.kpiTono).toBe("aviso");
    expect(filtro.card.dataset.activo).toBe("true");
    expect(filtro.card.atributos["aria-pressed"]).toBe("true");
    expect(filtro.card.atributos["aria-busy"]).toBeUndefined();
    expect(otra.card.atributos["aria-busy"]).toBe("true");

    aplicarEstadoPillKpi(raiz, { id: "filtro", activo: false, oculto: true });
    expect(filtro.card.dataset.kpiTono).toBe("aviso");
    expect(filtro.card.dataset.activo).toBeUndefined();
    expect(filtro.card.atributos["aria-pressed"]).toBe("false");
    expect(filtro.card.hidden).toBe(true);
  });

  it("no aplica aria-pressed en enlaces ni en botones de modal; usa aria-current en enlaces", () => {
    const { raiz, obtener } = crearRaizConTarjetas([
      { id: "alertas", tagName: "A" },
      { id: "precios", tagName: "BUTTON", atributos: { "data-abrir-hoja": "hoja-precios" } },
    ]);

    aplicarEstadoPillKpi(raiz, { id: "alertas", valor: "5 críticas", tono: "peligro", activo: true });
    aplicarEstadoPillKpi(raiz, { id: "precios", valor: "12 sin $", tono: "aviso", activo: true });

    const alertas = obtener("alertas");
    const precios = obtener("precios");
    expect(alertas.card.atributos["aria-pressed"]).toBeUndefined();
    expect(alertas.card.atributos["aria-current"]).toBe("page");
    expect(precios.card.atributos["aria-pressed"]).toBeUndefined();

    aplicarEstadoPillKpi(raiz, { id: "alertas", activo: false });
    expect(alertas.card.atributos["aria-current"]).toBeUndefined();
  });

  it("soporta ciclo error -> reintentar (cargando) -> dato y escape de ids especiales", () => {
    const idEspecial = 'kpi"especial]1';
    const { raiz, obtener } = crearRaizConTarjetas([{ id: idEspecial }]);
    const item = obtener(idEspecial);

    aplicarEstadoPillKpi(raiz, { id: idEspecial, error: true });
    expect(item.valor.textContent).toBe("—");
    expect(item.card.dataset.kpiTono).toBe("neutro");
    expect(item.card.dataset.kpiEstado).toBe("error");
    expect(item.skel.hidden).toBe(true);

    aplicarEstadoPillKpi(raiz, { id: idEspecial, cargando: true });
    expect(item.card.atributos["aria-busy"]).toBe("true");
    expect(item.skel.hidden).toBe(false);
    expect(item.cargando.hidden).toBe(false);
    expect(item.valor.hidden).toBe(true);
    expect(item.card.dataset.kpiEstado).toBeUndefined();

    expect(
      hidratarPillsKpi(raiz, [
        { id: "inexistente", valor: "0" },
        { id: idEspecial, valor: "Al día", tono: "ok" },
      ]),
    ).toBe(1);
    expect(item.valor.textContent).toBe("Al día");
    expect(item.card.dataset.kpiTono).toBe("ok");
  });
});
