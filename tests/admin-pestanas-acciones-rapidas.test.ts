import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ctx } from "./helpers/ctx.js";
import { sesionEnStore } from "./helpers/sesion.js";
import { control, resetStore } from "../src/lib/store.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { GET as getAdminTenants } from "../src/pages/api/admin/tenants.js";
import { POST as postExtenderPrueba } from "../src/pages/api/admin/tenants/extender-prueba.js";
import { ADMIN_PESTANAS, normalizarPestanaAdmin, urlWhatsAppDueno } from "../src/modules/admin/pestanas.js";
import { leerTelefonosDuenoBatch } from "../src/lib/control-db.js";

const ADMIN_SUB = "sub-admin-13";

describe("13: Panel admin 4 pestañas, atajos +7d/+15d y WhatsApp del Dueño", () => {
  beforeEach(() => {
    resetStore();
    resetAdmin();
    process.env.ADMIN_ALLOWLIST_SUBS = ADMIN_SUB;
    delete process.env.CONTROL_DATABASE_URL;
  });

  it("protege GET /api/admin/tenants con allowlist y expone telefono_whatsapp_e164 solo del Dueño verificado", async () => {
    const sinSesion = await getAdminTenants(ctx("http://x/api/admin/tenants"));
    expect(sinSesion.status).toBe(403);

    control.tenants.set("t-wa-1", {
      id: "t-wa-1",
      nombreComercio: "Kiosco Centro",
      slug: "kiosco-centro",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-1",
      esDemo: false,
    });
    control.tenants.set("t-sin-wa", {
      id: "t-sin-wa",
      nombreComercio: "Almacén Sur",
      slug: "almacen-sur",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-2",
      esDemo: false,
    });

    // Vínculo verificado del dueño
    control.botLinks.set("+5491155550001", {
      tenantId: "t-wa-1",
      googleSub: "sub-dueno-1",
      estado: "verificado",
    });
    // Vínculo de empleado o pendiente en t-sin-wa: no debe exponerse
    control.botLinks.set("+5491155550002", {
      tenantId: "t-sin-wa",
      googleSub: "sub-empleado-9",
      estado: "verificado",
    });
    control.botLinks.set("+5491155550003", {
      tenantId: "t-sin-wa",
      googleSub: "sub-dueno-2",
      estado: "pendiente",
    });

    const sid = sesionEnStore(ADMIN_SUB, null);
    const res = await getAdminTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      tenants: Array<{ id: string; telefono_whatsapp_e164: string | null }>;
    };

    const conWa = data.tenants.find((t) => t.id === "t-wa-1");
    const sinWa = data.tenants.find((t) => t.id === "t-sin-wa");
    expect(conWa?.telefono_whatsapp_e164).toBe("+5491155550001");
    expect(sinWa?.telefono_whatsapp_e164).toBeNull();
  });

  it("extiende prueba con atajos +7d y +15d exigiendo reauth y registrando en admin_audit_log", async () => {
    control.tenants.set("t-ext-1", {
      id: "t-ext-1",
      nombreComercio: "Kiosco Norte",
      slug: "kiosco-norte",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-3",
      esDemo: false,
      trialHasta: "2026-12-20T15:00:00.000Z",
    });

    const sidSinReauth = sesionEnStore(ADMIN_SUB, null);
    for (const sesion of control.sessions.values()) {
      if (sesion.googleSub === ADMIN_SUB) {
        sesion.reauthAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      }
    }
    const r401 = await postExtenderPrueba(
      ctx("http://x/api/admin/tenants/extender-prueba", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sidSinReauth}`, "content-type": "application/json" },
        body: { tenant_id: "t-ext-1", dias: 7, motivo: "Atajo +7d" },
      }),
    );
    expect(r401.status).toBe(401);

    const sidConReauth = sesionEnStore(ADMIN_SUB, null);
    const r7 = await postExtenderPrueba(
      ctx("http://x/api/admin/tenants/extender-prueba", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sidConReauth}`, "content-type": "application/json" },
        body: { tenant_id: "t-ext-1", dias: 7, motivo: "Atajo +7d" },
      }),
    );
    expect(r7.status).toBe(200);
    const body7 = (await r7.json()) as { dias: number; nueva_fecha: string };
    expect(body7.dias).toBe(7);

    const r15 = await postExtenderPrueba(
      ctx("http://x/api/admin/tenants/extender-prueba", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sidConReauth}`, "content-type": "application/json" },
        body: { tenant_id: "t-ext-1", dias: 15, motivo: "Atajo +15d" },
      }),
    );
    expect(r15.status).toBe(200);
    const body15 = (await r15.json()) as { dias: number };
    expect(body15.dias).toBe(15);

    const actos = adminStore.actos.filter((a) => a.tenantId === "t-ext-1");
    expect(actos).toHaveLength(2);
    expect(actos.map((a) => a.actoKind)).toEqual(["prueba_extendida", "prueba_extendida"]);
  });

  it("normaliza pestañas y arma enlaces wa.me/<e164> seguros", () => {
    expect(ADMIN_PESTANAS.map((p) => p.id)).toEqual(["finanzas", "comercios", "embudo", "salud"]);
    expect(normalizarPestanaAdmin("finanzas")).toBe("finanzas");
    expect(normalizarPestanaAdmin("desconocida")).toBe("comercios");
    expect(urlWhatsAppDueno("+54 9 11 5555-0001")).toBe("https://wa.me/5491155550001");
    expect(urlWhatsAppDueno(null)).toBeNull();
    expect(urlWhatsAppDueno("")).toBeNull();
  });

  it("admin.astro cablea las 4 pestañas, atajos +7d/+15d y botón WhatsApp", () => {
    const html = readFileSync(resolve(process.cwd(), "src/pages/admin.astro"), "utf8");
    expect(html).toContain("ADMIN_PESTANAS");
    expect(html).toContain("panel-finanzas");
    expect(html).toContain("panel-comercios");
    expect(html).toContain("panel-embudo");
    expect(html).toContain("panel-salud");
    expect(html).toContain("extender_prueba_7");
    expect(html).toContain("extender_prueba_15");
    expect(html).toContain("btn-whatsapp-dueno");
    expect(html).toContain("urlWhatsAppDueno");
  });

  it("maneja estado vacío de comercios y fallback si control DB falla al leer teléfonos", async () => {
    const sid = sesionEnStore(ADMIN_SUB, null);
    const resVacio = await getAdminTenants(
      ctx("http://x/api/admin/tenants", { headers: { cookie: `__Host-sesion=${sid}` } }),
    );
    expect(resVacio.status).toBe(200);
    expect(await resVacio.json()).toEqual({ tenants: [] });

    control.tenants.set("t-fallback-1", {
      id: "t-fallback-1",
      nombreComercio: "Comercio Fallback",
      slug: "comercio-fallback",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-fb",
      esDemo: false,
    });
    control.botLinks.set("+5491166667777", {
      tenantId: "t-fallback-1",
      googleSub: "sub-dueno-fb",
      estado: "verificado",
    });

    process.env.CONTROL_DATABASE_URL = "postgres://invalido:5432/noexiste";
    try {
      const telefonos = await leerTelefonosDuenoBatch();
      expect(telefonos.get("t-fallback-1")).toBe("+5491166667777");
    } finally {
      delete process.env.CONTROL_DATABASE_URL;
    }
  });
});
