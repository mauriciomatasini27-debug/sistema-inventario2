import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { resetAdmin } from "../src/lib/admin-store.js";
import { resolverSesion } from "../src/lib/control.js";
import { POST as postControlApp } from "../src/pages/api/dev/control-app.js";
import { GET as getAdminTenants } from "../src/pages/api/admin/tenants.js";

describe("ADMIN-E2E-360-AUTH: login admin en /api/dev/control-app", () => {
  const prevDev = process.env.CONTROL_APP_DEV;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAllow = process.env.ADMIN_ALLOWLIST_SUBS;
  const prevControlDb = process.env.CONTROL_DATABASE_URL;

  beforeEach(() => {
    resetStore();
    resetAdmin();
    process.env.CONTROL_APP_DEV = "1";
    process.env.NODE_ENV = "test";
    delete process.env.CONTROL_DATABASE_URL;
  });

  afterEach(() => {
    if (prevDev === undefined) delete process.env.CONTROL_APP_DEV;
    else process.env.CONTROL_APP_DEV = prevDev;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevAllow === undefined) delete process.env.ADMIN_ALLOWLIST_SUBS;
    else process.env.ADMIN_ALLOWLIST_SUBS = prevAllow;
    if (prevControlDb === undefined) delete process.env.CONTROL_DATABASE_URL;
    else process.env.CONTROL_DATABASE_URL = prevControlDb;
  });

  it("responde 404 si CONTROL_APP_DEV está apagado o en producción", async () => {
    process.env.ADMIN_ALLOWLIST_SUBS = "admin-e2e-sub";
    delete process.env.CONTROL_APP_DEV;
    const rApagado = (await postControlApp(
      ctx("http://localhost/api/dev/control-app", { method: "POST", body: { accion: "login", rol: "admin" } }),
    )) as Response;
    expect(rApagado.status).toBe(404);

    process.env.CONTROL_APP_DEV = "1";
    process.env.NODE_ENV = "production";
    const rProd = (await postControlApp(
      ctx("http://localhost/api/dev/control-app", { method: "POST", body: { accion: "login", rol: "admin" } }),
    )) as Response;
    expect(rProd.status).toBe(404);
  });

  it("responde 409 si ADMIN_ALLOWLIST_SUBS está vacía o tiene más de 1 sub", async () => {
    delete process.env.ADMIN_ALLOWLIST_SUBS;
    const rVacia = (await postControlApp(
      ctx("http://localhost/api/dev/control-app", { method: "POST", body: { accion: "login", rol: "admin" } }),
    )) as Response;
    expect(rVacia.status).toBe(409);
    process.env.ADMIN_ALLOWLIST_SUBS = "sub-1,sub-2";
    const rDos = (await postControlApp(
      ctx("http://localhost/api/dev/control-app", { method: "POST", body: { accion: "login", rol: "admin" } }),
    )) as Response;
    expect(rDos.status).toBe(409);
  });

  it("emite sesión admin válida con reauth fresco y habilita GET /api/admin/tenants", async () => {
    process.env.ADMIN_ALLOWLIST_SUBS = "admin-e2e-sub";
    const rSeed = (await postControlApp(
      ctx("http://localhost/api/dev/control-app", { method: "POST", body: { accion: "seed", flota: true } }),
    )) as Response;
    expect(rSeed.status).toBe(200);

    const r = (await postControlApp(
      ctx("http://localhost/api/dev/control-app", { method: "POST", body: { accion: "login", rol: "admin" } }),
    )) as Response;
    expect(r.status).toBe(200);
    const setCookie = r.headers.get("set-cookie") ?? "";
    const cookiePar = setCookie.split(";")[0] ?? "";
    expect(cookiePar.startsWith("__Host-sesion=")).toBe(true);
    const ses = resolverSesion(new Request("http://localhost/admin", { headers: { cookie: cookiePar } }));
    expect(ses?.googleSub).toBe("admin-e2e-sub");
    expect(ses?.sesion.reauthAt).toBeTruthy();

    const rTenants = (await getAdminTenants(
      ctx("http://localhost/api/admin/tenants", { headers: { cookie: cookiePar } }),
    )) as Response;
    expect(rTenants.status).toBe(200);
    const data = (await rTenants.json()) as { tenants?: unknown[] };
    expect(Array.isArray(data.tenants) && data.tenants.length >= 4).toBe(true);
  });
});
