import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ofertaPaseArca } from "../src/lib/panel-upsell.js";

const leer = (ruta: string) => readFileSync(join(process.cwd(), ruta), "utf8");

describe("P10-110: Ajustes → ARCA ofrece el pase a Plan Plus", () => {
  it("la oferta arma un WhatsApp con el comercio y su plan actual, y un enlace a Plan", () => {
    const oferta = ofertaPaseArca({ comercio: "Kiosco Sol", planActual: "Básico", whatsapp: "https://wa.me/5493547532008" });
    expect(oferta.titulo).toContain("Facturación ARCA");
    expect(oferta.texto).toContain("Plan Plus");
    expect(oferta.whatsappHref.startsWith("https://wa.me/5493547532008?text=")).toBe(true);
    const mensaje = decodeURIComponent(oferta.whatsappHref.split("?text=")[1] ?? "");
    expect(mensaje).toContain("Kiosco Sol");
    expect(mensaje).toContain("Básico");
    expect(mensaje).toContain("Plan Plus");
    expect(oferta.planHref).toBe("/panel/ajustes?seccion=plan");
  });

  it("en prueba gratis aclara que requiere activar el abono Plus pago", () => {
    const oferta = ofertaPaseArca({ comercio: "Kiosco Sol", planActual: "Plus", whatsapp: "https://wa.me/1", enPrueba: true });
    expect(oferta.titulo).toContain("Plan Plus");
    expect(oferta.texto).toContain("prueba gratis");
    const mensaje = decodeURIComponent(oferta.whatsappHref.split("?text=")[1] ?? "");
    expect(mensaje).toContain("Plus (prueba gratis)");
  });

  it("sin plan activo el mensaje lo dice en vez de inventar uno", () => {
    const oferta = ofertaPaseArca({ comercio: "Kiosco Sol", planActual: null, whatsapp: "https://wa.me/1" });
    expect(decodeURIComponent(oferta.whatsappHref.split("?text=")[1] ?? "")).toContain("sin plan activo");
  });

  it("la página de ajustes muestra la oferta en vez del flujo de delegación cuando no hay Pro activo", () => {
    const pagina = leer("src/pages/panel/ajustes.astro");
    expect(pagina).toContain("planIncluye");
    expect(pagina).toContain("facturacion_arca");
    expect(pagina).toContain("<AjustesArcaPaseAPro");
    expect(pagina).toContain("<AjustesArca ");
    expect(leer("src/pages/panel/_secciones/AjustesArcaPaseAPro.astro")).toContain("whatsappHref");
  });
});
