import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FUNCIONES_CAJA,
  construirEstadosPillsCaja,
  resumirQrCaja,
  resumirVencimientosCaja,
} from "../src/lib/panel/caja-grilla.js";
import { filtrarFuncionesPorRol } from "../src/lib/panel/grilla-funciones.js";

const RUTA_CAJA_ASTRO = resolve(process.cwd(), "src/pages/panel/caja.astro");
const PATRON_MONTO_PROHIBIDO = /\$|\bARS\b|\bpesos\b|\d{1,3}(?:\.\d{3})+(?:,\d{2})?/i;

function afirmarSinMontos(estados: Record<string, { valor?: string | number | undefined }>) {
  for (const [id, estado] of Object.entries(estados)) {
    const texto = String(estado.valor ?? "");
    expect(texto, `pill ${id} no debe exponer montos`).not.toMatch(PATRON_MONTO_PROHIBIDO);
  }
}

describe("PANEL-KPI-03: caja-grilla", () => {
  describe("FUNCIONES_CAJA", () => {
    it("define 4 tarjetas con IDs únicos, íconos no vacíos y títulos cortos", () => {
      expect(FUNCIONES_CAJA).toHaveLength(4);
      const ids = FUNCIONES_CAJA.map((f) => f.id);
      expect(new Set(ids).size).toBe(4);
      for (const f of FUNCIONES_CAJA) {
        expect(f.id.trim().length).toBeGreaterThan(0);
        expect(typeof f.icono).toBe("string");
        expect((f.icono ?? "").trim().length).toBeGreaterThan(0);
        expect(f.titulo.trim().length).toBeGreaterThan(0);
        expect(f.titulo.trim().length).toBeLessThanOrEqual(22);
      }
    });

    it("marca cierre como soloDueno con modal hoja-cierre y las otras 3 como acciones para ambos roles", () => {
      const cierre = FUNCIONES_CAJA.find((f) => f.id === "cierre");
      expect(cierre).toBeDefined();
      expect(cierre?.soloDueno).toBe(true);
      expect(cierre?.accionModalId).toBe("hoja-cierre");
      expect(cierre?.esToggle).toBeFalsy();

      const comunes = FUNCIONES_CAJA.filter((f) => f.id !== "cierre");
      expect(comunes).toHaveLength(3);
      for (const f of comunes) {
        expect(f.soloDueno).toBeFalsy();
        expect(f.esAccion).toBe(true);
        expect(f.href).toBeUndefined();
        expect(f.esToggle).toBeFalsy();
      }

      expect(filtrarFuncionesPorRol(FUNCIONES_CAJA, false)).toHaveLength(3);
      expect(filtrarFuncionesPorRol(FUNCIONES_CAJA, false).some((f) => f.id === "cierre")).toBe(false);
      expect(filtrarFuncionesPorRol(FUNCIONES_CAJA, true)).toHaveLength(4);
    });
  });

  describe("resumirVencimientosCaja", () => {
    it("retorna ceros para array vacío, nulo o indefinido", () => {
      expect(resumirVencimientosCaja([])).toEqual({ pendientes: 0, conAviso: 0 });
      expect(resumirVencimientosCaja(null)).toEqual({ pendientes: 0, conAviso: 0 });
      expect(resumirVencimientosCaja(undefined)).toEqual({ pendientes: 0, conAviso: 0 });
    });

    it("ignora ítems pagados sin importar mayúsculas, espacios ni elementos nulos", () => {
      expect(
        resumirVencimientosCaja([
          null,
          undefined,
          { estado: "pagada", avisa: false },
          { estado: " PAGADA ", avisa: true },
        ]),
      ).toEqual({ pendientes: 0, conAviso: 0 });
    });

    it("cuenta pendientes sin aviso y pendientes con avisa en estados variados", () => {
      expect(
        resumirVencimientosCaja([
          { estado: "pendiente", avisa: false },
          { estado: "pendiente" },
        ]),
      ).toEqual({ pendientes: 2, conAviso: 0 });

      expect(
        resumirVencimientosCaja([
          { estado: "pagada", avisa: true },
          { estado: "pendiente", avisa: false },
          { estado: "vencida", avisa: true },
          { estado: "abierta", avisa: true },
        ]),
      ).toEqual({ pendientes: 3, conAviso: 2 });
    });
  });

  describe("resumirQrCaja", () => {
    it("retorna ceros para array vacío, nulo o indefinido y 0 pendientes si están cargados", () => {
      expect(resumirQrCaja([])).toEqual({ cantidad: 0, pendientes: 0 });
      expect(resumirQrCaja(null)).toEqual({ cantidad: 0, pendientes: 0 });
      expect(resumirQrCaja(undefined)).toEqual({ cantidad: 0, pendientes: 0 });
      expect(
        resumirQrCaja([
          null,
          undefined,
          { estado: null },
          { estado: "cargado" },
          { estado: "conciliado" },
          { estado: "resuelto" },
        ]),
      ).toEqual({ cantidad: 4, pendientes: 0 });
    });

    it("cuenta exactamente los comprobantes pendientes ignorando espacios y mayúsculas", () => {
      expect(
        resumirQrCaja([
          { estado: "pendiente" },
          { estado: "cargado" },
          { estado: " PENDIENTE " },
          { estado: "conciliado" },
        ]),
      ).toEqual({ cantidad: 4, pendientes: 2 });
    });
  });

  describe("construirEstadosPillsCaja", () => {
    it("devuelve objeto vacío cuando todas las fuentes son null", () => {
      const estados = construirEstadosPillsCaja({
        movimientos: null,
        vencimientos: null,
        qr: null,
        cierre: null,
      });
      expect(estados).toEqual({});
    });

    it("devuelve tono neutro y error true sin valor sobrescrito cuando fallan las 4 pills", () => {
      const estados = construirEstadosPillsCaja({
        movimientos: { error: true },
        vencimientos: { error: true },
        qr: { error: true },
        cierre: { error: true },
      });
      const lista = Object.values(estados);
      expect(lista).toHaveLength(4);
      for (const pill of lista) {
        expect(pill.valor).toBeUndefined();
        expect(pill.tono).toBe("neutro");
        expect(pill.error).toBe(true);
      }
      afirmarSinMontos(estados);
    });

    it("maneja singular, plural, alertas, Al día, Cerrada y Abierta sin truncar ni exponer montos", () => {
      const singular = construirEstadosPillsCaja({
        movimientos: { cantidad: 1 },
        vencimientos: { pendientes: 1, conAviso: 0 },
        qr: { cantidad: 2, pendientes: 1 },
        cierre: { estado: "abierta" },
      });
      expect(singular.movimientos).toEqual({ id: "movimientos", valor: "1 mov.", tono: "neutro" });
      expect(singular.vencimientos).toEqual({ id: "vencimientos", valor: "1 pend.", tono: "pendiente" });
      expect(singular.qr).toEqual({ id: "qr", valor: "1 pend.", tono: "pendiente" });
      expect(singular.cierre).toEqual({ id: "cierre", valor: "Abierta", tono: "neutro" });
      afirmarSinMontos(singular);

      const pluralSinAviso = construirEstadosPillsCaja({
        movimientos: { cantidad: 5 },
        vencimientos: { pendientes: 3, conAviso: 0 },
        qr: { cantidad: 4, pendientes: 3 },
        cierre: { estado: "cerrada" },
      });
      expect(pluralSinAviso.movimientos).toEqual({ id: "movimientos", valor: "5 movs", tono: "neutro" });
      expect(pluralSinAviso.vencimientos).toEqual({ id: "vencimientos", valor: "3 pend.", tono: "pendiente" });
      expect(pluralSinAviso.qr).toEqual({ id: "qr", valor: "3 pend.", tono: "pendiente" });
      expect(pluralSinAviso.cierre).toEqual({ id: "cierre", valor: "Cerrada", tono: "ok" });
      afirmarSinMontos(pluralSinAviso);

      const avisoUno = construirEstadosPillsCaja({
        movimientos: null,
        vencimientos: { pendientes: 2, conAviso: 1 },
        qr: null,
        cierre: null,
      });
      expect(avisoUno.vencimientos).toEqual({ id: "vencimientos", valor: "1 aviso", tono: "aviso" });

      const avisoPlural = construirEstadosPillsCaja({
        movimientos: null,
        vencimientos: { pendientes: 3, conAviso: 2 },
        qr: null,
        cierre: null,
      });
      expect(avisoPlural.vencimientos).toEqual({ id: "vencimientos", valor: "2 avisos", tono: "aviso" });

      const alDia = construirEstadosPillsCaja({
        movimientos: { cantidad: 0 },
        vencimientos: { pendientes: 0, conAviso: 0 },
        qr: { cantidad: 2, pendientes: 0 },
        cierre: { estado: "cerrada" },
      });
      expect(alDia.movimientos).toEqual({ id: "movimientos", valor: "Sin movs", tono: "neutro" });
      expect(alDia.vencimientos).toEqual({ id: "vencimientos", valor: "Al día", tono: "ok" });
      expect(alDia.qr).toEqual({ id: "qr", valor: "Al día", tono: "ok" });
      afirmarSinMontos(alDia);

      const sinQr = construirEstadosPillsCaja({
        movimientos: null,
        vencimientos: null,
        qr: { cantidad: 0, pendientes: 0 },
        cierre: null,
      });
      expect(sinQr.qr).toEqual({ id: "qr", valor: "Sin QR", tono: "neutro" });
      afirmarSinMontos(sinQr);
    });

    it("normaliza valores no finitos, negativos o decimales y acota invariantes", () => {
      const bordes = construirEstadosPillsCaja({
        movimientos: { cantidad: Number.NaN },
        vencimientos: { pendientes: 1.9, conAviso: 5 },
        qr: { cantidad: -3, pendientes: 2.7 },
        cierre: null,
      });
      expect(bordes.movimientos).toEqual({ id: "movimientos", valor: "Sin movs", tono: "neutro" });
      expect(bordes.vencimientos).toEqual({ id: "vencimientos", valor: "1 aviso", tono: "aviso" });
      expect(bordes.qr).toEqual({ id: "qr", valor: "2 pend.", tono: "pendiente" });

      const infinito = construirEstadosPillsCaja({
        movimientos: { cantidad: Number.POSITIVE_INFINITY },
        vencimientos: { pendientes: 0, conAviso: 3 },
        qr: { cantidad: Number.NEGATIVE_INFINITY, pendientes: -1 },
        cierre: null,
      });
      expect(infinito.movimientos).toEqual({ id: "movimientos", valor: "Sin movs", tono: "neutro" });
      expect(infinito.vencimientos).toEqual({ id: "vencimientos", valor: "Al día", tono: "ok" });
      expect(infinito.qr).toEqual({ id: "qr", valor: "Sin QR", tono: "neutro" });
    });
  });

  describe("integración estructural con src/pages/panel/caja.astro", () => {
    it("importa y renderiza GrillaFunciones preservando loaders, cleanup y las 2 gates de rol dueño", () => {
      const fuente = readFileSync(RUTA_CAJA_ASTRO, "utf8");
      expect(fuente).toContain("GrillaFunciones");
      expect(fuente).toContain("FUNCIONES_CAJA");
      expect(fuente).toContain("construirEstadosPillsCaja");
      expect(fuente).toContain("resumirVencimientosCaja");
      expect(fuente).toContain("resumirQrCaja");
      expect(fuente).toContain("hidratarPillsKpi");
      expect(fuente).toContain("<GrillaFunciones");
      expect(fuente).toContain('id="caja-grilla-funciones"');
      expect(fuente).toContain("esDueno={esDueno}");
      expect(fuente).toContain("funciones={FUNCIONES_CAJA}");
      expect(fuente).toContain('id="card-registrar-mov"');
      expect(fuente).toContain("mapaHojas");
      expect(fuente).toContain('removeEventListener("click", alClickGrilla)');
      expect(fuente.split('navRol.rol === "dueno" && (').length - 1).toBe(2);
    });
  });
});
