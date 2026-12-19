import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { priceSettings, pricingAuditLog } from "../src/db/schema-precios.js";
import { getTenantDb } from "../src/lib/db.js";
import { leerPriceSettings } from "../src/lib/repos/precios.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { actualizarSettings, SETTINGS_DEFECTO } from "../src/modules/pricing/precios.js";
import { GET as getSettings, PUT as putSettings } from "../src/pages/api/prices/settings.js";
import { ctx } from "./helpers/ctx.js";

const RAIZ = resolve(import.meta.dirname, "..");
const AHORA = new Date();

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

function registrarUsuario(tenantId: string, sub: string, rol: "dueno" | "empleado") {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: `Kiosco ${tenantId.slice(0, 6)}`,
      slug: `kiosco-${tenantId}`,
      estado: "activo",
      plan: "base",
      moneda: "ARS",
      ownerGoogleSub: rol === "dueno" ? sub : "otro-dueno",
      esDemo: false,
    });
  }
  control.memberships.set(`m-${tenantId}-${sub}`, {
    id: `m-${tenantId}-${sub}`,
    tenantId,
    googleSub: sub,
    rol,
    permisos: [],
    estado: "activo",
  });
}

function cookieUsuario(tenantId: string, sub: string): string {
  const c = crearSesion({ googleSub: sub, tenantId, ahora: AHORA });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: AHORA.toISOString(),
  });
  return `__Host-sesion=${c.idPlano}`;
}

