import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { emailSuppressions } from "../src/db/schema-email.js";
import { getTenantDb } from "../src/lib/db.js";
import { supresionActiva } from "../src/lib/repos/email-supresiones.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { banner_supresion } from "../src/modules/email/banner-supresion.js";
import { hash_email } from "../src/modules/email/entregabilidad.js";

// NE9.9: banner no bloqueante cuando el email del usuario está suprimido.

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("NE9.9 copy del banner", () => {
  const email = "duenio@ejemplo.com";

  it("explica cada motivo y nombra la dirección", () => {
    expect(banner_supresion({ motivo: "duro", email }).detalle.toLowerCase()).toContain("rebot");
    expect(banner_supresion({ motivo: "queja", email }).detalle.toLowerCase()).toContain("spam");
    expect(banner_supresion({ motivo: "blando_temporal", email }).detalle.toLowerCase()).toContain("temporal");
    for (const motivo of ["duro", "queja", "blando_temporal", "otro"]) {
      expect(banner_supresion({ motivo, email }).detalle).toContain(email);
    }
  });

  it("no filtra el hash en la clave ni en el texto", () => {
    for (const motivo of ["duro", "queja", "blando_temporal"]) {
      const b = banner_supresion({ motivo, email });
      expect(JSON.stringify(b)).not.toMatch(/[0-9a-f]{64}/);
    }
  });
});

const hayPG = Boolean(process.env.PG_TEST_URL_A);
const ENV_KEYS = ["TENANT_MODE", "TENANT_DATABASE_URL", "CONTROL_DATABASE_URL"] as const;

describe.skipIf(!hayPG)("NE9.9 supresión activa en Postgres", () => {
  const tenant = randomUUID();
  const hashes: string[] = [];
  const snap: Partial<Record<string, string | undefined>> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) snap[k] = process.env[k];
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = process.env.PG_TEST_URL_A;
    delete process.env.CONTROL_DATABASE_URL;
    resetStore();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      const v = snap[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  afterAll(async () => {
    if (!hayPG) return;
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = process.env.PG_TEST_URL_A;
    if (hashes.length) {
      await conTenant(tenant, () =>
        getTenantDb().delete(emailSuppressions).where(inArray(emailSuppressions.emailHash, hashes)),
      );
    }
    resetStore();
  });

  async function sembrar(email: string, motivo: string, hasta: Date | null): Promise<void> {
    const h = hash_email(email);
    hashes.push(h);
    await conTenant(tenant, () => getTenantDb().insert(emailSuppressions).values({ emailHash: h, motivo, hasta }));
  }

  it("devuelve la supresión activa", async () => {
    const email = `duro-${randomUUID()}@ejemplo.com`;
    await sembrar(email, "duro", null);
    expect(await supresionActiva(tenant, email)).toMatchObject({ motivo: "duro" });
  });

  it("ignora una temporal expirada", async () => {
    const email = `expirada-${randomUUID()}@ejemplo.com`;
    await sembrar(email, "blando_temporal", new Date(Date.now() - 1000));
    expect(await supresionActiva(tenant, email)).toBeNull();
  });

  it("sin fila devuelve null", async () => {
    expect(await supresionActiva(tenant, `libre-${randomUUID()}@ejemplo.com`)).toBeNull();
  });
});

describe("NE9.9 banner en PanelShell", () => {
  it("delega la consulta a una server island solo para dueño y renderiza el banner descartable", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    const banner = leer("src/components/panel/BannerSupresion.astro");
    expect(shell).toContain("<BannerSupresion server:defer");
    expect(shell).toContain('rolMembresia === "dueno"');
    expect(shell).toContain("bannerTenantId");
    expect(banner).toContain("supresionActiva");
    expect(banner).toContain("puedeVerTenantDeRequest");
    expect(banner).toContain('Astro.response.headers.set("Cache-Control", "private, no-store")');
    expect(banner).toContain("data-banner-supresion");
    expect(banner).toContain("Revisar");
    expect(banner).toContain("data-banner-descartar");
    expect(banner).toContain("sessionStorage");
    expect(banner).not.toContain("emailHash");
  });
});
