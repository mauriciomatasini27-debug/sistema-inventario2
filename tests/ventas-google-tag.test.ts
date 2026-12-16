import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolverGoogleTagConfig } from "../src/modules/ventas/google-tag.js";

describe("12: Google Tag con Conversiones Mejoradas", () => {
  it("devuelve null cuando PUBLIC_GOOGLE_TAG_ID está vacío o ausente", () => {
    expect(resolverGoogleTagConfig({})).toBeNull();
    expect(resolverGoogleTagConfig({ PUBLIC_GOOGLE_TAG_ID: "" })).toBeNull();
    expect(resolverGoogleTagConfig({ PUBLIC_GOOGLE_TAG_ID: "   " })).toBeNull();
  });

  it("construye configuración de Google Tag con Conversiones Mejoradas cuando hay ID", () => {
    const config = resolverGoogleTagConfig({ PUBLIC_GOOGLE_TAG_ID: " G-TEST12345 " });
    expect(config).toEqual({
      measurementId: "G-TEST12345",
      scriptSrc: "https://www.googletagmanager.com/gtag/js?id=G-TEST12345",
      allowEnhancedConversions: true,
    });
  });

  it("BaseLayout.astro solo inyecta Google Tag condicionalmente y habilita allow_enhanced_conversions", () => {
    const ruta = fileURLToPath(new URL("../src/layouts/BaseLayout.astro", import.meta.url));
    const astro = readFileSync(ruta, "utf8");
    expect(astro).toContain("resolverGoogleTagConfig");
    expect(astro).toContain("{googleTag && (");
    expect(astro).toContain("googleTag.scriptSrc");
    expect(astro).toContain("allowEnhancedConversions: googleTag.allowEnhancedConversions");
    expect(astro).toContain("allow_enhanced_conversions: allowEnhancedConversions");
  });
});
