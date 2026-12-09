import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import {
  aplicarEstadoPreapprovalMp,
  crearProveedorCobro,
  leerSuscripcionActiva,
  MORA_COBRO_DIAS,
  olvidarMoraCobroEnMemoria,
  olvidarPlanesEnMemoria,
  planIncluye,
  registrarCobroMpPorPreapproval,
  vincularPreaprobacionTenant,
} from "../src/lib/repos/planes.js";
import { olvidarEventosMpEnMemoria } from "../src/lib/repos/mp-webhooks.js";
import { POST as postMpWebhook } from "../src/pages/api/billing/webhooks/mercadopago.js";

const MS_DIA = 86_400_000;
const SECRETO = "mp-ticket03-secret";
const TOKEN = "mp-ticket03-token";

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

function firmar(dataId: string, ts: string) {
  const manifest = `id:${dataId.toLowerCase()};request-id:req-t03;ts:${ts};`;
  const v1 = createHmac("sha256", SECRETO).update(manifest, "utf8").digest("hex");
  return {
    "x-signature": `ts=${ts},v1=${v1}`,
    "x-request-id": "req-t03",
    "content-type": "application/json",
  };
}

describe("Ticket 03: Persistencia durable de Estado de cobro y mora a 14 días", () => {
  beforeEach(() => {
    singleSinDb();
    resetStore();
    olvidarPlanesEnMemoria();
    olvidarEventosMpEnMemoria();
    process.env.MP_WEBHOOK_SECRET = SECRETO;
    process.env.MP_ACCESS_TOKEN = TOKEN;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.MP_WEBHOOK_SECRET;
    delete process.env.MP_ACCESS_TOKEN;
  });

  it("persiste estadoCobro, origen, proximoCobro y fechaPrimerRechazo en subscriptions y su espejo", async () => {
    const proximo = new Date("2026-11-15T00:00:00.000Z");
    const sub = await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-03-a",
      planId: "plus",
      origen: "mercadopago",
      estadoCobro: "activa",
      proximoCobro: proximo,
      proveedorRef: "pre-03-a",
    });

    expect(sub.estadoCobro).toBe("activa");
    expect(sub.origen).toBe("mercadopago");
    expect(sub.proximoCobro).toEqual(proximo);
    expect(sub.fechaPrimerRechazo).toBeNull();

    const espejo = crearAlmacenSuscripciones().obtener(sub.id);
    expect(espejo).toMatchObject({
      tenantId: "t-03-a",
      estadoCobro: "activa",
      proveedor: "mercadopago",
      proveedorRef: "pre-03-a",
      proximoCobro: proximo,
      fechaPrimerRechazo: null,
    });

    const leida = await leerSuscripcionActiva("t-03-a");
    expect(leida).toMatchObject({
      id: sub.id,
      estadoCobro: "activa",
      origen: "mercadopago",
      proximoCobro: proximo,
      fechaPrimerRechazo: null,
    });
  });

  it("rechazo persiste en subscriptions y sobrevive olvidarMoraCobroEnMemoria; a 14 días pasa a mora", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-10-01T12:00:00.000Z");
    vi.setSystemTime(t0);

    const tenantId = "t-03-mora";
    const preId = "pre-03-mora";
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "plus",
      origen: "mercadopago",
      proveedorRef: preId,
    });
    vincularPreaprobacionTenant(preId, tenantId);

    await registrarCobroMpPorPreapproval({
      preapprovalId: preId,
      estado: "gracia",
      occurredAt: t0.toISOString(),
    });

    // Un segundo rechazo posterior no debe pisar fechaPrimerRechazo.
    await registrarCobroMpPorPreapproval({
      preapprovalId: preId,
      estado: "gracia",
      occurredAt: new Date(t0.getTime() + 3 * MS_DIA).toISOString(),
    });

    // Simula reinicio parcial de mapas volátiles de proceso: el espejo de subscriptions conserva la fecha.
    olvidarMoraCobroEnMemoria();

    const enGracia = await leerSuscripcionActiva(tenantId);
    expect(enGracia?.estadoCobro).toBe("gracia");
    expect(enGracia?.fechaPrimerRechazo).toEqual(t0);
    expect(await planIncluye(tenantId, "bot_consulta")).toMatchObject({ incluida: true });

    // Pasados 14 días, pasa a mora y apaga módulos pagos pero mantiene núcleo.
    vi.setSystemTime(new Date(t0.getTime() + MORA_COBRO_DIAS * MS_DIA));
    const enMora = await leerSuscripcionActiva(tenantId);
    expect(enMora?.estadoCobro).toBe("mora");
    expect(await planIncluye(tenantId, "nucleo")).toMatchObject({ incluida: true, planId: "plus" });
    expect(await planIncluye(tenantId, "bot_consulta")).toMatchObject({ incluida: false, planId: "plus" });
    expect(await planIncluye(tenantId, "asistente_ia")).toMatchObject({ incluida: false, planId: "plus" });

    // Un cobro aprobado posterior limpia fechaPrimerRechazo y vuelve a activa.
    vincularPreaprobacionTenant(preId, tenantId);
    await registrarCobroMpPorPreapproval({
      preapprovalId: preId,
      estado: "activo",
      occurredAt: new Date(t0.getTime() + 15 * MS_DIA).toISOString(),
    });
    const reactivada = await leerSuscripcionActiva(tenantId);
    expect(reactivada?.estadoCobro).toBe("activa");
    expect(reactivada?.fechaPrimerRechazo).toBeNull();
    expect(reactivada?.proximoCobro).toEqual(new Date("2026-11-01T00:00:00-03:00"));
    expect(await planIncluye(tenantId, "bot_consulta")).toMatchObject({ incluida: true, planId: "plus" });
  });

  it("webhook MP rejected -> mora a 14 días -> webhook MP approved limpia rechazo y vuelve a activa", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-11-01T10:00:00.000Z");
    vi.setSystemTime(t0);

    const tenantId = "t-03-wh";
    const preId = "pre-03-wh";
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "plus",
      origen: "mercadopago",
      proveedorRef: preId,
    });
    vincularPreaprobacionTenant(preId, tenantId);

    let pagoEstado = "rejected";
    vi.stubGlobal("fetch", async (url: unknown) => {
      const u = String(url);
      if (u.includes("/authorized_payments/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: u.split("/").pop(),
            status: pagoEstado,
            preapproval_id: preId,
            payment: { status: pagoEstado },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    const ts1 = String(Math.floor(t0.getTime() / 1000));
    const r1 = (await postMpWebhook(
      ctx(`http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-rej-1`, {
        method: "POST",
        headers: firmar("pay-rej-1", ts1),
        body: { id: "evt-rej-1", type: "subscription_authorized_payment", data: { id: "pay-rej-1" } },
      }),
    )) as Response;
    expect(r1.status).toBe(200);
    expect((await leerSuscripcionActiva(tenantId))?.estadoCobro).toBe("gracia");

    vi.setSystemTime(new Date(t0.getTime() + 14 * MS_DIA));
    expect((await leerSuscripcionActiva(tenantId))?.estadoCobro).toBe("mora");
    expect(await planIncluye(tenantId, "asistente_ia")).toMatchObject({ incluida: false });

    pagoEstado = "approved";
    const ts2 = String(Math.floor((t0.getTime() + 15 * MS_DIA) / 1000));
    vi.setSystemTime(new Date(t0.getTime() + 15 * MS_DIA));
    const r2 = (await postMpWebhook(
      ctx(`http://x/api/billing/webhooks/mercadopago?type=subscription_authorized_payment&data.id=pay-ok-2`, {
        method: "POST",
        headers: firmar("pay-ok-2", ts2),
        body: { id: "evt-ok-2", type: "subscription_authorized_payment", data: { id: "pay-ok-2" } },
      }),
    )) as Response;
    expect(r2.status).toBe(200);
    const sub = await leerSuscripcionActiva(tenantId);
    expect(sub?.estadoCobro).toBe("activa");
    expect(sub?.fechaPrimerRechazo).toBeNull();
    expect(sub?.proximoCobro).toEqual(new Date("2026-12-01T00:00:00-03:00"));
    expect(await planIncluye(tenantId, "asistente_ia")).toMatchObject({ incluida: true });
  });

  it("aplicarEstadoPreapprovalMp authorized puebla proximoCobro en suscripcion nueva y existente", async () => {
    vi.useFakeTimers();
    const t0 = new Date("2026-10-10T15:00:00.000Z");
    vi.setSystemTime(t0);

    const resNueva = await aplicarEstadoPreapprovalMp({
      preapprovalId: "pre-auth-nueva",
      tenantId: "t-auth-nueva",
      planId: "plus",
      estado: "authorized",
    });
    expect(resNueva.suscripcion?.estadoCobro).toBe("activa");
    expect(resNueva.suscripcion?.proximoCobro).toEqual(new Date("2026-11-10T00:00:00-03:00"));

    await crearProveedorCobro().crearSuscripcion({
      tenantId: "t-auth-existente",
      planId: "basico",
      origen: "manual",
    });
    const t1 = new Date("2026-10-20T15:00:00.000Z");
    vi.setSystemTime(t1);
    const resExistente = await aplicarEstadoPreapprovalMp({
      preapprovalId: "pre-auth-existente",
      tenantId: "t-auth-existente",
      planId: "basico",
      estado: "authorized",
    });
    expect(resExistente.suscripcion?.estadoCobro).toBe("activa");
    expect(resExistente.suscripcion?.proximoCobro).toEqual(new Date("2026-11-10T00:00:00-03:00"));
  });
});
