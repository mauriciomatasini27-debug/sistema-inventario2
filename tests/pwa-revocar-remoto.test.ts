import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearTablasVacias, resetDb } from "../src/offline/db.js";
import { encolar, pendientes, resetOutbox } from "../src/offline/outbox-store.js";
import { resetMappings } from "../src/offline/id-mappings.js";
import { resetFotos } from "../src/offline/fotos.js";
import { resetFlagCompartido } from "../src/offline/dispositivo.js";
import { latido, type LatidoPost } from "../src/offline/latido.js";
import { POST as POSTRevocar } from "../src/pages/api/devices/revocar-remoto.js";
import { POST as POSTHeartbeat } from "../src/pages/api/sync/heartbeat.js";
import { POST as POSTOfflineGrants } from "../src/pages/api/sync/offline-grants.js";
import { deviceTieneGrantRevocado, guardarGrant } from "../src/lib/repos/sync.js";

function sesionDuena(sub: string, tenantId: string) {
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
  control.tenants.set(tenantId, {
    id: tenantId,
    nombreComercio: "Kiosco La Esquina",
    slug: "kiosco-la-esquina",
    estado: "activo",
    plan: "base",
    moneda: "ARS",
    ownerGoogleSub: sub,
    esDemo: false,
  });
  control.memberships.set(`m-${sub}`, {
    id: `m-${sub}`,
    tenantId,
    googleSub: sub,
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  return c;
}

function postPorRuta(): LatidoPost {
  return async (url, cuerpo) => {
    const res = (await POSTHeartbeat(
      ctx(url, { method: "POST", body: { ...cuerpo } }),
    )) as Response;
    return { status: res.status, json: (await res.json()) as unknown };
  };
}

beforeEach(async () => {
  resetStore();
  await resetDb();
  await resetOutbox();
  await resetMappings();
  await resetFotos();
  resetFlagCompartido();
});

describe("P1-8 circuito borrado remoto: revocar-remoto → heartbeat wipe → latido borra", () => {
  it("Dueño revoca y el heartbeat del device devuelve wipe:true", async () => {
    const s = sesionDuena("dueno-1", "t1");
    const rev = (await POSTRevocar(
      ctx("http://x/api/devices/revocar-remoto", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${s.idPlano}` },
        body: { tenant_id: "t1", device_code: "caja-01", motivo: "perdido" },
      }),
    )) as Response;
    expect(rev.status).toBe(200);
    expect(((await rev.json()) as { wipe: boolean }).wipe).toBe(true);

    const hb = (await POSTHeartbeat(
      ctx("http://x/api/sync/heartbeat", {
        method: "POST",
        body: { device_code: "caja-01", pendientes: 2 },
      }),
    )) as Response;
    expect(hb.status).toBe(200);
    const j = (await hb.json()) as Record<string, unknown>;
    expect(j["wipe"]).toBe(true);

    const otro = (await POSTHeartbeat(
      ctx("http://x/api/sync/heartbeat", {
        method: "POST",
        body: { device_code: "caja-02", pendientes: 0 },
      }),
    )) as Response;
    expect(((await otro.json()) as Record<string, unknown>)["wipe"]).toBe(false);
  });

  it("latido contra el heartbeat real borra el diario local tras la revocación", async () => {
    const s = sesionDuena("dueno-1", "t1");
    await crearTablasVacias();
    await encolar({ kind: "venta", resumen: "v1" });
    expect(await pendientes(1_000_000)).toHaveLength(1);

    const rev = (await POSTRevocar(
      ctx("http://x/api/devices/revocar-remoto", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${s.idPlano}` },
        body: { tenant_id: "t1", device_code: "caja-01" },
      }),
    )) as Response;
    expect(rev.status).toBe(200);

    const r = await latido({ deviceCode: "caja-01", pendientes: 1, post: postPorRuta() });
    expect(r.wipe).toBe(true);
    expect(r.borrado).toBe(true);
    expect(await pendientes(1_000_000)).toHaveLength(0);
  });

  it("revocar-remoto aísla grants por tenant y heartbeat detecta wipe aunque se limpie deviceLocks", async () => {
    const s = sesionDuena("dueno-1", "t1");
    const expiraEn = new Date(Date.now() + 72 * 3600_000).toISOString();
    control.offlineGrants.set("g-t1", {
      grantId: "g-t1",
      tokenHash: "h1",
      tenantId: "t1",
      googleSub: "dueno-1",
      deviceCode: "caja-01",
      alcance: "venta",
      expiraEn,
    });
    control.offlineGrants.set("g-otro-tenant", {
      grantId: "g-otro-tenant",
      tokenHash: "h2",
      tenantId: "t2",
      googleSub: "dueno-2",
      deviceCode: "caja-01",
      alcance: "venta",
      expiraEn,
    });

    const rev = (await POSTRevocar(
      ctx("http://x/api/devices/revocar-remoto", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${s.idPlano}` },
        body: { tenant_id: "t1", device_code: "caja-01", motivo: "baja" },
      }),
    )) as Response;
    expect(rev.status).toBe(200);
    expect(((await rev.json()) as { grants_revocados: number }).grants_revocados).toBe(1);
    expect(control.offlineGrants.get("g-t1")?.revocadoEn).toBeTruthy();
    expect(control.offlineGrants.get("g-otro-tenant")?.revocadoEn).toBeUndefined();
    expect(await deviceTieneGrantRevocado("caja-01", "t1")).toBe(true);
    expect(await deviceTieneGrantRevocado("caja-01", "t2")).toBe(false);

    control.deviceLocks.delete("caja-01");
    const hb = (await POSTHeartbeat(
      ctx("http://x/api/sync/heartbeat", {
        method: "POST",
        body: { device_code: "caja-01", pendientes: 0 },
      }),
    )) as Response;
    expect(hb.status).toBe(200);
    expect(((await hb.json()) as { wipe: boolean }).wipe).toBe(true);
  });

  it("re-enrolar con un grant activo posterior a revocadoEn levanta el wipe", async () => {
    const s = sesionDuena("dueno-1", "t1");
    const expiraEn = new Date(Date.now() + 72 * 3600_000).toISOString();
    await guardarGrant(
      {
        grantId: "g-inicial",
        tokenHash: "h1",
        tenantId: "t1",
        googleSub: "dueno-1",
        deviceCode: "caja-01",
        alcance: "venta",
        expiraEn,
        creadoEn: new Date(Date.now() - 60_000).toISOString(),
      },
      "t1",
    );

    const rev = (await POSTRevocar(
      ctx("http://x/api/devices/revocar-remoto", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${s.idPlano}` },
        body: { tenant_id: "t1", device_code: "caja-01", motivo: "perdido" },
      }),
    )) as Response;
    expect(rev.status).toBe(200);
    expect(await deviceTieneGrantRevocado("caja-01", "t1")).toBe(true);

    const revocadoEn = control.offlineGrants.get("g-inicial")?.revocadoEn;
    expect(revocadoEn).toBeTruthy();
    if (!revocadoEn) throw new Error("revocadoEn ausente");

    control.deviceLocks.set("caja-01", { bloqueado: false });
    await guardarGrant(
      {
        grantId: "g-reenrolado",
        tokenHash: "h2",
        tenantId: "t1",
        googleSub: "dueno-1",
        deviceCode: "caja-01",
        alcance: "venta",
        expiraEn,
        creadoEn: new Date(Date.parse(revocadoEn) + 1_000).toISOString(),
      },
      "t1",
    );

    expect(await deviceTieneGrantRevocado("caja-01", "t1")).toBe(false);
    const hb = (await POSTHeartbeat(
      ctx("http://x/api/sync/heartbeat", {
        method: "POST",
        body: { device_code: "caja-01", pendientes: 0 },
      }),
    )) as Response;
    expect(hb.status).toBe(200);
    expect(((await hb.json()) as { wipe: boolean }).wipe).toBe(false);
  });

  it("POST /api/sync/offline-grants bloquea device bloqueado (409), impide bypass de empleado (403) y permite re-enrolar al dueño con reauth (201)", async () => {
    const sDueno = sesionDuena("dueno-1", "t1");
    const ahora = new Date();
    const sEmp = crearSesion({ googleSub: "emp-1", tenantId: "t1", ahora });
    control.sessions.set(sEmp.registro.idHash, {
      idHash: sEmp.registro.idHash,
      googleSub: "emp-1",
      tenantId: "t1",
      expiraAt: sEmp.registro.expiraAt,
      expiraAbsoluta: sEmp.registro.expiraAbsoluta,
      lastSeenAt: ahora.toISOString(),
      reauthAt: ahora.toISOString(),
    });
    control.memberships.set("m-emp-1", {
      id: "m-emp-1",
      tenantId: "t1",
      googleSub: "emp-1",
      rol: "empleado",
      permisos: [],
      estado: "activo",
    });

    const expiraEn = new Date(Date.now() + 72 * 3600_000).toISOString();
    control.offlineGrants.set("g-rev", {
      grantId: "g-rev",
      tokenHash: "h1",
      tenantId: "t1",
      googleSub: "dueno-1",
      deviceCode: "caja-01",
      alcance: "venta",
      expiraEn,
      creadoEn: new Date(Date.now() - 60_000).toISOString(),
      revocadoEn: new Date(Date.now() - 10_000).toISOString(),
    });
    control.deviceLocks.set("caja-01", { bloqueado: true, bloqueadoEn: ahora.toISOString(), bloqueadoPor: "dueno-1" });

    const rBloq = (await POSTOfflineGrants(
      ctx("http://x/api/sync/offline-grants", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sDueno.idPlano}` },
        body: { tenant_id: "t1", device_code: "caja-01", alcance: "venta" },
      }),
    )) as Response;
    expect(rBloq.status).toBe(409);

    control.deviceLocks.set("caja-01", { bloqueado: false });
    const rEmp = (await POSTOfflineGrants(
      ctx("http://x/api/sync/offline-grants", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sEmp.idPlano}` },
        body: { tenant_id: "t1", device_code: "caja-01", alcance: "venta" },
      }),
    )) as Response;
    expect(rEmp.status).toBe(403);
    expect(await deviceTieneGrantRevocado("caja-01", "t1")).toBe(true);

    const rDueno = (await POSTOfflineGrants(
      ctx("http://x/api/sync/offline-grants", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sDueno.idPlano}` },
        body: { tenant_id: "t1", device_code: "caja-01", alcance: "venta" },
      }),
    )) as Response;
    expect(rDueno.status).toBe(201);
    expect(await deviceTieneGrantRevocado("caja-01", "t1")).toBe(false);
  });

  it("una segunda revocación tras re-enrolar vuelve a activar el wipe", async () => {
    const s = sesionDuena("dueno-1", "t1");
    const expiraEn = new Date(Date.now() + 72 * 3600_000).toISOString();
    const t0 = Date.now() - 120_000;
    control.offlineGrants.set("g-1", {
      grantId: "g-1",
      tokenHash: "h1",
      tenantId: "t1",
      googleSub: "dueno-1",
      deviceCode: "caja-01",
      alcance: "venta",
      expiraEn,
      creadoEn: new Date(t0).toISOString(),
      revocadoEn: new Date(t0 + 10_000).toISOString(),
    });
    await guardarGrant(
      {
        grantId: "g-2",
        tokenHash: "h2",
        tenantId: "t1",
        googleSub: "dueno-1",
        deviceCode: "caja-01",
        alcance: "venta",
        expiraEn,
        creadoEn: new Date(t0 + 20_000).toISOString(),
      },
      "t1",
    );
    expect(await deviceTieneGrantRevocado("caja-01", "t1")).toBe(false);

    const rev2 = (await POSTRevocar(
      ctx("http://x/api/devices/revocar-remoto", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${s.idPlano}` },
        body: { tenant_id: "t1", device_code: "caja-01", motivo: "robo" },
      }),
    )) as Response;
    expect(rev2.status).toBe(200);
    expect(await deviceTieneGrantRevocado("caja-01", "t1")).toBe(true);
  });

  it("un grant previo a la revocación o un re-enrolamiento en otro tenant no cancela el wipe", async () => {
    const expiraEn = new Date(Date.now() + 72 * 3600_000).toISOString();
    const base = Date.now() - 60_000;
    control.offlineGrants.set("g-previo", {
      grantId: "g-previo",
      tokenHash: "h1",
      tenantId: "t1",
      googleSub: "dueno-1",
      deviceCode: "caja-01",
      alcance: "venta",
      expiraEn,
      creadoEn: new Date(base).toISOString(),
    });
    control.offlineGrants.set("g-revocado", {
      grantId: "g-revocado",
      tokenHash: "h2",
      tenantId: "t1",
      googleSub: "dueno-1",
      deviceCode: "caja-01",
      alcance: "caja",
      expiraEn,
      creadoEn: new Date(base + 1_000).toISOString(),
      revocadoEn: new Date(base + 5_000).toISOString(),
    });
    control.offlineGrants.set("g-otro-tenant-nuevo", {
      grantId: "g-otro-tenant-nuevo",
      tokenHash: "h3",
      tenantId: "t2",
      googleSub: "dueno-2",
      deviceCode: "caja-01",
      alcance: "venta",
      expiraEn,
      creadoEn: new Date(base + 10_000).toISOString(),
    });

    expect(await deviceTieneGrantRevocado("caja-01", "t1")).toBe(true);
    expect(await deviceTieneGrantRevocado("caja-01", "t2")).toBe(false);
  });
});
