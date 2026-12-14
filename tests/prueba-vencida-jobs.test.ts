import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control, resetStore } from "../src/lib/store.js";
import { correrJob, correrJobVencimientos } from "../src/lib/jobs-tenant.js";
import { fechaAR, sumarDiasAR } from "../src/lib/fecha-ar.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import * as planesRepo from "../src/lib/repos/planes.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import type { EstadoCobroSuscripcion } from "../src/db/schema-planes.js";
import { POST as postEnviarEmails } from "../src/pages/api/jobs/enviar-emails.js";
import { POST as postEnviarAvisosWa } from "../src/pages/api/jobs/enviar-avisos-whatsapp.js";
import { POST as postWhatsappLunes, tiendaLunes } from "../src/pages/api/jobs/whatsapp-lunes.js";
import { ctx } from "./helpers/ctx.js";

const SECRETO = "secreto-test-pv-jobs";
const ENV_ORIG = { ...process.env };

function modoShared(): void {
  process.env.TENANT_MODE = "shared";
  process.env.JOBS_SECRET = SECRETO;
}

function fijarTenant(
  id: string,
  opts: { estado?: "activo" | "suspendido" | "baja"; esDemo?: boolean; trialHasta?: string } = {},
): void {
  control.tenants.set(id, {
    id,
    slug: id,
    nombreComercio: `Comercio ${id}`,
    plan: "basico",
    moneda: "ARS",
    ownerGoogleSub: "dueno-test",
    estado: opts.estado ?? "activo",
    esDemo: opts.esDemo ?? false,
    trialHasta: opts.trialHasta,
  });
}

function reqJob(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`http://x${path}`, {
    method: "POST",
    headers: { "X-Job-Secret": SECRETO, ...headers },
  });
}

beforeEach(() => {
  resetStore();
  conTenant("t-vencido", () => resetStore());
  conTenant("t-vigente", () => resetStore());
  conTenant("t-demo", () => resetStore());
  modoShared();
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...ENV_ORIG };
});

function crearSuscripcionPrueba(tenantId: string, estadoCobro: EstadoCobroSuscripcion) {
  return {
    id: `sub-${tenantId}`,
    tenantId,
    planId: "basico" as const,
    estado: "activa" as const,
    desde: new Date(),
    hasta: null,
    planProgramado: null,
    proveedor: "mercadopago" as const,
    proveedorRef: `mp-${tenantId}`,
    estadoCobro,
    proximoCobro: null,
    fechaPrimerRechazo: null,
  };
}

function sembrarSuscripcion(tenantId: string, estadoCobro: EstadoCobroSuscripcion): void {
  crearAlmacenSuscripciones().guardar(`sub-${tenantId}`, crearSuscripcionPrueba(tenantId, estadoCobro));
}

