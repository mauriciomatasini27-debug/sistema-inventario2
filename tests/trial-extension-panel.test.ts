import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mensajePruebaActiva, resumenExtensionTrialPanel } from "../src/lib/trial-extension-panel.js";
import {
  intentarExtenderTrialComercio,
  whatsappVerificadoDelComercio,
} from "../src/lib/trial-extension-comercio.js";
import { control } from "../src/lib/store.js";
import type { Suscripcion } from "../src/modules/planes/proveedor.js";

const TENANT_TEST = "t-pr3-ext-test";

function limpiarEstadoTest(): void {
  control.tenants.delete(TENANT_TEST);
  for (const [k, v] of [...control.botLinks.entries()]) {
    if (v.tenantId === TENANT_TEST) control.botLinks.delete(k);
  }
  for (const [k, v] of [...control.memberships.entries()]) {
    if (v.tenantId === TENANT_TEST) control.memberships.delete(k);
  }
}

afterEach(() => {
  limpiarEstadoTest();
});

describe("PR 3: Progreso y aviso de +4 días extra en /panel", () => {
  it("oculta el bloque cuando no aplica, falta payload o aplica es undefined", () => {
    expect(resumenExtensionTrialPanel(null)).toBeNull();
    expect(resumenExtensionTrialPanel(undefined)).toBeNull();
    expect(resumenExtensionTrialPanel({ extendido: false })).toBeNull();
    expect(resumenExtensionTrialPanel({ aplica: false, extendido: false })).toBeNull();
  });

  it("no miente con CTA falso si ambos hitos están cumplidos pero extendido sigue en false", () => {
    expect(
      resumenExtensionTrialPanel({
        aplica: true,
        extendido: false,
        whatsapp_verificado: true,
        productos_cumplido: true,
        proveedores_cumplido: false,
      }),
    ).toBeNull();
  });

  it("muestra progreso 0/2 con enlace a WhatsApp cuando faltan ambos hitos", () => {
    const res = resumenExtensionTrialPanel({
      aplica: true,
      extendido: false,
      dias_extra: 4,
      hitos_cumplidos: 0,
      hitos_requeridos: 2,
      whatsapp_verificado: false,
      productos_cumplido: false,
      proveedores_cumplido: false,
    });
    expect(res).toEqual({
      estado: "en_progreso",
      mensaje: "Sumá +4 días gratis: vinculá tu WhatsApp y cargá 5 productos o 1 proveedor (0/2).",
      accionTexto: "Vincular WhatsApp",
      accionHref: "/panel/bot?seccion=configuracion",
    });
  });

  it("muestra 1/2 pidiendo WhatsApp aunque ya tenga 5 productos y proveedor", () => {
    const res = resumenExtensionTrialPanel({
      aplica: true,
      extendido: false,
      dias_extra: 4,
      hitos_cumplidos: 2,
      hitos_requeridos: 2,
      whatsapp_verificado: false,
      productos_cumplido: true,
      proveedores_cumplido: true,
    });
    expect(res).toEqual({
      estado: "en_progreso",
      mensaje: "Te falta solo vincular WhatsApp para sumar +4 días gratis (1/2).",
      accionTexto: "Vincular WhatsApp",
      accionHref: "/panel/bot?seccion=configuracion",
    });
  });

  it("muestra 1/2 pidiendo catálogo o proveedor cuando WhatsApp ya está verificado", () => {
    const res = resumenExtensionTrialPanel({
      aplica: true,
      extendido: false,
      dias_extra: 4,
      hitos_cumplidos: 1,
      hitos_requeridos: 2,
      whatsapp_verificado: true,
      productos_cumplido: false,
      proveedores_cumplido: false,
    });
    expect(res).toEqual({
      estado: "en_progreso",
      mensaje: "Te falta cargar 5 productos o 1 proveedor para sumar +4 días gratis (1/2).",
      accionTexto: "Ir a productos",
      accionHref: "/panel/productos",
    });
  });

  it("muestra confirmación y actualiza días del banner cuando se desbloquea", () => {
    const recien = resumenExtensionTrialPanel({
      aplica: true,
      extendido: true,
      recien_extendido: true,
      dias_extra: 4,
      dias_restantes: 12,
    });
    expect(recien).toEqual({
      estado: "extendido",
      mensaje: "¡Desbloqueaste +4 días extra de prueba gratis!",
      mensajeBannerActualizado: "Te quedan 12 días de prueba gratis.",
    });

    const yaExt = resumenExtensionTrialPanel({
      aplica: true,
      extendido: true,
      recien_extendido: false,
      dias_extra: 4,
      dias_restantes: 1,
    });
    expect(yaExt).toEqual({
      estado: "extendido",
      mensaje: "+4 días extra activados.",
      mensajeBannerActualizado: "Te queda 1 día de prueba gratis.",
    });
    expect(mensajePruebaActiva(0)).toBe("Hoy vence tu prueba gratis.");
  });

  it("whatsappVerificadoDelComercio es fail-closed si ownerGoogleSub está vacío", () => {
    control.tenants.set(TENANT_TEST, {
      id: TENANT_TEST,
      nombreComercio: "Kiosco Prueba",
      slug: "kiosco-prueba",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "",
      esDemo: false,
      trialHasta: "2026-12-31T15:00:00.000Z",
    });
    control.memberships.set(`${TENANT_TEST}:emp-1`, {
      id: "m-emp-1",
      tenantId: TENANT_TEST,
      googleSub: "emp-1",
      rol: "empleado",
      estado: "activo",
      puedeUsarBot: true,
      permisos: [],
    });
    control.botLinks.set("+5493547000001", {
      tenantId: TENANT_TEST,
      googleSub: "emp-1",
      estado: "verificado",
    });
    expect(whatsappVerificadoDelComercio(TENANT_TEST)).toBe(false);

    control.memberships.set(`${TENANT_TEST}:dueno-1`, {
      id: "m-dueno-1",
      tenantId: TENANT_TEST,
      googleSub: "dueno-1",
      rol: "dueno",
      estado: "activo",
      puedeUsarBot: true,
      permisos: [],
    });
    control.botLinks.set("+5493547000002", {
      tenantId: TENANT_TEST,
      googleSub: "dueno-1",
      estado: "verificado",
    });
    expect(whatsappVerificadoDelComercio(TENANT_TEST)).toBe(true);
  });

  it("extiende una sola vez en runtime y excluye preapproval MP", async () => {
    control.tenants.set(TENANT_TEST, {
      id: TENANT_TEST,
      nombreComercio: "Kiosco Runtime",
      slug: "kiosco-runtime",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "dueno-rt",
      esDemo: false,
      trialHasta: "2026-12-31T15:00:00.000Z",
    });
    control.botLinks.set("+5493547000003", {
      tenantId: TENANT_TEST,
      googleSub: "dueno-rt",
      estado: "verificado",
    });
    const subMp = {
      estadoCobro: "prueba",
      origen: "mercadopago",
      proveedorRef: "pre-123",
    } as unknown as Suscripcion;
    const bloqueada = await intentarExtenderTrialComercio({
      tenantId: TENANT_TEST,
      conteos: { productos: 5, proveedores: 1 },
      suscripcion: subMp,
      ahoraMs: Date.parse("2026-12-25T15:00:00.000Z"),
      skipRehidratarWhatsapp: true,
    });
    expect(bloqueada.aplica).toBe(false);
    expect(bloqueada.extendido).toBe(false);

    const subPrueba = {
      estadoCobro: "prueba",
      origen: "manual",
      proveedorRef: null,
    } as unknown as Suscripcion;
    const primera = await intentarExtenderTrialComercio({
      tenantId: TENANT_TEST,
      conteos: { productos: 5, proveedores: 0 },
      suscripcion: subPrueba,
      ahoraMs: Date.parse("2026-12-25T15:00:00.000Z"),
      skipRehidratarWhatsapp: true,
    });
    expect(primera.aplica).toBe(true);
    expect(primera.extendido).toBe(true);
    expect(primera.recienExtendido).toBe(true);
    expect(control.tenants.get(TENANT_TEST)?.trialHasta).toBe("2027-01-04T15:00:00.000Z");

    const segunda = await intentarExtenderTrialComercio({
      tenantId: TENANT_TEST,
      conteos: { productos: 6, proveedores: 1 },
      suscripcion: subPrueba,
      ahoraMs: Date.parse("2026-12-26T15:00:00.000Z"),
      skipRehidratarWhatsapp: true,
    });
    expect(segunda.extendido).toBe(true);
    expect(segunda.recienExtendido).toBe(false);
    expect(control.tenants.get(TENANT_TEST)?.trialHasta).toBe("2027-01-04T15:00:00.000Z");
  });

  it("conecta el banner cliente puro en la isla de /panel", () => {
    const panel = readFileSync(resolve("src/pages/panel.astro"), "utf8");

    expect(panel).toContain("../lib/trial-extension-panel.js");
    expect(panel).toContain("/api/onboarding/estado?tenant_id=");
    expect(panel).toContain("data-trial-extension-aplica");
  });
});
