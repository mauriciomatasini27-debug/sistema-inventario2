import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { tenantFeatureOverrides } from "../src/db/schema-admin.js";
import { persistirOverrideAdmin } from "../src/lib/admin-db.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { getControlDb } from "../src/lib/db.js";
import {
  estaActivoBetaIaPreciosAsync,
  FLAG_BETA_IA_PRECIOS,
} from "../src/lib/flags-tenant.js";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";

const AHORA = new Date("2026-12-19T04:00:00.000Z");

describe("ADR-0142 T14: resolución async de beta_ia_precios con fallback a memoria", () => {
  beforeEach(() => {
    resetAdmin();
  });

  it("resuelve false por defecto, true cuando está activo y false cuando expiró", async () => {
    expect(await estaActivoBetaIaPreciosAsync(null, AHORA)).toBe(false);
    expect(await estaActivoBetaIaPreciosAsync("t-mem-1", AHORA)).toBe(false);

    adminStore.overrides.set(`t-mem-1:${FLAG_BETA_IA_PRECIOS}`, {
      tenantId: "t-mem-1",
      flag: FLAG_BETA_IA_PRECIOS,
      valor: true,
      motivo: "piloto",
      expiraEn: null,
      creadoEn: AHORA.toISOString(),
    });
    expect(await estaActivoBetaIaPreciosAsync("t-mem-1", AHORA)).toBe(true);

    adminStore.overrides.set(`t-mem-1:${FLAG_BETA_IA_PRECIOS}`, {
      tenantId: "t-mem-1",
      flag: FLAG_BETA_IA_PRECIOS,
      valor: true,
      motivo: "piloto vencido",
      expiraEn: "2026-12-18T00:00:00.000Z",
      creadoEn: "2026-12-01T00:00:00.000Z",
    });
    expect(await estaActivoBetaIaPreciosAsync("t-mem-1", AHORA)).toBe(false);
  });
});

const URL_A = process.env.PG_TEST_URL_A;

describe.skipIf(!URL_A)("ADR-0142 T14 PostgreSQL real: cold start y actualización en caliente de beta_ia_precios", () => {
  const tid = randomUUID();

  beforeAll(async () => {
    process.env.CONTROL_DATABASE_URL = await asegurarBasePrivada("adr0142_t14_flag_beta", URL_A ?? "");
  });

  afterAll(async () => {
    delete process.env.CONTROL_DATABASE_URL;
  });

  beforeEach(() => {
    resetAdmin();
  });

  afterEach(async () => {
    await getControlDb()
      .delete(tenantFeatureOverrides)
      .where(
        and(
          eq(tenantFeatureOverrides.tenantId, tid),
          eq(tenantFeatureOverrides.flag, FLAG_BETA_IA_PRECIOS),
        ),
      );
    resetAdmin();
  });

  it("lee el override desde tenant_feature_overrides con adminStore vacío (cold start) y refleja cambios en caliente", async () => {
    const okPersist = await persistirOverrideAdmin({
      tenantId: tid,
      flag: FLAG_BETA_IA_PRECIOS,
      valor: true,
      motivo: "piloto-cold-start",
      expiraEn: null,
      creadoPor: "test",
    });
    expect(okPersist).toBe(true);

    resetAdmin();
    expect(adminStore.overrides.size).toBe(0);

    expect(await estaActivoBetaIaPreciosAsync(tid, AHORA)).toBe(true);
    expect(adminStore.overrides.get(`${tid}:${FLAG_BETA_IA_PRECIOS}`)?.valor).toBe(true);

    await getControlDb()
      .update(tenantFeatureOverrides)
      .set({ valor: false })
      .where(
        and(
          eq(tenantFeatureOverrides.tenantId, tid),
          eq(tenantFeatureOverrides.flag, FLAG_BETA_IA_PRECIOS),
        ),
      );

    expect(adminStore.overrides.get(`${tid}:${FLAG_BETA_IA_PRECIOS}`)?.valor).toBe(true);
    expect(await estaActivoBetaIaPreciosAsync(tid, AHORA)).toBe(false);
    expect(adminStore.overrides.get(`${tid}:${FLAG_BETA_IA_PRECIOS}`)?.valor).toBe(false);
  });
});