describe("PRUEBA-05: pausa de jobs operativos en Prueba vencida", () => {
  it("el fan-out de correrJob omite comercios en Prueba vencida e incluye prueba vigente y demo", async () => {
    const hoy = fechaAR(new Date());
    const ayer = sumarDiasAR(hoy, -1);
    const manana = sumarDiasAR(hoy, 1);

    fijarTenant("t-vencido", { esDemo: false, trialHasta: ayer });
    fijarTenant("t-vigente", { esDemo: false, trialHasta: manana });
    fijarTenant("t-demo", { esDemo: true, trialHasta: ayer });

    const ejecutados: string[] = [];
    const res = await correrJob(reqJob("/api/jobs/cierre-medianoche"), async (tenantId) => {
      ejecutados.push(tenantId);
      return Response.json({ ok: true, tenantId });
    });

    expect(res.status).toBe(200);
    expect(ejecutados).toEqual(["t-demo", "t-vigente"]);
    const body = (await res.json()) as {
      fan_out: boolean;
      total: number;
      resultados: Array<{ tenant_id: string }>;
    };
    expect(body.fan_out).toBe(true);
    expect(body.total).toBe(2);
    expect(body.resultados.map((r) => r.tenant_id)).toEqual(["t-demo", "t-vigente"]);
  });

  it("una llamada explícita por X-Tenant-Id a un job operativo en Prueba vencida responde 403 y no ejecuta el cuerpo", async () => {
    const ayer = sumarDiasAR(fechaAR(new Date()), -1);
    fijarTenant("t-vencido", { esDemo: false, trialHasta: ayer });

    let ejecutado = false;
    const res = await correrJob(
      reqJob("/api/jobs/cierre-medianoche", { "X-Tenant-Id": "t-vencido" }),
      async () => {
        ejecutado = true;
        return Response.json({ ok: true });
      },
    );

    expect(res.status).toBe(403);
    expect(ejecutado).toBe(false);
  });

  it("re-incluye al comercio cuando pasa a suscripción activa o gracia, o se extiende trialHasta (y mantiene fuera pendiente/mora)", async () => {
    const hoy = fechaAR(new Date());
    const ayer = sumarDiasAR(hoy, -1);
    const manana = sumarDiasAR(hoy, 1);

    fijarTenant("t-pendiente", { esDemo: false, trialHasta: ayer });
    fijarTenant("t-activa", { esDemo: false, trialHasta: ayer });
    fijarTenant("t-gracia", { esDemo: false, trialHasta: ayer });

    sembrarSuscripcion("t-pendiente", "pendiente");
    sembrarSuscripcion("t-activa", "activa");
    sembrarSuscripcion("t-gracia", "gracia");

    const ejecutados: string[] = [];
    const res1 = await correrJob(reqJob("/api/jobs/alertas-stock"), async (tenantId) => {
      ejecutados.push(tenantId);
      return Response.json({ ok: true });
    });
    expect(res1.status).toBe(200);
    expect(ejecutados).toEqual(["t-activa", "t-gracia"]);

    // Al extender trialHasta vuelve a entrar al fan-out operativo.
    fijarTenant("t-pendiente", { esDemo: false, trialHasta: manana });
    const ejecutados2: string[] = [];
    const res2 = await correrJob(reqJob("/api/jobs/alertas-stock"), async (tenantId) => {
      ejecutados2.push(tenantId);
      return Response.json({ ok: true });
    });
    expect(res2.status).toBe(200);
    expect(ejecutados2).toEqual(["t-activa", "t-gracia", "t-pendiente"]);
  });

  it("consulta leerSuscripcionActiva dentro de conTenant en modo multi (arranque en frío)", async () => {
    process.env.TENANT_MODE = "multi";
    const ayer = sumarDiasAR(fechaAR(new Date()), -1);
    fijarTenant("t-vencido", { esDemo: false, trialHasta: ayer });
    fijarTenant("t-vigente", { esDemo: false, trialHasta: ayer });

    const spy = vi.spyOn(planesRepo, "leerSuscripcionActiva").mockImplementation(async (tenantId) => {
      if (tenantId === "t-vigente") return crearSuscripcionPrueba(tenantId, "activa");
      return null;
    });

    const ejecutados: string[] = [];
    const res = await correrJob(reqJob("/api/jobs/cierre-medianoche"), async (tenantId) => {
      ejecutados.push(tenantId);
      return Response.json({ ok: true });
    });
    expect(res.status).toBe(200);
    expect(ejecutados).toEqual(["t-vigente"]);
    expect(spy).toHaveBeenCalledWith("t-vencido");
    expect(spy).toHaveBeenCalledWith("t-vigente");
  });

  it("incluirPruebaVencida: true mantiene habilitado el job en fan-out y por X-Tenant-Id explícito", async () => {
    const ayer = sumarDiasAR(fechaAR(new Date()), -1);
    fijarTenant("t-vencido", { esDemo: false, trialHasta: ayer });

    const ejecutados: string[] = [];
    const resFan = await correrJob(
      reqJob("/api/jobs/enviar-emails"),
      async (tenantId) => {
        ejecutados.push(tenantId);
        return Response.json({ ok: true });
      },
      { incluirPruebaVencida: true },
    );
    expect(resFan.status).toBe(200);
    expect(ejecutados).toEqual(["t-vencido"]);

    const resExplicit = await correrJob(
      reqJob("/api/jobs/enviar-emails", { "X-Tenant-Id": "t-vencido" }),
      async () => Response.json({ ok: true }),
      { incluirPruebaVencida: true },
    );
    expect(resExplicit.status).toBe(200);
  });

  it("correrJobVencimientos también pausa en single si el comercio está en Prueba vencida", async () => {
    delete process.env.TENANT_MODE;
    process.env.DEFAULT_TENANT_ID = "slice0";
    const ayer = sumarDiasAR(fechaAR(new Date()), -1);
    fijarTenant("slice0", { esDemo: false, trialHasta: ayer });

    let ejecutado = false;
    const res = await correrJobVencimientos(
      new Request("http://x/api/jobs/vencimientos-lotes", { method: "POST" }),
      async () => {
        ejecutado = true;
        return Response.json({ ok: true });
      },
      async () => Response.json({ ok: true }),
    );
    expect(res.status).toBe(403);
    expect(ejecutado).toBe(false);
  });

  it("enviar-emails y enviar-avisos-whatsapp siguen operando para comercios en Prueba vencida", async () => {
    const ayer = sumarDiasAR(fechaAR(new Date()), -1);
    fijarTenant("t-vencido", { esDemo: false, trialHasta: ayer });

    const resEmails = await postEnviarEmails(
      ctx("/api/jobs/enviar-emails", { method: "POST", headers: { "X-Job-Secret": SECRETO } }),
    );
    expect(resEmails.status).toBe(200);
    const bodyEmails = (await resEmails.json()) as { total: number; resultados: Array<{ tenant_id: string }> };
    expect(bodyEmails.total).toBe(1);
    expect(bodyEmails.resultados[0]?.tenant_id).toBe("t-vencido");

    const resWa = await postEnviarAvisosWa(
      ctx("/api/jobs/enviar-avisos-whatsapp", { method: "POST", headers: { "X-Job-Secret": SECRETO } }),
    );
    expect(resWa.status).toBe(200);
    const bodyWa = (await resWa.json()) as { total: number; resultados: Array<{ tenant_id: string }> };
    expect(bodyWa.total).toBe(1);
    expect(bodyWa.resultados[0]?.tenant_id).toBe("t-vencido");
  });

  it("whatsapp-lunes omite comercios en Prueba vencida", async () => {
    const hoy = fechaAR(new Date());
    const ayer = sumarDiasAR(hoy, -1);
    const manana = sumarDiasAR(hoy, 1);

    fijarTenant("t-vencido", { esDemo: false, trialHasta: ayer });
    fijarTenant("t-vigente", { esDemo: false, trialHasta: manana });

    control.botLinks.set("+5491100000001", {
      tenantId: "t-vencido",
      googleSub: "dueno-v1",
      estado: "verificado",
    });
    control.botLinks.set("+5491100000002", {
      tenantId: "t-vigente",
      googleSub: "dueno-v2",
      estado: "verificado",
    });

    tiendaLunes.clear();
    tiendaLunes.set("t-vencido", {
      tenantId: "t-vencido",
      semanaISO: "2026-W51",
      lunesFecha: hoy,
      unidades: 10,
      ventasCentavos: "10000",
      faltantes: 1,
      hash: "h-v1",
      programadoEnMs: Date.now(),
    });
    tiendaLunes.set("t-vigente", {
      tenantId: "t-vigente",
      semanaISO: "2026-W51",
      lunesFecha: hoy,
      unidades: 12,
      ventasCentavos: "12000",
      faltantes: 0,
      hash: "h-v2",
      programadoEnMs: Date.now(),
    });

    const res = await postWhatsappLunes(
      ctx("/api/jobs/whatsapp-lunes", { method: "POST", headers: { "X-Job-Secret": SECRETO } }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { resultados: Array<{ tenant_id: string }> };
    expect(body.resultados.map((r) => r.tenant_id)).toEqual(["t-vigente"]);
  });

  it("estado vacío: fan-out con todos los comercios en Prueba vencida devuelve total 0", async () => {
    const ayer = sumarDiasAR(fechaAR(new Date()), -1);
    fijarTenant("t-vencido", { esDemo: false, trialHasta: ayer });

    const res = await correrJob(reqJob("/api/jobs/cierre-medianoche"), async () => Response.json({ ok: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      fan_out: true,
      total: 0,
      fallidos: 0,
      resultados: [],
    });
  });

  it("fallo de base al consultar suscripción devuelve 503 base_no_disponible (fail-closed)", async () => {
    const ayer = sumarDiasAR(fechaAR(new Date()), -1);
    fijarTenant("t-vencido", { esDemo: false, trialHasta: ayer });
    vi.spyOn(planesRepo, "leerSuscripcionActiva").mockRejectedValue(new BaseNoDisponible());

    const resExplicit = await correrJob(
      reqJob("/api/jobs/cierre-medianoche", { "X-Tenant-Id": "t-vencido" }),
      async () => Response.json({ ok: true }),
    );
    expect(resExplicit.status).toBe(503);
    expect(await resExplicit.json()).toEqual({ error: "base_no_disponible" });

    const resFan = await correrJob(reqJob("/api/jobs/cierre-medianoche"), async () => Response.json({ ok: true }));
    expect(resFan.status).toBe(200);
    expect(await resFan.json()).toEqual({
      fan_out: true,
      total: 1,
      fallidos: 1,
      resultados: [{ tenant_id: "t-vencido", status: 503, cuerpo: { error: "base_no_disponible" } }],
    });
  });
});
