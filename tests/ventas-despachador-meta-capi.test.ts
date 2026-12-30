import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { encolarConversionSiNueva, listarConversionesOutbox } from "../src/lib/repos/conversiones-outbox.js";
import type { PayloadConversion } from "../src/modules/ventas/outbox-conversiones.js";
import { POST as postDespacharConversiones } from "../src/pages/api/jobs/despachar-conversiones.js";

const JOBS_SECRET = "job-secret-meta-capi-11";
const META_PIXEL_ID = "123456789012345";
const META_TOKEN = "EAAB-secret-meta-capi-token-999";

function payloadBase(overrides: Partial<PayloadConversion> = {}): PayloadConversion {
  return {
    eventId: "StartTrial:pre-100",
    eventTimeIso: "2026-12-16T14:00:00.000Z",
    preapprovalId: "pre-100",
    tenantId: "ten-1",
    prospectoId: "pros-1",
    planId: "plus",
    montoArs: null,
    moneda: "ARS",
    ctwaClid: "ctwa-clid-abc",
    gclid: null,
    fbclid: null,
    emailSha256: "a".repeat(64),
    telefonoSha256: "b".repeat(64),
    ...overrides,
  };
}

function ejecutarJob(secret = JOBS_SECRET) {
  return postDespacharConversiones(
    ctx("http://x/api/jobs/despachar-conversiones", {
      method: "POST",
      headers: { "X-Job-Secret": secret },
    }),
  );
}

