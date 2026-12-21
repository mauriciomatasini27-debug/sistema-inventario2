import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { TOPE_CENTAVOS } from "../src/lib/pesos.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import {
  es_categoria_compatible_con_tipo,
  es_categoria_vencimiento,
  es_origen_compatible_con_tipo,
  puede_registrar,
  registrar_movimiento,
} from "../src/modules/cash/caja.js";
import { PATCH as patchDueItems, POST as postDueItems } from "../src/pages/api/cash/due-items.js";
import { POST as postMovements } from "../src/pages/api/cash/movements.js";
import { POST as postQr } from "../src/pages/api/cash/qr.js";

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

function tenantConMiembro(tenantId: string, sub: string, rol: "dueno" | "empleado") {
  control.tenants.set(tenantId, {
    id: tenantId,
    nombreComercio: "Kiosco P10-124",
    slug: "kiosco-p10-124",
    estado: "activo",
    plan: "base",
    moneda: "ARS",
    ownerGoogleSub: "dueno-1",
    esDemo: false,
  });
  const mid = `m-${tenantId}-${sub}`;
  control.memberships.set(mid, {
    id: mid,
    tenantId,
    googleSub: sub,
    rol,
    permisos: [],
    estado: "activo",
  });
}

function sesionDe(sub: string, tenantId: string): string {
  const ahora = new Date();
  const c = crearSesion({ googleSub: sub, tenantId, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: ahora.toISOString(),
  });
  return c.idPlano;
}

function bodyMov(over: Record<string, unknown> = {}) {
  return {
    tipo: "egreso",
    metodo: "Efectivo",
    categoria_id: "gasto_operativo",
    origen: "retiro",
    monto_centavos: 1_500,
    device_code: "caja-01",
    seq_local: 1,
    client_occurred_at: new Date().toISOString(),
    ...over,
  };
}

function reqMov(body: Record<string, unknown>, plano?: string) {
  return ctx("http://x/api/cash/movements", {
    method: "POST",
    body,
    headers: {
      "Idempotency-Key": `p10-124-${crypto.randomUUID()}`,
      ...(plano === undefined ? {} : { cookie: `__Host-sesion=${plano}` }),
    },
  });
}

beforeEach(() => {
  modoSingleSinDb();
  resetStore();
});

