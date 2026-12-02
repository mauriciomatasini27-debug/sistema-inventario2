import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { emailSuppressions } from "../src/db/schema-email.js";
import { getTenantDb } from "../src/lib/db.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { hash_email } from "../src/modules/email/entregabilidad.js";
import {
  formatearResultado,
  hashEmail,
  levantarSupresion,
  parsearArgs,
  resolverUrl,
} from "../scripts/email-unsuppress-lib.mjs";

// NE13-UNSUPPRESS: `npm run email:unsuppress -- <email>` levanta la supresión sin loguear el email.

describe("NE13-UNSUPPRESS puro", () => {
  it("normaliza el email igual que hash_email", () => {
    expect(hashEmail("  Duenio@Ejemplo.COM ")).toBe(hash_email("duenio@ejemplo.com"));
  });

  it("exige un email válido y acepta --tenant", () => {
    expect(parsearArgs([]).ok).toBe(false);
    expect(parsearArgs(["no-es-email"]).ok).toBe(false);
    expect(parsearArgs(["--", "a@b.com"])).toEqual({ ok: true, email: "a@b.com", tenantId: null });
    expect(parsearArgs(["--tenant", "t-1", "a@b.com"])).toEqual({ ok: true, email: "a@b.com", tenantId: "t-1" });
  });

  it("informa si la levantó o no existía sin repetir el email", () => {
    expect(formatearResultado({ removidas: 1 })).toEqual({ ok: true, accion: "levantada" });
    expect(formatearResultado({ removidas: 0 })).toEqual({ ok: true, accion: "no_existia" });
    expect(JSON.stringify(formatearResultado({ removidas: 1 }))).not.toContain("@");
  });

  it("resuelve la URL por tenant o por la base única", () => {
    expect(resolverUrl({ TENANT_DATABASE_URL: "postgres://a" }, null)).toBe("postgres://a");
    expect(resolverUrl({ TENANT_DATABASE_URL_t1: "postgres://b" }, "t1")).toBe("postgres://b");
    expect(() => resolverUrl({}, "t1")).toThrow(/TENANT_DATABASE_URL_t1/);
  });
});

const hayPG = Boolean(process.env.PG_TEST_URL_A);

describe.skipIf(!hayPG)("NE13-UNSUPPRESS contra Postgres", () => {
  const tenant = randomUUID();
  const hashes: string[] = [];

  beforeEach(() => {
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = process.env.PG_TEST_URL_A;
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
  });

  it("borra la fila y es idempotente", async () => {
    const email = `cli-${randomUUID()}@ejemplo.com`;
    const h = hash_email(email);
    hashes.push(h);
    await conTenant(tenant, () => getTenantDb().insert(emailSuppressions).values({ emailHash: h, motivo: "duro" }));
    const url = process.env.PG_TEST_URL_A!;
    expect(await levantarSupresion({ url, email })).toEqual({ removidas: 1 });
    expect(await levantarSupresion({ url, email })).toEqual({ removidas: 0 });
  });
});
