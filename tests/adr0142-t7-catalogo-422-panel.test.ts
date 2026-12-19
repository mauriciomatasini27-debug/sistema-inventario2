import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registrarEgresoEnTx, registrarEgresoRetiro } from "../src/lib/repos/caja.js";
import { resetStore, store } from "../src/lib/store.js";
import { es_categoria_caja, type CategoriaCaja } from "../src/modules/cash/caja.js";
import { POST as postMovement } from "../src/pages/api/cash/movements.js";
import { ctx } from "./helpers/ctx.js";

const RAIZ = resolve(import.meta.dirname, "..");

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

function bodyMovimiento(categoriaId: string, over: Record<string, unknown> = {}) {
  return {
    tipo: "egreso",
    metodo: "Efectivo",
    categoria_id: categoriaId,
    origen: "retiro",
    monto_centavos: 4_500,
    device_code: "caja-01",
    seq_local: 1,
    client_occurred_at: new Date().toISOString(),
    ...over,
  };
}

describe("ADR-0142 T7: catalogo cerrado 422 en /api/cash/movements, sin fallback implicito y selector en /panel/caja", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  afterEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("POST /api/cash/movements responde 422 ante cualquier categoria fuera del catalogo cerrado", async () => {
    for (const invalida of ["manual", "general", "desconocida", "caja_chica", "retiro_otro"]) {
      const r = (await postMovement(
        ctx("http://x/api/cash/movements", {
          method: "POST",
          headers: { "Idempotency-Key": `t7-bad-${invalida}-${randomUUID()}` },
          body: bodyMovimiento(invalida),
        }),
      )) as Response;
      expect(r.status, `categoria ${invalida} deberia devolver 422`).toBe(422);
    }
    expect(store.movements).toHaveLength(0);
  });

  it("POST /api/cash/movements acepta categorias validas del catalogo cerrado con 201", async () => {
    for (const [idx, valida] of (["gasto_operativo", "luz", "pago_proveedor", "retiro_caja"] as const).entries()) {
      const r = (await postMovement(
        ctx("http://x/api/cash/movements", {
          method: "POST",
          headers: { "Idempotency-Key": `t7-ok-${valida}-${randomUUID()}` },
          body: bodyMovimiento(valida, { seq_local: idx + 1 }),
        }),
      )) as Response;
      expect(r.status, `categoria ${valida} deberia devolver 201`).toBe(201);
    }
    expect(store.movements).toHaveLength(4);
  });

  it("registrarEgresoEnTx y registrarEgresoRetiro rechazan categorias fuera del catalogo sin fallback a pago_proveedor", async () => {
    await expect(
      registrarEgresoEnTx(null, {
        key: `t7-tx-${randomUUID()}`,
        montoCentavos: 1_000n,
        metodo: "Efectivo",
        origen: "retiro",
        categoriaId: "manual" as unknown as CategoriaCaja,
      }),
    ).rejects.toThrow(/categoria_id fuera del catalogo/);

    await expect(
      registrarEgresoRetiro({
        key: `t7-ret-${randomUUID()}`,
        montoCentavos: 1_000n,
        metodo: "Efectivo",
        origen: "retiro",
        categoriaId: "" as unknown as CategoriaCaja,
      }),
    ).rejects.toThrow(/categoria_id fuera del catalogo/);

    expect(store.movements).toHaveLength(0);
  });

  it("/panel/caja no envia 'manual' y expone selector de categorias validas del catalogo cerrado", () => {
    const astro = readFileSync(resolve(RAIZ, "src/pages/panel/caja.astro"), "utf8");
    expect(astro).not.toMatch(/categoria_id\s*:\s*["']manual["']/);
    expect(astro).toContain('id="mov-categoria"');
    expect(astro).toContain('data-campo="categoria_id"');
    expect(astro).toMatch(/categoria_id\s*:\s*\$\("mov-categoria"\)\.value/);

    const selectMatch = astro.match(/<select[^>]*id="mov-categoria"[^>]*>([\s\S]*?)<\/select>/);
    expect(selectMatch).not.toBeNull();
    const values = [...(selectMatch?.[1] ?? "").matchAll(/<option\s+value="([^"]+)"/g)].map((m) => m[1]).filter((v): v is string => typeof v === "string");
    expect(values.length).toBeGreaterThanOrEqual(10);
    for (const v of values) {
      expect(es_categoria_caja(v), `opcion ${v} en /panel/caja debe pertenecer al catalogo cerrado`).toBe(true);
    }
  });
});
