import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { continuarReauthSeguro } from "../src/lib/reauth-destino.js";
import { leerEnPruebaAdmin, tieneSuscripcionMercadopagoActiva } from "../src/lib/admin-db.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";

describe("ADMIN-HARDENING-MOVIL", () => {
  beforeEach(() => {
    crearAlmacenSuscripciones().mapaVivo().clear();
  });

  it("permite /admin y /admin?... en continuarReauthSeguro sin abrir prefijos inválidos", () => {
    expect(continuarReauthSeguro("/admin")).toBe("/admin");
    expect(continuarReauthSeguro("/admin?tab=finanzas")).toBe("/admin?tab=finanzas");
    expect(continuarReauthSeguro("/admin-otro")).toBeUndefined();
    expect(continuarReauthSeguro("//evil.com/admin")).toBeUndefined();
  });

  it("mantiene fallback en memoria para leerEnPruebaAdmin y tieneSuscripcionMercadopagoActiva sin control DB", async () => {
    const prevUrl = process.env.CONTROL_DATABASE_URL;
    delete process.env.CONTROL_DATABASE_URL;
    try {
      crearAlmacenSuscripciones().guardar("sub-adm-1", {
        id: "sub-adm-1",
        tenantId: "t-adm-1",
        planId: "plus",
        estado: "activa",
        desde: null,
        hasta: null,
        planProgramado: null,
        proveedor: "mercadopago",
        proveedorRef: "pre-1",
        estadoCobro: "prueba",
        proximoCobro: null,
        fechaPrimerRechazo: null,
        motivoRechazo: null,
        precioMensualArsCustom: null,
        cupoEmpleadosCustom: null,
        mpInitPointPendiente: null,
      });
      expect(await leerEnPruebaAdmin("t-adm-1")).toBe(true);
      expect(await tieneSuscripcionMercadopagoActiva("t-adm-1")).toBe(true);
      expect(await leerEnPruebaAdmin("t-inexistente")).toBe(false);
    } finally {
      if (prevUrl !== undefined) process.env.CONTROL_DATABASE_URL = prevUrl;
    }
  });

  it("en admin.astro ubica #form-plan antes de #detalle-datos y cuida cards, menú y skeleton móvil", () => {
    const html = readFileSync(join(process.cwd(), "src/pages/admin.astro"), "utf8");
    const idxPlan = html.indexOf('id="form-plan"');
    const idxDatos = html.indexOf('id="detalle-datos"');
    expect(idxPlan).toBeGreaterThan(-1);
    expect(idxDatos).toBeGreaterThan(idxPlan);
    expect(html).toContain("#card-comercios .tabla-scroll { overflow: visible;");
    expect(html).toContain("content-visibility: visible;");
    expect(html).toContain("#tenants-tabla :global(td:first-child) { display: block;");
    expect(html).toContain("#tenants-tabla :global(td[colspan])");
  });
});
