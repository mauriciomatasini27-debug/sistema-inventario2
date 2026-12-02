import { afterEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { COOKIE_SESION, crearSesion } from "../src/modules/auth/sesiones.js";
import { control } from "../src/lib/store.js";
import { crearHandlerForwarding, type DepsForwardingPanel } from "../src/pages/api/email/forwarding.js";

function sesionPara(googleSub: string, rol: "dueno" | "empleado", tenantId = "tenant-1"): Record<string, string> {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Comercio Test",
      slug: `comercio-${tenantId}`,
      estado: "activo",
      plan: "base",
      moneda: "ARS",
      ownerGoogleSub: "g-dueno",
      esDemo: false,
    });
  }
  control.memberships.set(`m-${tenantId}-${googleSub}`, {
    id: `m-${tenantId}-${googleSub}`,
    tenantId,
    googleSub,
    rol,
    permisos: [],
    estado: "activo",
    puedeUsarBot: true,
  });
  const ahora = new Date();
  const c = crearSesion({ googleSub, tenantId, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
  });
  return { cookie: `${COOKIE_SESION}=${c.idPlano}` };
}

function limpiarEnv(): void {
  delete process.env.INBOUND_EMAIL_DOMAIN;
  delete process.env.EMAIL_INBOUND_PEPPER;
  delete process.env.TENANT_MODE;
}

describe("API de Dirección de reenvío (/api/email/forwarding)", () => {
  afterEach(() => {
    limpiarEnv();
    control.tenants.delete("tenant-1");
    control.memberships.delete("m-tenant-1-g-dueno");
    control.memberships.delete("m-tenant-1-g-empleado");
    control.sessions.clear();
  });

  it("rechaza con 403 sin sesión y si es Empleado", async () => {
    const { GET, POST } = crearHandlerForwarding();
    expect((await GET(ctx("http://x/api/email/forwarding"))).status).toBe(403);
    expect((await POST(ctx("http://x/api/email/forwarding", { method: "POST" }))).status).toBe(403);

    const emp = sesionPara("g-empleado", "empleado");
    expect((await GET(ctx("http://x/api/email/forwarding", { headers: emp }))).status).toBe(403);
    expect((await POST(ctx("http://x/api/email/forwarding", { method: "POST", headers: emp }))).status).toBe(403);
  });

  it("falla cerrado con 503 en POST si falta INBOUND_EMAIL_DOMAIN o EMAIL_INBOUND_PEPPER", async () => {
    limpiarEnv();
    process.env.TENANT_MODE = "multi";
    const { POST } = crearHandlerForwarding();
    const dueno = sesionPara("g-dueno", "dueno");
    const r = await POST(ctx("http://x/api/email/forwarding", { method: "POST", headers: dueno }));
    expect(r.status).toBe(503);
  });

  it("Dueño puede generar o rotar su Dirección de reenvío y consultar estado + código vigente", async () => {
    process.env.TENANT_MODE = "multi";
    process.env.INBOUND_EMAIL_DOMAIN = "facturas.miapp.test";
    process.env.EMAIL_INBOUND_PEPPER = "pepper-test";
    const expira = new Date("2026-12-02T19:15:00Z");
    const alerta = new Date("2026-12-02T18:50:00Z");

    const consumidos: string[] = [];
    const deps: DepsForwardingPanel = {
      leerEstado: async () => ({ activa: true, alertaRateLimitAt: alerta }),
      leerCodigoVigente: async () => ({ id: "c1", codigo: "48291034", expiraAt: expira }),
      rotarDireccion: async ({ dominio }) => ({
        direccion: `servicios+abcdef123456@${dominio}`,
        routeId: "route-1",
      }),
      consumirCodigo: async (_tenantId, id) => {
        consumidos.push(id);
        return true;
      },
    };
    const { GET, POST, PATCH } = crearHandlerForwarding(deps);
    const dueno = sesionPara("g-dueno", "dueno");

    const postResp = await POST(ctx("http://x/api/email/forwarding", { method: "POST", headers: dueno }));
    expect(postResp.status).toBe(201);
    expect(await postResp.json()).toEqual({
      ok: true,
      activa: true,
      direccion: "servicios+abcdef123456@facturas.miapp.test",
    });

    const getResp = await GET(ctx("http://x/api/email/forwarding", { headers: dueno }));
    expect(getResp.status).toBe(200);
    expect(await getResp.json()).toEqual({
      activa: true,
      alerta_rate_limit_at: alerta.toISOString(),
      codigo_verificacion: { id: "c1", codigo: "48291034", expira_at: expira.toISOString() },
    });

    const patchResp = await PATCH(
      ctx("http://x/api/email/forwarding", { method: "PATCH", headers: dueno, body: { codigo_id: "c1" } }),
    );
    expect(patchResp.status).toBe(200);
    expect(consumidos).toEqual(["c1"]);
  });
});
