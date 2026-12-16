import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { sesionEnStore } from "./helpers/sesion.js";
import { control, resetStore } from "../src/lib/store.js";
import { resetAdmin } from "../src/lib/admin-store.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import {
  actualizarProspectoBot,
  registrarOActualizarProspecto,
} from "../src/lib/repos/prospectos.js";
import { GET as getAdminEmbudo } from "../src/pages/api/admin/embudo.js";

const ADMIN_SUB = "sub-admin-15";

describe("15: Panel admin bloque Embudo y Prospectos calientes", () => {
  beforeEach(() => {
    resetStore();
    resetAdmin();
    crearAlmacenSuscripciones().mapaVivo().clear();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.CONTROL_DATABASE_URL;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("exige allowlist admin y maneja estado vacío limpiamente", async () => {
    const sinSesion = await getAdminEmbudo(ctx("http://x/api/admin/embudo"));
    expect(sinSesion.status).toBe(403);

    const noAdminSid = sesionEnStore("sub-usuario-comun", null);
    const noAdmin = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo", { headers: { cookie: `__Host-sesion=${noAdminSid}` } }),
    );
    expect(noAdmin.status).toBe(403);

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual({
      filtros: { origen: null, estado: null },
      total_prospectos: 0,
      total_comercios: 0,
      etapas: {
        nuevo: 0,
        demo_vista: 0,
        link_mp_enviado: 0,
        prueba_iniciada: 0,
        convertido: 0,
        perdido: 0,
      },
      por_origen: [],
      prospectos_calientes: [],
    });
  });

  it("desglosa el embudo por origen (utm_source/utm_campaign/canal) y cuenta etapas de Prospecto y comercios reales", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T15:00:00Z"));

    // 1. Prospecto Click-to-WhatsApp en nuevo
    await registrarOActualizarProspecto({
      telefonoE164: "+5491111110001",
      atribucion: { ctwaClid: "ctwa-abc", utmSource: "meta", utmCampaign: "ctwa_kioscos" },
      ahoraMs: Date.parse("2026-12-16T10:00:00Z"),
    });

    // 2. Prospecto Click-to-WhatsApp convertido con tenant vinculado (sin atribucion propia en tenant)
    await registrarOActualizarProspecto({
      telefonoE164: "+5491111110002",
      atribucion: { ctwaClid: "ctwa-def", utmSource: "meta", utmCampaign: "ctwa_kioscos" },
      ahoraMs: Date.parse("2026-12-15T10:00:00Z"),
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491111110002",
      patch: { estado: "convertido", tenantId: "t-ctwa-1", nombre: "Kiosco Centro" },
      ahoraMs: Date.parse("2026-12-16T11:00:00Z"),
    });
    control.tenants.set("t-ctwa-1", {
      id: "t-ctwa-1",
      nombreComercio: "Kiosco Centro",
      slug: "kiosco-centro",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-ctwa-1",
      esDemo: false,
    });

    // 3. Prospecto Google Ads en demo_vista
    await registrarOActualizarProspecto({
      telefonoE164: "+5491111110003",
      atribucion: { utmSource: "google", utmMedium: "cpc", utmCampaign: "busqueda_pos", gclid: "GCLID_1" },
      ahoraMs: Date.parse("2026-12-16T12:00:00Z"),
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491111110003",
      patch: { estado: "demo_vista", nombre: "Almacén Norte", rubro: "almacen" },
      ahoraMs: Date.parse("2026-12-16T13:00:00Z"),
    });

    // 4. Comercio real directo desde web con atribución GBP (sin prospecto)
    control.tenants.set("t-gbp-1", {
      id: "t-gbp-1",
      nombreComercio: "Fiambrería Plaza",
      slug: "fiambreria-plaza",
      estado: "activo",
      plan: "prueba",
      moneda: "ARS",
      ownerGoogleSub: "sub-gbp-1",
      esDemo: false,
      atribucion: {
        utmSource: "gbp",
        utmMedium: "organic",
        utmCampaign: "perfil_maps",
        utmContent: null,
        utmTerm: null,
        gclid: null,
        fbclid: null,
      },
    });

    // 5. Comercio demo -> excluido de total_comercios y por_origen
    control.tenants.set("t-demo-ignorar", {
      id: "t-demo-ignorar",
      nombreComercio: "Demo",
      slug: "demo",
      estado: "activo",
      plan: "demo",
      moneda: "ARS",
      ownerGoogleSub: "sub-demo",
      esDemo: true,
    });

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.total_prospectos).toBe(3);
    expect(data.total_comercios).toBe(2);
    expect(data.etapas).toEqual({
      nuevo: 1,
      demo_vista: 1,
      link_mp_enviado: 0,
      prueba_iniciada: 0,
      convertido: 1,
      perdido: 0,
    });
    expect(data.por_origen).toEqual([
      {
        canal: "click_to_whatsapp",
        utm_source: "meta",
        utm_campaign: "ctwa_kioscos",
        prospectos: 2,
        comercios: 1,
        por_etapa: {
          nuevo: 1,
          demo_vista: 0,
          link_mp_enviado: 0,
          prueba_iniciada: 0,
          convertido: 1,
          perdido: 0,
        },
      },
      {
        canal: "google_business_profile",
        utm_source: "gbp",
        utm_campaign: "perfil_maps",
        prospectos: 0,
        comercios: 1,
        por_etapa: {
          nuevo: 0,
          demo_vista: 0,
          link_mp_enviado: 0,
          prueba_iniciada: 0,
          convertido: 0,
          perdido: 0,
        },
      },
      {
        canal: "google_ads",
        utm_source: "google",
        utm_campaign: "busqueda_pos",
        prospectos: 1,
        comercios: 0,
        por_etapa: {
          nuevo: 0,
          demo_vista: 1,
          link_mp_enviado: 0,
          prueba_iniciada: 0,
          convertido: 0,
          perdido: 0,
        },
      },
    ]);
  });

  it("lista Prospectos calientes (demo_vista y link_mp_enviado sin suscribir) ordenados por recencia con WhatsApp y tiempo desde última interacción", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T15:00:00Z"));

    // 1. demo_vista hace 2 horas (más antiguo)
    await registrarOActualizarProspecto({
      telefonoE164: "+5491155550001",
      atribucion: { utmSource: "gbp", utmCampaign: "maps_caba" },
      ahoraMs: Date.parse("2026-12-16T12:00:00Z"),
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155550001",
      patch: { estado: "demo_vista", nombre: "Kiosco Viejo", rubro: "kiosco" },
      ahoraMs: Date.parse("2026-12-16T13:00:00Z"),
    });

    // 2. link_mp_enviado hace 15 minutos (más reciente -> primero)
    await registrarOActualizarProspecto({
      telefonoE164: "+5491155550002",
      atribucion: { ctwaClid: "ctwa-hot-1", utmCampaign: "promo_dic" },
      ahoraMs: Date.parse("2026-12-16T14:00:00Z"),
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155550002",
      patch: { estado: "link_mp_enviado", nombre: "Almacén Caliente", rubro: "almacen" },
      ahoraMs: Date.parse("2026-12-16T14:45:00Z"),
    });

    // 3. link_mp_enviado pero ya con tenant suscripto -> excluido de calientes
    await registrarOActualizarProspecto({
      telefonoE164: "+5491155550003",
      ahoraMs: Date.parse("2026-12-16T14:50:00Z"),
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491155550003",
      patch: { estado: "link_mp_enviado", nombre: "Ya Suscripto", tenantId: "t-ya-sub" },
      ahoraMs: Date.parse("2026-12-16T14:55:00Z"),
    });
    crearAlmacenSuscripciones().guardar("sub-ya", {
      id: "sub-ya",
      tenantId: "t-ya-sub",
      planId: "plus",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "mercadopago",
    });

    // 4. nuevo -> excluido de calientes
    await registrarOActualizarProspecto({
      telefonoE164: "+5491155550004",
      ahoraMs: Date.parse("2026-12-16T14:59:00Z"),
    });

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.prospectos_calientes).toHaveLength(2);
    expect(data.prospectos_calientes[0]).toMatchObject({
      nombre: "Almacén Caliente",
      rubro: "almacen",
      estado: "link_mp_enviado",
      canal: "click_to_whatsapp",
      utm_campaign: "promo_dic",
      origen_etiqueta: "Click-to-WhatsApp · promo_dic",
      minutos_desde_ultima_interaccion: 15,
      tiempo_desde_ultima_interaccion: "hace 15 min",
      telefono_e164: "+5491155550002",
      whatsapp_url: "https://wa.me/5491155550002",
    });
    expect(data.prospectos_calientes[1]).toMatchObject({
      nombre: "Kiosco Viejo",
      rubro: "kiosco",
      estado: "demo_vista",
      canal: "google_business_profile",
      utm_source: "gbp",
      utm_campaign: "maps_caba",
      origen_etiqueta: "Google Business Profile · maps_caba",
      minutos_desde_ultima_interaccion: 120,
      tiempo_desde_ultima_interaccion: "hace 2 h",
      telefono_e164: "+5491155550001",
      whatsapp_url: "https://wa.me/5491155550001",
    });
  });

  it("filtra por origen (canal/utm_source/utm_campaign) y estado, rechaza estado inválido con 422 y maneja sin resultados", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T15:00:00Z"));

    await registrarOActualizarProspecto({
      telefonoE164: "+5491166660001",
      atribucion: { ctwaClid: "ctwa-f1", utmSource: "meta", utmCampaign: "verano" },
      ahoraMs: Date.parse("2026-12-16T14:00:00Z"),
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491166660001",
      patch: { estado: "link_mp_enviado", nombre: "Kiosco Verano" },
      ahoraMs: Date.parse("2026-12-16T14:30:00Z"),
    });

    await registrarOActualizarProspecto({
      telefonoE164: "+5491166660002",
      atribucion: { utmSource: "google", utmMedium: "cpc", utmCampaign: "kioscos_gads", gclid: "G-9" },
      ahoraMs: Date.parse("2026-12-16T14:00:00Z"),
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491166660002",
      patch: { estado: "demo_vista", nombre: "Kiosco GAds" },
      ahoraMs: Date.parse("2026-12-16T14:40:00Z"),
    });

    const sid = sesionEnStore(ADMIN_SUB, null);

    // 1. Filtro por canal
    const rCanal = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo?origen=google_ads", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(rCanal.status).toBe(200);
    const dCanal = await rCanal.json();
    expect(dCanal.filtros).toEqual({ origen: "google_ads", estado: null });
    expect(dCanal.total_prospectos).toBe(1);
    expect(dCanal.etapas.demo_vista).toBe(1);
    expect(dCanal.etapas.link_mp_enviado).toBe(0);
    expect(dCanal.por_origen).toHaveLength(1);
    expect(dCanal.prospectos_calientes).toHaveLength(1);
    expect(dCanal.prospectos_calientes[0].nombre).toBe("Kiosco GAds");

    // 2. Filtro por utm_campaign + estado
    const rCombo = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo?origen=verano&estado=link_mp_enviado", {
        headers: { cookie: `__Host-sesion=${sid}` },
      }),
    );
    expect(rCombo.status).toBe(200);
    const dCombo = await rCombo.json();
    expect(dCombo.filtros).toEqual({ origen: "verano", estado: "link_mp_enviado" });
    expect(dCombo.por_origen).toHaveLength(1);
    expect(dCombo.prospectos_calientes).toHaveLength(1);
    expect(dCombo.prospectos_calientes[0].nombre).toBe("Kiosco Verano");

    // 3. Filtro sin coincidencias (solo por estado) -> totales y listas en 0/vacío
    const rVacio = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo?estado=perdido", {
        headers: { cookie: `__Host-sesion=${sid}` },
      }),
    );
    expect(rVacio.status).toBe(200);
    const dVacio = await rVacio.json();
    expect(dVacio.total_prospectos).toBe(0);
    expect(dVacio.total_comercios).toBe(0);
    expect(dVacio.por_origen).toEqual([]);
    expect(dVacio.prospectos_calientes).toEqual([]);

    // 4. Estado inválido -> 422
    const rInv = await getAdminEmbudo(
      ctx("http://x/api/admin/embudo?estado=cualquiera", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(rInv.status).toBe(422);
  });

  it("hace fallback al espejo en memoria si la base de control falla", async () => {
    await registrarOActualizarProspecto({
      telefonoE164: "+5491177770001",
      atribucion: { utmSource: "gbp" },
      ahoraMs: Date.parse("2026-12-16T14:00:00Z"),
    });
    await actualizarProspectoBot({
      telefonoE164: "+5491177770001",
      patch: { estado: "demo_vista", nombre: "Kiosco Fallback" },
      ahoraMs: Date.parse("2026-12-16T14:30:00Z"),
    });

    process.env.CONTROL_DATABASE_URL = "postgres://invalido:5432/noexiste";
    try {
      const sid = sesionEnStore(ADMIN_SUB, null);
      const res = await getAdminEmbudo(
        ctx("http://x/api/admin/embudo", { headers: { cookie: `__Host-sesion=${sid}` } }),
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.total_prospectos).toBe(1);
      expect(data.prospectos_calientes).toHaveLength(1);
      expect(data.prospectos_calientes[0].nombre).toBe("Kiosco Fallback");
    } finally {
      delete process.env.CONTROL_DATABASE_URL;
    }
  });

  it("admin.astro cablea etapas del embudo, desglose por origen, filtros y Prospectos calientes con WhatsApp", () => {
    const html = readFileSync(resolve(import.meta.dirname, "../src/pages/admin.astro"), "utf8");
    expect(html).toContain("embudo-etapa-nuevo");
    expect(html).toContain("embudo-etapa-demo-vista");
    expect(html).toContain("embudo-etapa-link-mp");
    expect(html).toContain("embudo-etapa-prueba");
    expect(html).toContain("embudo-etapa-convertido");
    expect(html).toContain("embudo-filtro-origen");
    expect(html).toContain("embudo-filtro-utm");
    expect(html).toContain("embudo-filtro-estado");
    expect(html).toContain("embudo-calientes-tabla");
    expect(html).toContain("embudo-calientes-vacio");
    expect(html).toContain("embudo-origenes-tabla");
    expect(html).toContain("embudo-origenes-vacio");
    expect(html).toContain("/api/admin/embudo");
  });
});
