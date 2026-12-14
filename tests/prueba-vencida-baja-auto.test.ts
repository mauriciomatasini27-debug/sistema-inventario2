import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { control, resetStore } from "../src/lib/store.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearAlmacenEmailOutbox, crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import { fechaAR, sumarDiasAR, type FechaAR } from "../src/lib/fecha-ar.js";
import type { EstadoCobroSuscripcion } from "../src/db/schema-planes.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { elegir_tenants_retencion } from "../src/modules/tenants/retencion-clientes.js";
import * as cancelarMpMod from "../src/modules/planes/cancelar-mp.js";
import { POST as postPruebaVencida } from "../src/pages/api/jobs/prueba-vencida.js";
import { ctx } from "./helpers/ctx.js";

const SECRETO = "secreto-test-pv-baja";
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

function reqJob(headers: Record<string, string> = {}): ReturnType<typeof ctx> {
  return ctx("http://x/api/jobs/prueba-vencida", {
    method: "POST",
    headers: { "X-Job-Secret": SECRETO, ...headers },
  });
}

function fijarHoyAR(iso = "2026-12-14T15:00:00Z"): FechaAR {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
  return fechaAR(new Date());
}

beforeEach(() => {
  modoShared();
  resetStore();
  resetAdmin();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.env = { ...ENV_ORIG };
});

