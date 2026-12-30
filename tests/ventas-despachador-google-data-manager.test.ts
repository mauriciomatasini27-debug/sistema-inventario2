import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { encolarConversionSiNueva, listarConversionesOutbox } from "../src/lib/repos/conversiones-outbox.js";
import type { PayloadConversion } from "../src/modules/ventas/outbox-conversiones.js";
import { POST as postDespacharConversiones } from "../src/pages/api/jobs/despachar-conversiones.js";

const JOBS_SECRET = "job-secret-google-dm-12";
const GOOGLE_DM_TOKEN = "ya29.secret-google-dm-token-999";
const GOOGLE_CUSTOMER_ID = "1234567890";
const ACTION_START_TRIAL = "111222333";
const ACTION_PURCHASE = "444555666";

function payloadBase(overrides: Partial<PayloadConversion> = {}): PayloadConversion {
  return {
    eventId: "StartTrial:pre-200",
    eventTimeIso: "2026-12-16T14:00:00.000Z",
    preapprovalId: "pre-200",
    tenantId: "ten-1",
    prospectoId: "pros-1",
    planId: "plus",
    montoArs: null,
    moneda: "ARS",
    ctwaClid: null,
    gclid: "Cj0KCQiA-gclid-200",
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

describe("12: Despachador Google Data Manager API con reintentos desde outbox", () => {
  beforeEach(() => {
    resetStore();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T14:05:00.000Z"));
    vi.stubEnv("JOBS_SECRET", JOBS_SECRET);
    vi.stubEnv("GOOGLE_DATA_MANAGER_ACCESS_TOKEN", GOOGLE_DM_TOKEN);
    vi.stubEnv("GOOGLE_ADS_CUSTOMER_ID", GOOGLE_CUSTOMER_ID);
    vi.stubEnv("GOOGLE_ADS_CONVERSION_ACTION_START_TRIAL", ACTION_START_TRIAL);
    vi.stubEnv("GOOGLE_ADS_CONVERSION_ACTION_PURCHASE", ACTION_PURCHASE);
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

  it("devuelve procesados: 0 sin llamar a Google cuando el outbox está vacío", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await ejecutarJob();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, procesados: 0, enviados: 0, reintentos: 0, errores: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("falla con 503 de forma controlada si faltan credenciales de ambos destinos sin corromper eventos ni filtrar tokens", async () => {
    vi.stubEnv("GOOGLE_DATA_MANAGER_ACCESS_TOKEN", "");
    vi.stubEnv("GOOGLE_ADS_CUSTOMER_ID", "");
    vi.stubEnv("META_PIXEL_ID", "");
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "");

    await encolarConversionSiNueva({
      destino: "google_data_manager",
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
    expect(JSON.stringify(body)).not.toContain(GOOGLE_DM_TOKEN);
    expect(fetchSpy).not.toHaveBeenCalled();

    const eventos = await listarConversionesOutbox({ destino: "google_data_manager" });
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.estado).toBe("pendiente");
    expect(eventos[0]?.intentos).toBe(0);
  });

  it("envía StartTrial y Subscribe_Purchase a Google Data Manager API con gclid, ARS y PII SHA-256 en HEX", async () => {
    await encolarConversionSiNueva({
      destino: "google_data_manager",
      tipoEvento: "StartTrial",
      payload: payloadBase({
        eventId: "StartTrial:pre-201",
        preapprovalId: "pre-201",
        gclid: "gclid-201",
        montoArs: null,
      }),
      ahoraIso: "2026-12-16T14:00:00.000Z",
    });
    await encolarConversionSiNueva({
      destino: "google_data_manager",
      tipoEvento: "Subscribe_Purchase",
      payload: payloadBase({
        eventId: "Subscribe_Purchase:pre-201",
        preapprovalId: "pre-201",
        gclid: null,
        montoArs: 29900,
      }),
      ahoraIso: "2026-12-16T14:01:00.000Z",
    });
    // Evento de otro destino no debe ser procesado por Google Data Manager
    await encolarConversionSiNueva({
      destino: "meta_capi",
      tipoEvento: "StartTrial",
      payload: payloadBase({ eventId: "StartTrial:pre-201", preapprovalId: "pre-201" }),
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
        return { ok: true, status: 200, json: async () => ({ requestId: "req-1" }) };
      },
    );

    const res = await ejecutarJob();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      procesados: 2,
      enviados: 2,
      reintentos: 0,
      errores: 0,
    });

    expect(llamadas).toHaveLength(2);
    expect(llamadas[0]?.url).toBe("https://datamanager.googleapis.com/v1/events:ingest");
    expect(llamadas[0]?.headers.Authorization).toBe(`Bearer ${GOOGLE_DM_TOKEN}`);
    expect(llamadas[0]?.body.encoding).toBe("HEX");
    expect(llamadas[0]?.body.destinations).toEqual([
      {
        operatingAccount: { accountType: "GOOGLE_ADS", accountId: GOOGLE_CUSTOMER_ID },
        productDestinationId: ACTION_START_TRIAL,
      },
    ]);

    const evTrial = (llamadas[0]?.body.events as Array<Record<string, unknown>>)[0]!;
    expect(evTrial.transactionId).toBe("StartTrial:pre-201");
    expect(evTrial.eventTimestamp).toBe("2026-12-16T14:00:00.000Z");
    expect(evTrial.adIdentifiers).toEqual({ gclid: "gclid-201" });
    expect(evTrial.userData).toEqual({
      userIdentifiers: [{ emailAddress: "a".repeat(64) }, { phoneNumber: "b".repeat(64) }],
    });
    expect(evTrial.conversionValue).toBeUndefined();

    expect(llamadas[1]?.body.destinations).toEqual([
      {
        operatingAccount: { accountType: "GOOGLE_ADS", accountId: GOOGLE_CUSTOMER_ID },
        productDestinationId: ACTION_PURCHASE,
      },
    ]);
    const evPurchase = (llamadas[1]?.body.events as Array<Record<string, unknown>>)[0]!;
    expect(evPurchase.transactionId).toBe("Subscribe_Purchase:pre-201");
    expect(evPurchase.adIdentifiers).toBeUndefined();
    expect(evPurchase.conversionValue).toBe(29900);
    expect(evPurchase.currency).toBe("ARS");

    const googleEventos = await listarConversionesOutbox({ destino: "google_data_manager" });
    expect(googleEventos.every((e) => e.estado === "enviado" && e.intentos === 1)).toBe(true);

    const metaEventos = await listarConversionesOutbox({ destino: "meta_capi" });
    expect(metaEventos[0]?.estado).toBe("pendiente");
  });

  it("ante fallo HTTP/red incrementa intentos, aplica backoff exponencial, respeta proximoReintentoEn y redacta secretos", async () => {
    await encolarConversionSiNueva({
      destino: "google_data_manager",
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
          json: async () => ({ error: { message: `Fallo con Bearer ${GOOGLE_DM_TOKEN}` } }),
        };
      }
      if (modo === "red") {
        throw new Error(`network down token=${GOOGLE_DM_TOKEN}`);
      }
      return { ok: true, status: 200, json: async () => ({ requestId: "req-ok" }) };
    });
    vi.stubGlobal("fetch", fetchSpy);

    const res1 = await ejecutarJob();
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ ok: true, procesados: 1, enviados: 0, reintentos: 1, errores: 0 });

    let evento = (await listarConversionesOutbox({ destino: "google_data_manager" }))[0]!;
    expect(evento.estado).toBe("pendiente");
    expect(evento.intentos).toBe(1);
    expect(evento.proximoReintentoEn).toBe("2026-12-16T14:06:00.000Z");
    expect(evento.ultimoError).not.toContain(GOOGLE_DM_TOKEN);
    expect(evento.ultimoError).toContain("[REDACTED]");

    // Antes de proximoReintentoEn no vuelve a enviar
    vi.setSystemTime(new Date("2026-12-16T14:05:30.000Z"));
    const resEarly = await ejecutarJob();
    expect(await resEarly.json()).toEqual({ ok: true, procesados: 0, enviados: 0, reintentos: 0, errores: 0 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Al cumplirse el backoff, falla por red (intento 2 -> backoff 120s)
    modo = "red";
    vi.setSystemTime(new Date("2026-12-16T14:06:01.000Z"));
    const res2 = await ejecutarJob();
    expect(await res2.json()).toEqual({ ok: true, procesados: 1, enviados: 0, reintentos: 1, errores: 0 });
    evento = (await listarConversionesOutbox({ destino: "google_data_manager" }))[0]!;
    expect(evento.intentos).toBe(2);
    expect(evento.proximoReintentoEn).toBe("2026-12-16T14:08:01.000Z");
    expect(evento.ultimoError).not.toContain(GOOGLE_DM_TOKEN);

    // En el 3er intento se recupera
    modo = "ok";
    vi.setSystemTime(new Date("2026-12-16T14:08:02.000Z"));
    const res3 = await ejecutarJob();
    expect(await res3.json()).toEqual({ ok: true, procesados: 1, enviados: 1, reintentos: 0, errores: 0 });
    evento = (await listarConversionesOutbox({ destino: "google_data_manager" }))[0]!;
    expect(evento.estado).toBe("enviado");
    expect(evento.intentos).toBe(3);
    expect(evento.ultimoError).toBeNull();
  });

  it("marca el evento como error definitivo al agotar el máximo de reintentos", async () => {
    await encolarConversionSiNueva({
      destino: "google_data_manager",
      tipoEvento: "Subscribe_Purchase",
      payload: payloadBase({ eventId: "Subscribe_Purchase:pre-fail", preapprovalId: "pre-fail", montoArs: 29900 }),
      ahoraIso: "2026-12-16T14:00:00.000Z",
    });

    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 502,
      json: async () => ({ error: { message: "bad gateway" } }),
    }));

    for (let i = 0; i < 4; i++) {
      const r = await ejecutarJob();
      const b = (await r.json()) as { reintentos: number; errores: number };
      expect(b.reintentos).toBe(1);
      expect(b.errores).toBe(0);
      vi.advanceTimersByTime(4_000_000);
    }

    const resFinal = await ejecutarJob();
    expect(await resFinal.json()).toEqual({ ok: true, procesados: 1, enviados: 0, reintentos: 0, errores: 1 });

    const evento = (await listarConversionesOutbox({ destino: "google_data_manager" }))[0]!;
    expect(evento.estado).toBe("error");
    expect(evento.intentos).toBe(5);
    expect(evento.proximoReintentoEn).toBeNull();
    expect(evento.ultimoError).toContain("HTTP 502");
  });
});
