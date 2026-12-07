import { describe, expect, it } from "vitest";
import { opcionesClientePostgres } from "../src/lib/db.js";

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
