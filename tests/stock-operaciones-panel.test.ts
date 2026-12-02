import { beforeEach, describe, expect, it } from "vitest";
import {
  accionesDisponibles,
  armarConteo,
  armarIngreso,
  clavesIdempotencia,
  mensajeResultadoConteo,
} from "../src/modules/stock/operaciones-panel.js";
import { avisoCostoCero } from "../src/modules/stock/alta-producto-panel.js";
import { POST as postCounts } from "../src/pages/api/counts.js";
import { resetStore } from "../src/lib/store.js";
import { ctx } from "./helpers/ctx.js";

describe("STOCK-R7: campo de código único y operaciones", () => {
  it("el alta de producto y el ingreso usan claves de idempotencia distintas", () => {
    const claves = clavesIdempotencia("entropia-1");
    expect(claves.alta).not.toBe(claves.ingreso);
    expect(claves.conteo).not.toBe(claves.alta);
    expect(clavesIdempotencia("entropia-1")).toEqual(claves);
  });

  it("el ingreso separa el costo del precio y el vencimiento es opcional", () => {
    const sinVence = armarIngreso({ sku: "A", cantidad: 2, costoCentavos: 350 });
    expect(sinVence.body).toEqual({
      sku: "A",
      cantidad: 2,
      costo_centavos: 350,
      controla_vencimiento: false,
      vence_el: null,
    });
    const conVence = armarIngreso({ sku: "A", cantidad: 1, costoCentavos: 0, venceEl: "2026-12-01T00:00" });
    expect(conVence.body.controla_vencimiento).toBe(true);
    expect(conVence.body.vence_el).toBe(new Date("2026-12-01T00:00").toISOString());
  });

  it("el conteo confirma con el rol efectivo real", () => {
    const dueno = armarConteo({ sku: "A", fisico: 4, contadoPor: "panel", motivo: "Ajuste", rol: "dueno" });
    expect(dueno.confirmar.body).toEqual({ rol: "dueno", confirmado_por: "panel", motivo: "Ajuste" });
    expect(dueno.crear.body).toEqual({ contado_por: "panel", lineas: [{ sku: "A", fisico: 4 }] });

    const empleado = armarConteo({ sku: "A", fisico: 4, contadoPor: "empleado", rol: "empleado" });
    expect(empleado.confirmar.body).toEqual({ rol: "empleado", confirmado_por: "empleado" });
  });

  it("el alta solo aparece si hay permiso para crear productos", () => {
    expect(accionesDisponibles(true)).toEqual(["agregar", "ingreso", "conteo", "lotes"]);
    expect(accionesDisponibles(false)).toEqual(["ingreso", "conteo", "lotes"]);
  });

  describe("claves únicas por envío sin entropía explícita", () => {
    beforeEach(() => {
      resetStore();
      delete process.env.TENANT_MODE;
      delete process.env.TENANT_DATABASE_URL;
    });

    it("armarIngreso y armarConteo generan claves únicas por operación si no se pasa entropía", () => {
      const i1 = armarIngreso({ sku: "A", cantidad: 1, costoCentavos: 0 });
      const i2 = armarIngreso({ sku: "A", cantidad: 1, costoCentavos: 0 });
      expect(i1.idempotencyKey).not.toBe("panel-ingreso:");
      expect(i1.idempotencyKey).not.toBe(i2.idempotencyKey);

      const c1 = armarConteo({ sku: "A", fisico: 2, contadoPor: "panel", rol: "dueno", motivo: "ajuste" });
      const c2 = armarConteo({ sku: "A", fisico: 3, contadoPor: "panel", rol: "dueno", motivo: "ajuste" });
      expect(c1.idempotencyKey).not.toBe("panel-conteo:");
      expect(c1.idempotencyKey).not.toBe(c2.idempotencyKey);
    });

    it("dos POST /api/counts seguidos con claves de armarConteo devuelven 201 sin 409 duplicado", async () => {
      const c1 = armarConteo({ sku: "A", fisico: 2, contadoPor: "panel", rol: "dueno", motivo: "ajuste" });
      const c2 = armarConteo({ sku: "A", fisico: 3, contadoPor: "panel", rol: "dueno", motivo: "ajuste" });

      const r1 = (await postCounts(
        ctx("http://x/api/counts", { body: c1.crear.body, headers: { "Idempotency-Key": c1.idempotencyKey } }),
      )) as Response;
      const r2 = (await postCounts(
        ctx("http://x/api/counts", { body: c2.crear.body, headers: { "Idempotency-Key": c2.idempotencyKey } }),
      )) as Response;

      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
    });

    it("diferencia el mensaje de conteo listo_revisar vs confirmado y avisa si el costo queda en 0", () => {
      expect(mensajeResultadoConteo("cnt-1", "listo_revisar")).toBe(
        "Conteo enviado para revisar: cnt-1 · listo_revisar.",
      );
      expect(mensajeResultadoConteo("cnt-2", "confirmado")).toBe("Conteo confirmado: cnt-2 · confirmado.");
      expect(avisoCostoCero(0)).toContain("$0");
      expect(avisoCostoCero(null)).toContain("$0");
      expect(avisoCostoCero(150)).toBe("");
    });
  });
});