describe("P10-124: validación cruzada, roles en caja/vencimientos y TOPE_CENTAVOS", () => {
  it("compatibilidad (tipo, categoria_id), (tipo, origen) y categorías de vencimiento", () => {
    for (const cat of ["alquiler", "sueldos", "gasto_operativo", "retiro_dueno", "retiro_caja", "vencimiento"]) {
      expect(es_categoria_compatible_con_tipo("ingreso", cat)).toBe(false);
      expect(es_categoria_compatible_con_tipo("egreso", cat)).toBe(true);
      expect(es_categoria_vencimiento(cat)).toBe(true);
    }
    for (const noVenc of ["cobro_fiado", "venta", "venta_mostrador", "reversion", "devolucion_venta"]) {
      expect(es_categoria_vencimiento(noVenc)).toBe(false);
    }
    expect(es_categoria_compatible_con_tipo("egreso", "cobro_fiado")).toBe(false);
    expect(es_categoria_compatible_con_tipo("ingreso", "cobro_fiado")).toBe(true);
    expect(es_origen_compatible_con_tipo("ingreso", "sueldo")).toBe(false);
    expect(es_origen_compatible_con_tipo("ingreso", "retiro")).toBe(false);
    expect(es_origen_compatible_con_tipo("egreso", "cobro_fiado")).toBe(false);
    expect(es_origen_compatible_con_tipo("ingreso", "devolucion")).toBe(true);
    expect(es_origen_compatible_con_tipo("egreso", "devolucion")).toBe(true);
  });

  it("POST /api/cash/movements devuelve 422 ante contradicciones de tipo/categoria/origen o reversion manual", async () => {
    const casos: Record<string, unknown>[] = [
      { tipo: "ingreso", origen: "cobro_fiado", categoria_id: "alquiler" },
      { tipo: "egreso", origen: "retiro", categoria_id: "cobro_fiado" },
      { tipo: "ingreso", origen: "sueldo", categoria_id: "cobro_fiado" },
      { tipo: "ingreso", origen: "retiro", categoria_id: "cobro_fiado" },
      { tipo: "egreso", origen: "cobro_fiado", categoria_id: "gasto_operativo" },
      { tipo: "egreso", origen: "retiro", categoria_id: "reversion" },
    ];
    for (const caso of casos) {
      const r = (await postMovements(reqMov(bodyMov(caso)))) as Response;
      expect(r.status).toBe(422);
    }
    expect(store.movements).toHaveLength(0);
  });

  it("empleado no puede registrar sueldos ni retiro_dueno aunque cambie origen o tipo_retiro", async () => {
    expect(puede_registrar({ origen: "retiro", categoria_id: "sueldos", rol: "empleado" })).toBe(false);
    expect(puede_registrar({ origen: "devolucion", categoria_id: "retiro_dueno", rol: "empleado" })).toBe(false);
    expect(() =>
      registrar_movimiento({
        tipo: "egreso",
        metodo: "Efectivo",
        monto_centavos: 1_000n,
        origen: "retiro",
        categoria_id: "sueldos",
        rol: "empleado",
      }),
    ).toThrow("sueldos solo dueno");
    expect(() =>
      registrar_movimiento({
        tipo: "egreso",
        metodo: "Efectivo",
        monto_centavos: 1_000n,
        origen: "retiro",
        tipo_retiro: "retiro_caja",
        categoria_id: "retiro_dueno",
        rol: "empleado",
      }),
    ).toThrow("empleado no puede retiro_dueno");

    tenantConMiembro("t-p10-124", "emp-1", "empleado");
    const plano = sesionDe("emp-1", "t-p10-124");

    const rSueldos = (await postMovements(
      reqMov(bodyMov({ origen: "retiro", categoria_id: "sueldos" }), plano),
    )) as Response;
    expect(rSueldos.status).toBe(403);

    const rRetiroDueno = (await postMovements(
      reqMov(bodyMov({ origen: "devolucion", categoria_id: "retiro_dueno" }), plano),
    )) as Response;
    expect(rRetiroDueno.status).toBe(403);

    expect(store.movements).toHaveLength(0);
  });

  it("due-items rechaza categorías no-egreso con 422 y bloquea sueldos/retiro_dueno a empleado en POST y PATCH", async () => {
    const vence = new Date(Date.now() + 86_400_000).toISOString();
    for (const invalida of ["cobro_fiado", "venta", "venta_mostrador", "reversion"]) {
      const r = (await postDueItems(
        ctx("http://x/api/cash/due-items", {
          method: "POST",
          body: { concepto: "No egreso", vence_el: vence, monto_centavos: 1_000, categoria_id: invalida },
        }),
      )) as Response;
      expect(r.status).toBe(422);
    }

    tenantConMiembro("t-p10-124", "dueno-1", "dueno");
    tenantConMiembro("t-p10-124", "emp-1", "empleado");
    const sesionDueno = sesionDe("dueno-1", "t-p10-124");
    const sesionEmp = sesionDe("emp-1", "t-p10-124");

    const rPostEmp = (await postDueItems(
      ctx("http://x/api/cash/due-items", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sesionEmp}` },
        body: { concepto: "Sueldo", vence_el: vence, monto_centavos: 50_000, categoria_id: "sueldos" },
      }),
    )) as Response;
    expect(rPostEmp.status).toBe(403);

    const rPostDueno = (await postDueItems(
      ctx("http://x/api/cash/due-items", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sesionDueno}` },
        body: { concepto: "Sueldo", vence_el: vence, monto_centavos: 50_000, categoria_id: "sueldos" },
      }),
    )) as Response;
    expect(rPostDueno.status).toBe(201);
    const creado = (await rPostDueno.json()) as { id: string };

    const rPatchEmp = (await patchDueItems(
      ctx(`http://x/api/cash/due-items?id=${creado.id}`, {
        method: "PATCH",
        headers: { cookie: `__Host-sesion=${sesionEmp}`, "Idempotency-Key": `p10-124-pay-${crypto.randomUUID()}` },
      }),
    )) as Response;
    expect(rPatchEmp.status).toBe(403);
  });

  it("movements, qr y due-items rechazan monto_centavos por encima de TOPE_CENTAVOS con 422", async () => {
    const excedido = TOPE_CENTAVOS + 1;

    const rMov = (await postMovements(reqMov(bodyMov({ monto_centavos: excedido })))) as Response;
    expect(rMov.status).toBe(422);

    const rQr = (await postQr(
      ctx("http://x/api/cash/qr", {
        method: "POST",
        body: { numero_operacion: "op-tope-1", monto_centavos: excedido, origen: "manual" },
      }),
    )) as Response;
    expect(rQr.status).toBe(422);

    const rDue = (await postDueItems(
      ctx("http://x/api/cash/due-items", {
        method: "POST",
        body: {
          concepto: "Factura gigante",
          vence_el: new Date(Date.now() + 86_400_000).toISOString(),
          monto_centavos: excedido,
          categoria_id: "gasto_operativo",
        },
      }),
    )) as Response;
    expect(rDue.status).toBe(422);
  });
});