describe("11: Despachador Meta CAPI con reintentos desde outbox", () => {
  beforeEach(() => {
    resetStore();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T14:05:00.000Z"));
    vi.stubEnv("JOBS_SECRET", JOBS_SECRET);
    vi.stubEnv("META_PIXEL_ID", META_PIXEL_ID);
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", META_TOKEN);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rechaza con 403 si falta X-Job-Secret o es inválido", async () => {
    const res = await ejecutarJob("incorrecto");
    expect(res.status).toBe(403);
  });

  it("devuelve procesados: 0 sin llamar a Meta cuando el outbox está vacío", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await ejecutarJob();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, procesados: 0, enviados: 0, reintentos: 0, errores: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("falla de forma controlada si faltan credenciales de Meta CAPI sin corromper eventos ni filtrar tokens", async () => {
    vi.stubEnv("META_PIXEL_ID", "");
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "");
    await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: payloadBase(),
      ahoraIso: "2026-12-16T14:00:00.000Z",
    });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await ejecutarJob();

    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(false);
    expect(body.error).toBe("sin_credenciales");
    expect(JSON.stringify(body)).not.toContain(META_TOKEN);
    expect(fetchSpy).not.toHaveBeenCalled();

    const eventos = await listarConversionesOutbox({ destino: "meta_capi" });
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.estado).toBe("pendiente");
    expect(eventos[0]?.intentos).toBe(0);
  });

  it("envía StartTrial y Subscribe_Purchase a Meta CAPI con event_id, ctwa_clid, ARS y PII hasheada SHA-256", async () => {
    await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: payloadBase({
        eventId: "StartTrial:pre-101",
        preapprovalId: "pre-101",
        ctwaClid: "ctwa-clid-101",
        montoArs: null,
      }),
      ahoraIso: "2026-12-16T14:00:00.000Z",
    });
    await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "Subscribe_Purchase",
      payload: payloadBase({
        eventId: "Subscribe_Purchase:pre-101",
        preapprovalId: "pre-101",
        ctwaClid: null,
        montoArs: 29900,
      }),
      ahoraIso: "2026-12-16T14:01:00.000Z",
    });
    // Evento de otro destino no debe ser procesado por este despachador
    await encolarConversionSiNueva({
      destino: "google_data_manager",
      tipoEvento: "StartTrial",
      payload: payloadBase({ eventId: "StartTrial:pre-101", preapprovalId: "pre-101" }),
      ahoraIso: "2026-12-16T14:00:00.000Z",
    });

    const llamadas: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      async (url: string, init: { headers?: Record<string, string>; body?: string } = {}) => {
        llamadas.push({
          url,
          headers: init.headers ?? {},
          body: JSON.parse(init.body ?? "{}") as Record<string, unknown>,
        });
        return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
      },
    );

    const res = await ejecutarJob();

    expect(res.status).toBe(200);
    const resumen = (await res.json()) as Record<string, unknown>;
    expect(resumen).toEqual({
      ok: true,
      procesados: 2,
      enviados: 2,
      reintentos: 0,
      errores: 0,
    });

    expect(llamadas).toHaveLength(2);
    expect(llamadas[0]?.url).toBe(`https://graph.facebook.com/v21.0/${META_PIXEL_ID}/events`);
    expect(llamadas[0]?.headers.Authorization).toBe(`Bearer ${META_TOKEN}`);

    const dataTrial = (llamadas[0]?.body.data as Array<Record<string, unknown>>)[0]!;
    expect(dataTrial.event_name).toBe("StartTrial");
    expect(dataTrial.event_id).toBe("StartTrial:pre-101");
    expect(dataTrial.event_time).toBe(Math.floor(Date.parse("2026-12-16T14:00:00.000Z") / 1000));
    expect(dataTrial.action_source).toBe("business_messaging");
    expect(dataTrial.user_data).toEqual({
      em: ["a".repeat(64)],
      ph: ["b".repeat(64)],
      ctwa_clid: "ctwa-clid-101",
    });
    expect(dataTrial.custom_data).toBeUndefined();

    const dataPurchase = (llamadas[1]?.body.data as Array<Record<string, unknown>>)[0]!;
    expect(dataPurchase.event_name).toBe("Purchase");
    expect(dataPurchase.event_id).toBe("Subscribe_Purchase:pre-101");
    expect(dataPurchase.action_source).toBe("website");
    expect(dataPurchase.custom_data).toEqual({ currency: "ARS", value: 29900 });

    const metaEventos = await listarConversionesOutbox({ destino: "meta_capi" });
    expect(metaEventos.every((e) => e.estado === "enviado" && e.intentos === 1)).toBe(true);

    const googleEventos = await listarConversionesOutbox({ destino: "google_data_manager" });
    expect(googleEventos[0]?.estado).toBe("pendiente");
  });

  it("ante fallo HTTP/red incrementa intentos, aplica backoff exponencial, respeta proximoReintentoEn y redacta secretos", async () => {
    await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: payloadBase({ eventId: "StartTrial:pre-retry", preapprovalId: "pre-retry" }),
      ahoraIso: "2026-12-16T14:00:00.000Z",
    });

    let modo: "http500" | "red" | "ok" = "http500";
    const fetchSpy = vi.fn(async () => {
      if (modo === "http500") {
        return {
          ok: false,
          status: 500,
          json: async () => ({ error: { message: `Fallo con Bearer ${META_TOKEN}` } }),
        };
      }
      if (modo === "red") {
        throw new Error(`ECONNRESET access_token=${META_TOKEN}`);
      }
      return { ok: true, status: 200, json: async () => ({ events_received: 1 }) };
    });
    vi.stubGlobal("fetch", fetchSpy);

    // Intento 1 (14:05:00) -> falla HTTP 500, programa reintento +60s (14:06:00)
    const r1 = await ejecutarJob();
    expect(await r1.json()).toEqual({ ok: true, procesados: 1, enviados: 0, reintentos: 1, errores: 0 });
    let ev = (await listarConversionesOutbox({ destino: "meta_capi" }))[0]!;
    expect(ev.estado).toBe("pendiente");
    expect(ev.intentos).toBe(1);
    expect(ev.proximoReintentoEn).toBe("2026-12-16T14:06:00.000Z");
    expect(ev.ultimoError).not.toContain(META_TOKEN);
    expect(ev.ultimoError).toContain("[REDACTED]");

    // Antes de proximoReintentoEn (14:05:30) -> no procesa ni llama a fetch
    vi.setSystemTime(new Date("2026-12-16T14:05:30.000Z"));
    const rSkip = await ejecutarJob();
    expect(await rSkip.json()).toEqual({ ok: true, procesados: 0, enviados: 0, reintentos: 0, errores: 0 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Intento 2 (14:06:00) -> falla de red, backoff exponencial +120s (14:08:00)
    modo = "red";
    vi.setSystemTime(new Date("2026-12-16T14:06:00.000Z"));
    const r2 = await ejecutarJob();
    expect(await r2.json()).toEqual({ ok: true, procesados: 1, enviados: 0, reintentos: 1, errores: 0 });
    ev = (await listarConversionesOutbox({ destino: "meta_capi" }))[0]!;
    expect(ev.intentos).toBe(2);
    expect(ev.proximoReintentoEn).toBe("2026-12-16T14:08:00.000Z");
    expect(ev.ultimoError).not.toContain(META_TOKEN);

    // Intento 3 (14:08:00) -> éxito
    modo = "ok";
    vi.setSystemTime(new Date("2026-12-16T14:08:00.000Z"));
    const r3 = await ejecutarJob();
    expect(await r3.json()).toEqual({ ok: true, procesados: 1, enviados: 1, reintentos: 0, errores: 0 });
    ev = (await listarConversionesOutbox({ destino: "meta_capi" }))[0]!;
    expect(ev.estado).toBe("enviado");
    expect(ev.intentos).toBe(3);
    expect(ev.proximoReintentoEn).toBeNull();
    expect(ev.ultimoError).toBeNull();
  });

  it("marca el evento en estado error al superar el máximo de intentos", async () => {
    await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "Subscribe_Purchase",
      payload: payloadBase({ eventId: "Subscribe_Purchase:pre-dead", preapprovalId: "pre-dead", montoArs: 15000 }),
      ahoraIso: "2026-12-16T14:00:00.000Z",
    });

    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: `Invalid OAuth token ${META_TOKEN}` } }),
    }));

    const pasosMs = [0, 60_000, 120_000, 240_000, 480_000];
    let t = Date.parse("2026-12-16T14:05:00.000Z");
    for (let i = 0; i < 5; i++) {
      t += pasosMs[i]!;
      vi.setSystemTime(new Date(t));
      const res = await ejecutarJob();
      const body = (await res.json()) as Record<string, unknown>;
      if (i < 4) {
        expect(body).toEqual({ ok: true, procesados: 1, enviados: 0, reintentos: 1, errores: 0 });
      } else {
        expect(body).toEqual({ ok: true, procesados: 1, enviados: 0, reintentos: 0, errores: 1 });
      }
    }

    const ev = (await listarConversionesOutbox({ destino: "meta_capi" }))[0]!;
    expect(ev.estado).toBe("error");
    expect(ev.intentos).toBe(5);
    expect(ev.proximoReintentoEn).toBeNull();
    expect(ev.ultimoError).not.toContain(META_TOKEN);
    expect(ev.ultimoError).toContain("[REDACTED]");
  });
});
