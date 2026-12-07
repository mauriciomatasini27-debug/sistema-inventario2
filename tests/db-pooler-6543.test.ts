import { describe, expect, it } from "vitest";
import { clasificarPoolerDb, opcionesClientePostgres } from "../src/lib/db.js";
import { leerVarEntorno } from "../src/lib/env.js";
import { GET as getHealth } from "../src/pages/api/health.js";
import { ctx } from "./helpers/ctx.js";

describe("opcionesClientePostgres (ADR-0049 · pooler Supabase :6543)", () => {
  it("desactiva pipelining (max_pipeline=1) y prepared statements en Transaction Pooler :6543", () => {
    const opts = opcionesClientePostgres(
      "postgresql://postgres.proj:secret@aws-1-ca-central-1.pooler.supabase.com:6543/postgres?sslmode=require",
    );
    expect(opts.prepare).toBe(false);
    expect(opts.max).toBe(1);
    expect(opts.max_pipeline).toBe(1);
    expect(opts.ssl).toBe("require");
    expect(opts.idle_timeout).toBe(20);
    expect(opts.connect_timeout).toBe(10);
  });

  it("mantiene session pooler :5432 remoto con prepare=true, max=5 y sin limitar max_pipeline", () => {
    const opts = opcionesClientePostgres(
      "postgresql://postgres.proj:secret@aws-1-ca-central-1.pooler.supabase.com:5432/postgres?sslmode=require",
    );
    expect(opts.prepare).toBe(true);
    expect(opts.max).toBe(5);
    expect(opts.max_pipeline).toBeUndefined();
    expect(opts.ssl).toBe("require");
  });

  it("mantiene Postgres local con max=10, sin TLS y timeouts locales", () => {
    const opts = opcionesClientePostgres("postgresql://postgres:postgres@127.0.0.1:5432/inventario");
    expect(opts.prepare).toBe(true);
    expect(opts.max).toBe(10);
    expect(opts.max_pipeline).toBeUndefined();
    expect(opts.ssl).toBe(false);
    expect(opts.idle_timeout).toBe(0);
    expect(opts.connect_timeout).toBe(3);
  });
});

describe("clasificarPoolerDb y /api/health (P10-104)", () => {
  it("clasifica 6543, 5432, local y ausencia sin filtrar secretos", () => {
    expect(clasificarPoolerDb("postgresql://u:p@aws.pooler.supabase.com:6543/postgres")).toBe("6543");
    expect(clasificarPoolerDb("postgresql://u:p@aws.pooler.supabase.com:5432/postgres")).toBe("5432");
    expect(clasificarPoolerDb("postgresql://postgres:postgres@127.0.0.1:5432/inv")).toBe("local");
    expect(clasificarPoolerDb("postgresql://postgres:postgres@localhost:5432/inv")).toBe("local");
    expect(clasificarPoolerDb("")).toBeNull();
    expect(clasificarPoolerDb(undefined)).toBeNull();
  });

  it("GET /api/health expone dbPooler derivado de TENANT_DATABASE_URL", async () => {
    const prevTenant = process.env.TENANT_DATABASE_URL;
    const prevControl = process.env.CONTROL_DATABASE_URL;
    process.env.CONTROL_DATABASE_URL = "postgresql://u:s@host.pooler.supabase.com:6543/postgres";
    process.env.TENANT_DATABASE_URL = "postgresql://u:s@host.pooler.supabase.com:6543/postgres";
    try {
      const res = await getHealth(ctx("http://x/api/health"));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { dbPooler: string | null; tieneDb: boolean };
      expect(body.tieneDb).toBe(true);
      expect(body.dbPooler).toBe("6543");
      expect(JSON.stringify(body)).not.toContain("postgresql://");
    } finally {
      if (prevTenant === undefined) delete process.env.TENANT_DATABASE_URL;
      else process.env.TENANT_DATABASE_URL = prevTenant;
      if (prevControl === undefined) delete process.env.CONTROL_DATABASE_URL;
      else process.env.CONTROL_DATABASE_URL = prevControl;
    }
  });

  it("leerVarEntorno lee de env explícito y devuelve cadena vacía si falta", () => {
    expect(leerVarEntorno("CLAVE_PRUEBA_P104", { CLAVE_PRUEBA_P104: "ok" })).toBe("ok");
    expect(leerVarEntorno("CLAVE_INEXISTENTE_P104", {})).toBe("");
  });
});
