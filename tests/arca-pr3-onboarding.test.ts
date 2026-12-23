import { describe, expect, it } from "vitest";
import {
  etiquetaAmbienteArca,
  etiquetaEstadoDelegacion,
  formatearCuit,
  hrefWhatsappContadorArca,
  mensajeWhatsappContadorArca,
  pasoActualOnboardingArca,
} from "../src/lib/arca-onboarding.js";

describe("ARCA-PR3-ONBOARDING-UX: helpers de onboarding guiado", () => {
  it("formatea CUIT de 11 dígitos y tolera guiones o valores incompletos", () => {
    expect(formatearCuit("20345678901")).toBe("20-34567890-1");
    expect(formatearCuit("20-34567890-1")).toBe("20-34567890-1");
    expect(formatearCuit("1234")).toBe("1234");
    expect(formatearCuit("")).toBe("");
  });

  it("arma mensaje y enlace de WhatsApp al contador con comercio, CUIT de ModoOps y wsfe", () => {
    const href = hrefWhatsappContadorArca({
      comercio: "Kiosco Sol",
      cuitModoOps: "30712345678",
      cuitComercio: "20345678901",
      puntoVenta: "4",
    });
    expect(href.startsWith("https://wa.me/?text=")).toBe(true);
    const texto = decodeURIComponent(href.slice("https://wa.me/?text=".length));
    expect(texto).toContain("Kiosco Sol");
    expect(texto).toContain("30-71234567-8");
    expect(texto).toContain("20-34567890-1");
    expect(texto).toContain("wsfe");
    expect(texto).toContain("Punto de Venta 4");
  });

  it("omite CUIT ausente sin inventar dígitos y pide crear punto de venta si falta", () => {
    const texto = mensajeWhatsappContadorArca({
      comercio: "Almacén Norte",
      cuitModoOps: null,
    });
    expect(texto).toContain("Almacén Norte");
    expect(texto).toContain("CUIT de ModoOps");
    expect(texto).toContain("Crear o confirmar un Punto de Venta");
  });

  it("mapea el paso actual y las etiquetas legibles de estado y ambiente", () => {
    expect(pasoActualOnboardingArca({ delegacion: "pendiente" })).toBe(1);
    expect(pasoActualOnboardingArca({ delegacion: "revocada" })).toBe(1);
    expect(pasoActualOnboardingArca({ delegacion: "pendiente_proveedor" })).toBe(2);
    expect(pasoActualOnboardingArca({ delegacion: "activa" })).toBe(3);
    expect(pasoActualOnboardingArca({ delegacion: "lista_espera" })).toBe(3);

    expect(etiquetaEstadoDelegacion("pendiente")).toBe("Pendiente de autorización");
    expect(etiquetaEstadoDelegacion("pendiente_proveedor")).toBe("Esperando verificación");
    expect(etiquetaEstadoDelegacion("activa")).toBe("Activa");
    expect(etiquetaEstadoDelegacion("revocada")).toBe("Revocada");
    expect(etiquetaEstadoDelegacion("lista_espera")).toBe("Lista de espera");

    expect(etiquetaAmbienteArca("homo")).toContain("Ensayo");
    expect(etiquetaAmbienteArca("prod")).toContain("Producción");
  });
});