describe("PRUEBA-07: baja automática a los 30 días de Prueba vencida", () => {
  it("no da de baja en el día 29 post-vencimiento y sí pasa a baja en el día 30 registrando prueba_vencida_baja", async () => {
    const hoy = fijarHoyAR();

    // trialHasta = hoy - 30 días => hoy es día 29 post-vencimiento (día 44)
    fijarTenant("t-dia29", { trialHasta: sumarDiasAR(hoy, -30) });
    // trialHasta = hoy - 31 días => hoy es día 30 post-vencimiento (día 45)
    fijarTenant("t-dia30", { trialHasta: sumarDiasAR(hoy, -31) });

    const res = await postPruebaVencida(reqJob());
    expect(res.status).toBe(200);

    expect(control.tenants.get("t-dia29")?.estado).toBe("activo");
    expect(control.tenants.get("t-dia30")?.estado).toBe("baja");

    const eventosDia30 = adminStore.eventosVida.filter((e) => e.tenantId === "t-dia30");
    expect(eventosDia30).toHaveLength(1);
    expect(eventosDia30[0]).toMatchObject({
      tenantId: "t-dia30",
      deEstado: "activo",
      aEstado: "baja",
      motivo: "prueba_vencida_baja",
      actor: "sistema:prueba-vencida",
    });
    expect(adminStore.eventosVida.filter((e) => e.tenantId === "t-dia29")).toHaveLength(0);
  });

  it("es idempotente al re-ejecutar el job y también da de baja si lleva más de 30 días vencidos", async () => {
    const hoy = fijarHoyAR();
    fijarTenant("t-dia35", { trialHasta: sumarDiasAR(hoy, -36), ownerEmail: "d35@ejemplo.com" });

    const r1 = await postPruebaVencida(reqJob());
    expect(r1.status).toBe(200);
    expect(control.tenants.get("t-dia35")?.estado).toBe("baja");
    expect(adminStore.eventosVida.filter((e) => e.tenantId === "t-dia35")).toHaveLength(1);
    const outbox1 = conTenant("t-dia35", () => [...crearAlmacenEmailOutbox().comoMapaSoloLectura().values()]);
    expect(outbox1).toHaveLength(1);

    const r2 = await postPruebaVencida(reqJob());
    expect(r2.status).toBe(200);
    expect(control.tenants.get("t-dia35")?.estado).toBe("baja");
    expect(adminStore.eventosVida.filter((e) => e.tenantId === "t-dia35")).toHaveLength(1);
    const outbox2 = conTenant("t-dia35", () => [...crearAlmacenEmailOutbox().comoMapaSoloLectura().values()]);
    expect(outbox2).toHaveLength(1);
  });

  it("excluye esDemo, ya en baja y suscripciones activa/gracia, pero da de baja con suscripción pendiente", async () => {
    const hoy = fijarHoyAR();
    const vencido30 = sumarDiasAR(hoy, -31);

    fijarTenant("t-demo", { esDemo: true, trialHasta: vencido30 });
    fijarTenant("t-baja", { estado: "baja", trialHasta: vencido30 });
    fijarTenant("t-activa", { trialHasta: vencido30 });
    fijarTenant("t-gracia", { trialHasta: vencido30 });
    fijarTenant("t-pendiente", { trialHasta: vencido30 });

    const sembrarSub = (tenantId: string, estadoCobro: EstadoCobroSuscripcion) =>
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
          proveedorRef: `mp-pre-${tenantId}`,
          estadoCobro,
          proximoCobro: null,
          fechaPrimerRechazo: null,
        });
      });

    sembrarSub("t-activa", "activa");
    sembrarSub("t-gracia", "gracia");
    sembrarSub("t-pendiente", "pendiente");

    const mpSpy = vi.spyOn(cancelarMpMod, "cancelarPreaprobacionMercadoPago").mockResolvedValue({
      ok: true,
      modo: "mercadopago",
      preapprovalId: "mp-pre-t-pendiente",
    });

    const res = await postPruebaVencida(reqJob());
    expect(res.status).toBe(200);

    expect(control.tenants.get("t-demo")?.estado).toBe("activo");
    expect(control.tenants.get("t-baja")?.estado).toBe("baja");
    expect(control.tenants.get("t-activa")?.estado).toBe("activo");
    expect(control.tenants.get("t-gracia")?.estado).toBe("activo");
    expect(control.tenants.get("t-pendiente")?.estado).toBe("baja");
    expect(mpSpy).toHaveBeenCalledWith({ preapprovalId: "mp-pre-t-pendiente" });
  });

  it("revoca sesiones activas (Dueño y Empleados), vínculos de WhatsApp y tolera fallo best-effort de MP", async () => {
    const hoy = fijarHoyAR();
    fijarTenant("t-cierre", { trialHasta: sumarDiasAR(hoy, -31), ownerEmail: "dueno@ejemplo.com" });
    fijarTenant("t-otro", { trialHasta: sumarDiasAR(hoy, 5) });

    const ahora = new Date();
    const sDueno = crearSesion({ googleSub: "dueno-t-cierre", tenantId: "t-cierre", ahora });
    const sEmp = crearSesion({ googleSub: "emp-t-cierre", tenantId: "t-cierre", ahora });
    const sOtro = crearSesion({ googleSub: "dueno-t-otro", tenantId: "t-otro", ahora });
    for (const [sub, tid, s] of [
      ["dueno-t-cierre", "t-cierre", sDueno],
      ["emp-t-cierre", "t-cierre", sEmp],
      ["dueno-t-otro", "t-otro", sOtro],
    ] as const) {
      control.sessions.set(s.registro.idHash, {
        idHash: s.registro.idHash,
        googleSub: sub,
        tenantId: tid,
        expiraAt: s.registro.expiraAt,
        expiraAbsoluta: s.registro.expiraAbsoluta,
        lastSeenAt: ahora.toISOString(),
      });
    }

    control.botLinks.set("+5491111111111", {
      tenantId: "t-cierre",
      googleSub: "dueno-t-cierre",
      estado: "verificado",
    });
    control.botLinks.set("+5492222222222", {
      tenantId: "t-otro",
      googleSub: "dueno-t-otro",
      estado: "verificado",
    });

    conTenant("t-cierre", () => {
      crearAlmacenSuscripciones().guardar("sub-t-cierre", {
        id: "sub-t-cierre",
        tenantId: "t-cierre",
        planId: "basico",
        estado: "activa",
        desde: ahora,
        hasta: null,
        planProgramado: null,
        proveedor: "mercadopago",
        proveedorRef: "mp-falla-123",
        estadoCobro: "pendiente",
        proximoCobro: null,
        fechaPrimerRechazo: null,
      });
    });

    vi.spyOn(cancelarMpMod, "cancelarPreaprobacionMercadoPago").mockRejectedValue(new Error("MP timeout"));

    const res = await postPruebaVencida(reqJob({ "X-Tenant-Id": "t-cierre" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      baja: boolean;
      mp_canceladas: string[];
      mp_pendientes: string[];
      email_encolado: boolean;
    };
    expect(body).toEqual({
      ok: true,
      baja: true,
      mp_canceladas: [],
      mp_pendientes: ["mp-falla-123"],
      email_encolado: true,
    });

    expect(control.tenants.get("t-cierre")?.estado).toBe("baja");
    expect(control.sessions.get(sDueno.registro.idHash)?.revocadaAt).toBeTruthy();
    expect(control.sessions.get(sEmp.registro.idHash)?.revocadaAt).toBeTruthy();
    expect(control.sessions.get(sOtro.registro.idHash)?.revocadaAt).toBeUndefined();

    expect(control.botLinks.get("+5491111111111")?.estado).toBe("revocado");
    expect(control.botLinks.get("+5491111111111")?.revocadoAt).toBeTruthy();
    expect(control.botLinks.get("+5492222222222")?.estado).toBe("verificado");
  });

  it("encola email de cierre informando 90 días y es compatible con el ciclo de retención de 90 días", async () => {
    const hoy = fijarHoyAR("2026-12-14T15:00:00Z");
    fijarTenant("t-ret", { trialHasta: sumarDiasAR(hoy, -31), ownerEmail: "ret@ejemplo.com" });

    const res = await postPruebaVencida(reqJob({ "X-Tenant-Id": "t-ret" }));
    expect(res.status).toBe(200);

    const outbox = conTenant("t-ret", () => [...crearAlmacenEmailOutbox().comoMapaSoloLectura().values()]);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.destinatario).toBe("ret@ejemplo.com");
    expect(outbox[0]?.texto).toContain("90 días");

    const ev = adminStore.eventosVida.find((e) => e.tenantId === "t-ret" && e.aEstado === "baja");
    expect(ev).toBeDefined();

    const tenantCerrable = {
      id: "t-ret",
      estado: "baja",
      esDemo: false,
      trialHasta: sumarDiasAR(hoy, -31),
      bajaEn: ev!.creadoEn,
    };

    const enDia89 = elegir_tenants_retencion([tenantCerrable], new Date(new Date(ev!.creadoEn).getTime() + 89 * 86_400_000));
    expect(enDia89.vencidos).toEqual([]);
    expect(enDia89.avisar.map((a) => a.id)).toEqual(["t-ret"]);

    const enDia90 = elegir_tenants_retencion([tenantCerrable], new Date(new Date(ev!.creadoEn).getTime() + 90 * 86_400_000));
    expect(enDia90.vencidos).toEqual(["t-ret"]);
  });
});
