import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control, resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearAlmacenEmailOutbox, crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import { fechaAR, sumarDiasAR, type FechaAR } from "../src/lib/fecha-ar.js";
import * as planesRepo from "../src/lib/repos/planes.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import type { EstadoCobroSuscripcion } from "../src/db/schema-planes.js";
import { POST as postPruebaVencida } from "../src/pages/api/jobs/prueba-vencida.js";
import { ctx } from "./helpers/ctx.js";

const SECRETO = "secreto-test-pv-ciclo";
const ENV_ORIG = { ...process.env };

function modoShared(): void {
  process.env.TENANT_MODE = "shared";
  process.env.JOBS_SECRET = SECRETO;
}

function fijarTenant(
  id: string,
  opts: {
    estado?: "activo" | "suspendido" | "baja";
    esDemo?: boolean;
    trialHasta?: string;
    ownerEmail?: string | null;
  } = {},
): void {
  const ownerSub = `dueno-${id}`;
  control.tenants.set(id, {
    id,
    slug: id,
    nombreComercio: `Comercio ${id}`,
    plan: "basico",
    moneda: "ARS",
    ownerGoogleSub: ownerSub,
    estado: opts.estado ?? "activo",
    esDemo: opts.esDemo ?? false,
    trialHasta: opts.trialHasta,
  });
  if (opts.ownerEmail !== null) {
    control.users.set(ownerSub, {
      googleSub: ownerSub,
      email: opts.ownerEmail ?? `${id}@ejemplo.com`,
      emailVerificado: true,
    });
  }
}

function sembrarSuscripcion(tenantId: string, estadoCobro: EstadoCobroSuscripcion): void {
  conTenant(tenantId, () => {
    crearAlmacenSuscripciones().guardar(`sub-${tenantId}`, {
      id: `sub-${tenantId}`,
      tenantId,
      planId: "basico",
      estado: "activa",
      desde: new Date(),
      hasta: null,
      planProgramado: null,
      proveedor: "mercadopago",
      proveedorRef: `mp-${tenantId}`,
      estadoCobro,
      proximoCobro: null,
      fechaPrimerRechazo: null,
    });
  });
}

function reqJob(headers: Record<string, string> = {}): ReturnType<typeof ctx> {
  return ctx("http://x/api/jobs/prueba-vencida", {
    method: "POST",
    headers: { "X-Job-Secret": SECRETO, ...headers },
  });
}

function outboxDe(tenantId: string) {
  return conTenant(tenantId, () => [...crearAlmacenEmailOutbox().comoMapaSoloLectura().values()]);
}

function fijarHoyAR(iso = "2026-12-14T15:00:00Z"): FechaAR {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
  return fechaAR(new Date());
}

beforeEach(() => {
  modoShared();
  resetStore();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.env = { ...ENV_ORIG };
});