describe("ADR-0142 T8 (#688): impuestos_bp y comisiones_bp en Settings, API, aislamiento y UI", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("SETTINGS_DEFECTO expone impuestosBp=0 y comisionesBp=0; actualizarSettings valida rango 0..5999", () => {
    expect(SETTINGS_DEFECTO.impuestosBp).toBe(0);
    expect(SETTINGS_DEFECTO.comisionesBp).toBe(0);

    const ok = actualizarSettings({
      rol: "dueno",
      online: true,
      parche: { impuestosBp: 350, comisionesBp: 499 },
      quien: "dueno-1",
      ahoraIso: AHORA.toISOString(),
    });
    expect(ok.status).toBe(200);
    if (ok.status === 200) {
      expect(ok.settings.impuestosBp).toBe(350);
      expect(ok.settings.comisionesBp).toBe(499);
    }

    for (const parche of [
      { impuestosBp: -1 },
      { impuestosBp: 6_000 },
      { impuestosBp: 12.5 },
      { comisionesBp: -5 },
      { comisionesBp: 6_000 },
      { comisionesBp: 1.1 },
    ]) {
      const mal = actualizarSettings({
        rol: "dueno",
        online: true,
        parche,
        quien: "dueno-1",
        ahoraIso: AHORA.toISOString(),
      });
      expect(mal.status).toBe(422);
    }
  });

  it("API GET/PUT /api/prices/settings guarda y aisla impuestos_bp y comisiones_bp por tenant, solo Dueño", async () => {
    const tA = randomUUID();
    const tB = randomUUID();
    registrarUsuario(tA, "dueno-a", "dueno");
    registrarUsuario(tA, "emp-a", "empleado");
    registrarUsuario(tB, "dueno-b", "dueno");

    const hDuenoA = { cookie: cookieUsuario(tA, "dueno-a") };
    const hEmpA = { cookie: cookieUsuario(tA, "emp-a") };
    const hDuenoB = { cookie: cookieUsuario(tB, "dueno-b") };

    const g0 = (await conTenant(tA, () =>
      getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers: hDuenoA })),
    )) as Response;
    expect(g0.status).toBe(200);
    expect(await g0.json()).toMatchObject({ impuestos_bp: 0, comisiones_bp: 0 });

    const pEmp = (await conTenant(tA, () =>
      putSettings(
        ctx("http://x/api/prices/settings", {
          method: "PUT",
          headers: hEmpA,
          body: { impuestos_bp: 300, comisiones_bp: 200 },
        }),
      ),
    )) as Response;
    expect(pEmp.status).toBe(403);

    const pBad = (await conTenant(tA, () =>
      putSettings(
        ctx("http://x/api/prices/settings", {
          method: "PUT",
          headers: hDuenoA,
          body: { impuestos_bp: 6_000 },
        }),
      ),
    )) as Response;
    expect(pBad.status).toBe(422);

    const pOkA = (await conTenant(tA, () =>
      putSettings(
        ctx("http://x/api/prices/settings", {
          method: "PUT",
          headers: hDuenoA,
          body: { impuestos_bp: 450, comisiones_bp: 320 },
        }),
      ),
    )) as Response;
    expect(pOkA.status).toBe(200);
    expect(await pOkA.json()).toMatchObject({ impuestos_bp: 450, comisiones_bp: 320 });

    const gA = (await conTenant(tA, () =>
      getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers: hDuenoA })),
    )) as Response;
    expect(await gA.json()).toMatchObject({ impuestos_bp: 450, comisiones_bp: 320 });

    const gB = (await conTenant(tB, () =>
      getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers: hDuenoB })),
    )) as Response;
    expect(await gB.json()).toMatchObject({ impuestos_bp: 0, comisiones_bp: 0 });
  });

  it("UI de configuración de precios expone campos de impuestos_bp y comisiones_bp para el Dueño", () => {
    const astro = readFileSync(resolve(RAIZ, "src/pages/panel/_secciones/ProductosPreciosReglas.astro"), "utf8");
    expect(astro).toContain('id="config-impuestos"');
    expect(astro).toContain('data-campo="impuestos_bp"');
    expect(astro).toContain('id="config-comisiones"');
    expect(astro).toContain('data-campo="comisiones_bp"');
    expect(astro).toContain("impuestos_bp:");
    expect(astro).toContain("comisiones_bp:");
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("ADR-0142 T8 (#688) PostgreSQL real: persistencia y aislamiento de tasas por tenant", () => {
  const tenantsCreados: string[] = [];

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(async () => {
    if (PG_URL && tenantsCreados.length > 0) {
      process.env.TENANT_MODE = "shared";
      process.env.TENANT_DATABASE_URL = PG_URL;
      for (const tid of tenantsCreados.splice(0)) {
        const db = getTenantDb(tid);
        await db.delete(pricingAuditLog).where(eq(pricingAuditLog.tenantId, tid));
        await db.delete(priceSettings).where(eq(priceSettings.tenantId, tid));
      }
    }
    modoSingleSinDb();
    resetStore();
  });

  it("persiste impuestos_bp y comisiones_bp en Postgres y aisla entre tenants", async () => {
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG_URL;
    const tA = randomUUID();
    const tB = randomUUID();
    tenantsCreados.push(tA, tB);
    registrarUsuario(tA, "dueno-pg-a", "dueno");
    registrarUsuario(tB, "dueno-pg-b", "dueno");

    const hA = { cookie: cookieUsuario(tA, "dueno-pg-a") };
    const hB = { cookie: cookieUsuario(tB, "dueno-pg-b") };

    const putA = (await conTenant(tA, () =>
      putSettings(
        ctx("http://x/api/prices/settings", {
          method: "PUT",
          headers: hA,
          body: { impuestos_bp: 550, comisiones_bp: 275 },
        }),
      ),
    )) as Response;
    expect(putA.status).toBe(200);
    expect(await putA.json()).toMatchObject({ impuestos_bp: 550, comisiones_bp: 275, fuente: "db" });

    conTenant(tA, () => store.priceSettings.clear());
    const leidoA = await conTenant(tA, () => leerPriceSettings());
    expect(leidoA.fuente).toBe("db");
    expect(leidoA.settings.impuestosBp).toBe(550);
    expect(leidoA.settings.comisionesBp).toBe(275);

    const leidoB = await conTenant(tB, () => leerPriceSettings());
    expect(leidoB.fuente).toBe("db");
    expect(leidoB.settings.impuestosBp).toBe(0);
    expect(leidoB.settings.comisionesBp).toBe(0);

    const getB = (await conTenant(tB, () =>
      getSettings(ctx("http://x/api/prices/settings", { method: "GET", headers: hB })),
    )) as Response;
    expect(getB.status).toBe(200);
    expect(await getB.json()).toMatchObject({ impuestos_bp: 0, comisiones_bp: 0 });
  });
});
