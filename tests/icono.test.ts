import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { House } from "@phosphor-icons/react/dist/ssr/House";
import { nombreIconoPh } from "../src/lib/icono.js";
import { Icono } from "../src/components/ui/Icono.js";

describe("nombreIconoPh (.astro / @iconify-json/ph)", () => {
  it("resuelve peso regular por defecto al prefijo ph:", () => {
    expect(nombreIconoPh("house")).toBe("ph:house");
    expect(nombreIconoPh("house", "regular")).toBe("ph:house");
  });

  it("resuelve peso fill con sufijo -fill", () => {
    expect(nombreIconoPh("house", "fill")).toBe("ph:house-fill");
    expect(nombreIconoPh("warning", "fill")).toBe("ph:warning-fill");
  });

  it("normaliza si ya viene con prefijo ph:", () => {
    expect(nombreIconoPh("ph:x", "regular")).toBe("ph:x");
    expect(nombreIconoPh("ph:x", "fill")).toBe("ph:x-fill");
  });
});

describe("<Icono /> (React island wrapper)", () => {
  it("oculta el ícono de lectores de pantalla por defecto (aria-hidden='true') y fija tamaño uniforme", () => {
    const html = renderToStaticMarkup(createElement(Icono, { icon: House }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('width="20"');
    expect(html).toContain('height="20"');
    expect(html).toContain("flex-shrink:0");
  });

  it("expone aria-label y role='img' sin aria-hidden cuando recibe etiqueta", () => {
    const html = renderToStaticMarkup(createElement(Icono, { icon: House, etiqueta: "Inicio", tamano: 24 }));
    expect(html).not.toContain("aria-hidden");
    expect(html).toContain('aria-label="Inicio"');
    expect(html).toContain('role="img"');
    expect(html).toContain('width="24"');
    expect(html).toContain('height="24"');
  });

  it("soporta pesos regular y fill generando geometrías distintas", () => {
    const regular = renderToStaticMarkup(createElement(Icono, { icon: House, peso: "regular" }));
    const fill = renderToStaticMarkup(createElement(Icono, { icon: House, peso: "fill" }));
    expect(regular).not.toBe(fill);
  });
});