describe("PRUEBA-06: job diario de emails del ciclo de prueba", () => {
  it("rechaza con 403 si falta X-Job-Secret o es incorrecto", async () => {
    const sinSecreto = await postPruebaVencida(ctx("http://x/api/jobs/prueba-vencida", { method: "POST" }));
    expect(sinSecreto.status).toBe(403);

    const malSecreto = await postPruebaVencida(reqJob({ "X-Job-Secret": "otro" }));
    expect(malSecreto.status).toBe(403);
  });

  it("encola D-3 antes de trialHasta, vencimiento (día 15) y D+23 post-vencimiento en fecha AR", async () => {
    const hoy = fijarHoyAR();

    fijarTenant("t-d3", { trialHasta: sumarDiasAR(hoy, 3), ownerEmail: "d3@ejemplo.com" });
    fijarTenant("t-vence", { trialHasta: sumarDiasAR(hoy, -1), ownerEmail: "vence@ejemplo.com" });
    fijarTenant("t-d23", { trialHasta: sumarDiasAR(hoy, -24), ownerEmail: "d23@ejemplo.com" });
    fijarTenant("t-otro", { trialHasta: hoy, ownerEmail: "otro@ejemplo.com" }); // último día de prueba: sin hito

    const res = await postPruebaVencida(reqJob());
    expect(res.status).toBe(200);

    const mailD3 = outboxDe("t-d3");
    expect(mailD3).toHaveLength(1);
    expect(mailD3[0]?.destinatario).toBe("d3@ejemplo.com");
    expect(mailD3[0]?.asunto).toContain("3 días");

    const mailVence = outboxDe("t-vence");
    expect(mailVence).toHaveLength(1);
    expect(mailVence[0]?.destinatario).toBe("vence@ejemplo.com");

    const mailD23 = outboxDe("t-d23");
    expect(mailD23).toHaveLength(1);
    expect(mailD23[0]?.destinatario).toBe("d23@ejemplo.com");
    expect(mailD23[0]?.asunto).toContain("7 días");

    expect(outboxDe("t-otro")).toHaveLength(0);
  });

  it("no duplica emails al re-ejecutar el job el mismo día ni si el hito ya fue enviado", async () => {
    const hoy = fijarHoyAR();

    fijarTenant("t-d3", { trialHasta: sumarDiasAR(hoy, 3), ownerEmail: "d3@ejemplo.com" });

    const r1 = await postPruebaVencida(reqJob());
    expect(r1.status).toBe(200);
    expect(outboxDe("t-d3")).toHaveLength(1);

    const r2 = await postPruebaVencida(reqJob());
    expect(r2.status).toBe(200);
    expect(outboxDe("t-d3")).toHaveLength(1);

    // Simula que el primer envío ya pasó a estado "enviado" y se vuelve a correr el job
    const mapa = conTenant("t-d3", () => crearAlmacenEmailOutbox().comoMapaSoloLectura());
    for (const [k, v] of mapa.entries()) {
      conTenant("t-d3", () => crearAlmacenEmailOutbox().guardar(k, { ...v, estado: "enviado" }));
    }
    const r3 = await postPruebaVencida(reqJob());
    expect(r3.status).toBe(200);
    expect(outboxDe("t-d3")).toHaveLength(1);
  });

  it("excluye esDemo, estado baja y suscripciones activa/gracia, pero sí notifica con suscripción pendiente", async () => {
    const hoy = fijarHoyAR();
    const trialVenceHoy = sumarDiasAR(hoy, -1);

    fijarTenant("t-demo", { esDemo: true, trialHasta: trialVenceHoy });
    fijarTenant("t-baja", { estado: "baja", trialHasta: trialVenceHoy });
    fijarTenant("t-activa", { trialHasta: trialVenceHoy });
    fijarTenant("t-gracia", { trialHasta: trialVenceHoy });
    fijarTenant("t-pendiente", { trialHasta: trialVenceHoy, ownerEmail: "pendiente@ejemplo.com" });

    sembrarSuscripcion("t-activa", "activa");
    sembrarSuscripcion("t-gracia", "gracia");
    sembrarSuscripcion("t-pendiente", "pendiente");

    const res = await postPruebaVencida(reqJob());
    expect(res.status).toBe(200);

    expect(outboxDe("t-demo")).toHaveLength(0);
    expect(outboxDe("t-baja")).toHaveLength(0);
    expect(outboxDe("t-activa")).toHaveLength(0);
    expect(outboxDe("t-gracia")).toHaveLength(0);
    expect(outboxDe("t-pendiente")).toHaveLength(1);
    expect(outboxDe("t-pendiente")[0]?.destinatario).toBe("pendiente@ejemplo.com");
  });

  it("no encola ni falla cuando el Dueño no tiene email", async () => {
    const hoy = fijarHoyAR();

    fijarTenant("t-sin-email", { trialHasta: sumarDiasAR(hoy, -1), ownerEmail: null });

    const res = await postPruebaVencida(reqJob({ "X-Tenant-Id": "t-sin-email" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; omitido: string };
    expect(body).toEqual({ ok: true, omitido: "sin_email_dueno" });
    expect(outboxDe("t-sin-email")).toHaveLength(0);
  });

  it("usa la fecha civil de Buenos Aires (AR) y no UTC en el corte de medianoche", async () => {
    vi.useFakeTimers();
    // 2026-12-15 02:30 UTC todavía es 2026-12-14 23:30 en AR
    vi.setSystemTime(new Date("2026-12-15T02:30:00Z"));
    fijarTenant("t-vence", { trialHasta: "2026-12-14", ownerEmail: "vence@ejemplo.com" });

    const antesDeMedianocheAR = await postPruebaVencida(reqJob({ "X-Tenant-Id": "t-vence" }));
    expect(antesDeMedianocheAR.status).toBe(200);
    expect(outboxDe("t-vence")).toHaveLength(0);

    // 2026-12-15 03:00 UTC ya es 2026-12-15 00:00 en AR (día 15 = vencimiento)
    vi.setSystemTime(new Date("2026-12-15T03:00:00Z"));
    const enMedianocheAR = await postPruebaVencida(reqJob({ "X-Tenant-Id": "t-vence" }));
    expect(enMedianocheAR.status).toBe(200);
    expect(outboxDe("t-vence")).toHaveLength(1);
  });

  it("soporta estado vacío (0 comercios o comercio sin trialHasta) sin errores", async () => {
    const resVacio = await postPruebaVencida(reqJob());
    expect(resVacio.status).toBe(200);
    expect(await resVacio.json()).toEqual({ fan_out: true, total: 0, fallidos: 0, resultados: [] });

    fijarTenant("t-otro"); // sin trialHasta
    const resSinTrial = await postPruebaVencida(reqJob({ "X-Tenant-Id": "t-otro" }));
    expect(resSinTrial.status).toBe(200);
    expect(await resSinTrial.json()).toEqual({ ok: true, omitido: "sin_hito" });
    expect(outboxDe("t-otro")).toHaveLength(0);
  });

  it("ante BaseNoDisponible responde 503 en tenant explícito y contabiliza fallo en fan-out", async () => {
    const hoy = fijarHoyAR();
    fijarTenant("t-vence", { trialHasta: sumarDiasAR(hoy, -1), ownerEmail: "vence@ejemplo.com" });
    vi.spyOn(planesRepo, "leerSuscripcionActiva").mockRejectedValue(new BaseNoDisponible("db_caida"));

    const resExplicito = await postPruebaVencida(reqJob({ "X-Tenant-Id": "t-vence" }));
    expect(resExplicito.status).toBe(503);

    const resFanOut = await postPruebaVencida(reqJob());
    expect(resFanOut.status).toBe(200);
    const body = (await resFanOut.json()) as { total: number; fallidos: number };
    expect(body.total).toBe(1);
    expect(body.fallidos).toBe(1);
    expect(outboxDe("t-vence")).toHaveLength(0);
  });
});
