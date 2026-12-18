import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  esEnlaceAsistente,
  esHashAsistente,
  iniciarCargaAsistente,
} from "../src/lib/asistente-chat.js";

describe("Ticket 03: carga lazy del asistente", () => {
  it("pendiente pasa a cargando y dispara la carga una sola vez", () => {
    const primero = iniciarCargaAsistente("pendiente");
    expect(primero).toEqual({ estado: "cargando", debeCargar: true });

    const segundo = iniciarCargaAsistente(primero.estado);
    expect(segundo).toEqual({ estado: "cargando", debeCargar: false });
  });

  it("listo no vuelve a disparar la carga al reabrir el drawer", () => {
    expect(iniciarCargaAsistente("listo")).toEqual({ estado: "listo", debeCargar: false });
  });

  it("error permite reintentar la carga al volver a abrir", () => {
    expect(iniciarCargaAsistente("error")).toEqual({ estado: "cargando", debeCargar: true });
  });
});

describe("Ticket 03: detección de hash y enlaces #asistente", () => {
  it("reconoce #asistente sin distinguir mayúsculas ni espacios", () => {
    expect(esHashAsistente("#asistente")).toBe(true);
    expect(esHashAsistente("  #Asistente ")).toBe(true);
    expect(esHashAsistente("#caja")).toBe(false);
    expect(esHashAsistente("")).toBe(false);
  });

  it("reconoce enlaces #asistente locales y en la misma ruta", () => {
    const actual = { pathname: "/panel", search: "" };
    expect(esEnlaceAsistente("#asistente", actual)).toBe(true);
    expect(esEnlaceAsistente("/panel#asistente", actual)).toBe(true);
    expect(esEnlaceAsistente("/panel/productos#asistente", actual)).toBe(false);
    expect(esEnlaceAsistente("/panel/ajustes?seccion=plan#asistente", actual)).toBe(false);
    expect(esEnlaceAsistente(null, actual)).toBe(false);
  });
});

describe("Ticket 03: contrato de cableado en AsistenteDrawer.astro", () => {
  it("expone #asistente-abrir visible, carga lazy y escucha #asistente", () => {
    const drawer = readFileSync(join(process.cwd(), "src/components/panel/AsistenteDrawer.astro"), "utf8");
    expect(drawer).toContain('id="asistente-abrir"');
    expect(drawer).toContain("asistente-trigger--shell");
    expect(drawer).not.toMatch(/\n {2}void cargarPreguntas\(\);/);
    expect(drawer).toContain("asegurarCarga()");
    expect(drawer).toContain("hashchange");
    expect(drawer).toContain("esEnlaceAsistente");
  });
});
