import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { actualizarProspectoBot, registrarOActualizarProspecto } from "../src/lib/repos/prospectos.js";
import { hashToken } from "../src/modules/tenants/invitaciones.js";
import { provisionarProspectoPorPreapproval } from "../src/modules/ventas/provision-prospecto.js";
import { GET as getLogin } from "../src/pages/api/auth/login.js";
import { GET as getHaciaGoogle } from "../src/pages/api/auth/hacia-google.js";
import { GET as getCallback } from "../src/pages/api/auth/callback.js";
import { POST as postWhatsappWebhook } from "../src/pages/api/whatsapp/webhook.js";

const oidcEstado = {
  sub: "google-sub-dueno-1",
  email: "dueno@elsol.com",
  emailVerificado: true,
  nombre: "Dueño El Sol",
  fallarVerify: false,
};

vi.mock("../src/modules/auth/oidc.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/modules/auth/oidc.js")>();
  return {
    ...mod,
    intercambiarCodigo: async () => ({ idToken: "fake-id-token" }),
    verificarIdToken: async () => {
      if (oidcEstado.fallarVerify) throw new Error("OIDC provider error");
      return {
        sub: oidcEstado.sub,
        email: oidcEstado.email,
        emailVerificado: oidcEstado.emailVerificado,
        nombre: oidcEstado.nombre,
      };
    },
  };
});

function getSetCookies(res: Response): string[] {
  return (res.headers as Headers & { getSetCookie: () => string[] }).getSetCookie();
}

async function ejecutarOAuthConLink(linkActivacion: string, accept = "text/html") {
  const token = new URL(linkActivacion).searchParams.get("invitation_token") ?? "";
  const rLogin = await getLogin(ctx(`http://x/api/auth/login?invitation_token=${encodeURIComponent(token)}`));
  const jar = getSetCookies(rLogin)
    .map((c) => c.split(";")[0])
    .join("; ");
  await getHaciaGoogle(ctx("http://x/api/auth/hacia-google", { headers: { cookie: jar } }));
  const state = decodeURIComponent(jar.match(/__Host-oauth-state=([^;]+)/)?.[1] ?? "");
  const rCb = await getCallback(
    ctx(`http://x/api/auth/callback?code=CODE&state=${encodeURIComponent(state)}`, {
      headers: { cookie: jar, accept },
    }),
  );
  return { token, rLogin, rCb };
}

async function crearProspecto(
  telefonoE164: string,
  patch: Parameters<typeof actualizarProspectoBot>[0]["patch"],
  ahoraMs?: number,
) {
  await registrarOActualizarProspecto({ telefonoE164, ...(ahoraMs !== undefined ? { ahoraMs } : {}) });
  const prospecto = await actualizarProspectoBot({
    telefonoE164,
    patch,
    ...(ahoraMs !== undefined ? { ahoraMs } : {}),
  });
  if (!prospecto) throw new Error(`No se pudo crear prospecto ${telefonoE164}`);
  return prospecto;
}

describe("06: Reclamo de Tenant mediante Enlace de activación y Google OAuth", () => {
  beforeEach(() => {
    resetStore();
    olvidarPlanesEnMemoria();
    oidcEstado.sub = "google-sub-dueno-1";
    oidcEstado.email = "dueno@elsol.com";
    oidcEstado.emailVerificado = true;
    oidcEstado.nombre = "Dueño El Sol";
    oidcEstado.fallarVerify = false;
    process.env.GOOGLE_LOGIN_CLIENT_ID = "client-id-test";
    process.env.GOOGLE_LOGIN_CLIENT_SECRET = "client-secret-test";
    process.env.GOOGLE_LOGIN_REDIRECT = "http://x/api/auth/callback";
    delete process.env.ADMIN_ALLOWLIST_SUBS;
    delete process.env.CONTROL_DATABASE_URL;
    delete process.env.TENANT_MODE;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reclama el Tenant como Dueño, aterriza en /panel y pre-vincula telefonoE164 en whatsapp_identities", async () => {
    const prospecto = await crearProspecto("+5491155551234", {
      nombre: "Kiosco El Sol",
      rubro: "kiosco",
      planElegido: "plus",
      email: "dueno@elsol.com",
    });
    const prov = await provisionarProspectoPorPreapproval({
      prospecto,
      preapprovalId: "pre-reclamo-1",
      planId: "plus",
      origenUrl: "https://modoops.com.ar",
    });

    const { token, rCb } = await ejecutarOAuthConLink(prov.linkActivacion);

    expect(rCb.status).toBe(302);
    expect(rCb.headers.get("Location")).toBe("/panel");
    const setCookies = getSetCookies(rCb);
    expect(setCookies.some((c) => c.startsWith("__Host-sesion=") && !c.includes("Max-Age=0"))).toBe(true);

    const tenant = control.tenants.get(prov.tenantId);
    expect(tenant?.ownerGoogleSub).toBe("google-sub-dueno-1");

    const mem = [...control.memberships.values()].find(
      (m) => m.tenantId === prov.tenantId && m.googleSub === "google-sub-dueno-1",
    );
    expect(mem).toMatchObject({ rol: "dueno", estado: "activo" });

    const inv = control.invitations.get(hashToken(token));
    expect(inv?.estado).toBe("aceptada");
    expect(inv?.aceptadaPor).toBe("google-sub-dueno-1");

    const linkWa = control.botLinks.get("+5491155551234");
    expect(linkWa).toEqual({
      tenantId: prov.tenantId,
      googleSub: "google-sub-dueno-1",
      estado: "verificado",
    });

    // El teléfono pre-vinculado ya opera en el bot sin enviar VINCULAR ni caer al bot de ventas
    process.env.WHATSAPP_APP_SECRET = "wa-secret-reclamo-06";
    const rawWa = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid-post-reclamo-1",
                    from: "5491155551234",
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: { body: "stock yerba" },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const firmaWa = `sha256=${createHmac("sha256", "wa-secret-reclamo-06").update(rawWa).digest("hex")}`;
    const resWa = await postWhatsappWebhook(
      ctx("http://x/api/whatsapp/webhook", {
        method: "POST",
        headers: { "x-hub-signature-256": firmaWa, "content-type": "application/json" },
        body: rawWa,
      }),
    );
    expect(resWa.status).toBe(200);
    const bodyWa = (await resWa.json()) as { accion?: string };
    expect(bodyWa.accion).not.toBe("bot_ventas");
    expect(bodyWa.accion).not.toBe("no_vinculado");
  });

  it("rechaza el reuso del Enlace de activación (propio y de otro usuario) sin filtrar datos del comercio", async () => {
    const prospecto = await crearProspecto("+5491155551234", {
      nombre: "Ferretería Secreta",
      rubro: "ferreteria",
      planElegido: "basico",
      email: "dueno@elsol.com",
    });
    const prov = await provisionarProspectoPorPreapproval({
      prospecto,
      preapprovalId: "pre-reuso-1",
      planId: "basico",
      origenUrl: "https://modoops.com.ar",
    });

    const primero = await ejecutarOAuthConLink(prov.linkActivacion);
    expect(primero.rCb.status).toBe(302);
    expect(primero.rCb.headers.get("Location")).toBe("/panel");
    const sesionesAntes = control.sessions.size;

    // Segundo intento del mismo usuario (HTML)
    const segundoPropio = await ejecutarOAuthConLink(prov.linkActivacion, "text/html");
    expect(segundoPropio.rCb.status).toBe(302);
    const locPropio = segundoPropio.rCb.headers.get("Location") ?? "";
    expect(locPropio).toMatch(/^\/\?ingreso=error&mensaje=/);
    expect(locPropio).not.toContain("Ferreter");
    expect(locPropio).not.toContain(prov.tenantId);
    expect(control.sessions.size).toBe(sesionesAntes);

    // Segundo intento de otro usuario (JSON)
    oidcEstado.sub = "google-sub-atacante";
    oidcEstado.email = "atacante@otro.com";
    const segundoAjeno = await ejecutarOAuthConLink(prov.linkActivacion, "application/json");
    expect(segundoAjeno.rCb.status).toBe(410);
    const bodyAjeno = (await segundoAjeno.rCb.json()) as { error: string };
    expect(bodyAjeno.error).toBeTruthy();
    expect(bodyAjeno.error).not.toContain("Ferreter");
    expect(bodyAjeno.error).not.toContain(prov.tenantId);
    expect(control.tenants.get(prov.tenantId)?.ownerGoogleSub).toBe("google-sub-dueno-1");
    expect(control.sessions.size).toBe(sesionesAntes);
  });

  it("rechaza un enlace inválido o vencido sin crear sesión ni filtrar datos", async () => {
    const invalido = await ejecutarOAuthConLink(
      "https://modoops.com.ar/api/auth/login?invitation_token=token-inventado-123",
      "application/json",
    );
    expect(invalido.rCb.status).toBe(403);
    const bodyInv = (await invalido.rCb.json()) as { error: string };
    expect(bodyInv.error).toBeTruthy();
    expect(control.sessions.size).toBe(0);

    const ahoraMs = Date.parse("2026-12-01T12:00:00.000Z");
    vi.useFakeTimers({ now: ahoraMs });
    const prospecto = await crearProspecto(
      "+5491155559999",
      { nombre: "Panadería Norte", email: "dueno@elsol.com" },
      ahoraMs,
    );
    const prov = await provisionarProspectoPorPreapproval({
      prospecto,
      preapprovalId: "pre-vencido-1",
      planId: "basico",
      origenUrl: "https://modoops.com.ar",
      ahora: new Date(ahoraMs),
    });

    // Avanzar 8 días (vigencia = 7 días)
    vi.setSystemTime(ahoraMs + 8 * 24 * 3600 * 1000);
    const vencido = await ejecutarOAuthConLink(prov.linkActivacion, "application/json");
    expect(vencido.rCb.status).toBe(410);
    const bodyVen = (await vencido.rCb.json()) as { error: string };
    expect(bodyVen.error).toBeTruthy();
    expect(bodyVen.error).not.toContain("Panader");
    expect(bodyVen.error).not.toContain(prov.tenantId);
    expect(control.sessions.size).toBe(0);
    expect(control.tenants.get(prov.tenantId)?.ownerGoogleSub).toMatch(/^pendiente:/);
  });

  it("rechaza el reclamo de un comercio ya reclamado y mantiene aislamiento entre comercios", async () => {
    const pA = await crearProspecto("+5491155551111", {
      nombre: "Comercio Alfa",
      email: "dueno@elsol.com",
    });
    const provA = await provisionarProspectoPorPreapproval({
      prospecto: pA,
      preapprovalId: "pre-alfa",
      planId: "plus",
      origenUrl: "https://modoops.com.ar",
    });

    const pB = await crearProspecto("+5491155552222", {
      nombre: "Comercio Beta",
      email: "beta@otro.com",
    });
    const provB = await provisionarProspectoPorPreapproval({
      prospecto: pB,
      preapprovalId: "pre-beta",
      planId: "plus",
      origenUrl: "https://modoops.com.ar",
    });

    // Reclama Comercio Alfa
    const reclamoA = await ejecutarOAuthConLink(provA.linkActivacion);
    expect(reclamoA.rCb.status).toBe(302);
    expect(reclamoA.rCb.headers.get("Location")).toBe("/panel");

    // Aislamiento: Comercio Beta sigue pendiente y su teléfono no fue vinculado a Alfa
    expect(control.tenants.get(provB.tenantId)?.ownerGoogleSub).toBe("pendiente:beta@otro.com");
    expect(control.botLinks.get("+5491155552222")).toBeUndefined();
    expect(
      [...control.memberships.values()].some(
        (m) => m.tenantId === provB.tenantId && m.googleSub === "google-sub-dueno-1",
      ),
    ).toBe(false);

    // Simular una segunda invitación pendiente para Comercio Alfa ya reclamado
    control.invitations.set(hashToken("segundo-token-alfa"), {
      tokenHash: hashToken("segundo-token-alfa"),
      tenantId: provA.tenantId,
      email: "otro@elsol.com",
      rol: "dueno",
      permisos: [],
      estado: "pendiente",
      expiraAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
    });
    oidcEstado.sub = "google-sub-segundo";
    oidcEstado.email = "otro@elsol.com";
    const intentoReclamado = await ejecutarOAuthConLink(
      "https://modoops.com.ar/api/auth/login?invitation_token=segundo-token-alfa",
      "application/json",
    );
    expect(intentoReclamado.rCb.status).toBe(409);
    const bodyRec = (await intentoReclamado.rCb.json()) as { error: string };
    expect(bodyRec.error).not.toContain("Comercio Alfa");
    expect(bodyRec.error).not.toContain(provA.tenantId);
    expect(control.tenants.get(provA.tenantId)?.ownerGoogleSub).toBe("google-sub-dueno-1");
  });

  it("permite invitación de empleado en comercio ya reclamado sin pre-vincular botLinks y rechaza si falla OIDC", async () => {
    const prospecto = await crearProspecto("+5491155553333", {
      nombre: "Kiosco Empleado",
      email: "dueno@elsol.com",
    });
    const prov = await provisionarProspectoPorPreapproval({
      prospecto,
      preapprovalId: "pre-emp-1",
      planId: "plus",
      origenUrl: "https://modoops.com.ar",
    });

    // Fallo de proveedor OIDC: no consume el enlace ni crea sesión
    oidcEstado.fallarVerify = true;
    const falloOidc = await ejecutarOAuthConLink(prov.linkActivacion, "application/json");
    expect(falloOidc.rCb.status).toBe(403);
    expect(control.sessions.size).toBe(0);
    expect(control.tenants.get(prov.tenantId)?.ownerGoogleSub).toMatch(/^pendiente:/);

    // Reintento exitoso del Dueño
    oidcEstado.fallarVerify = false;
    const okDueno = await ejecutarOAuthConLink(prov.linkActivacion);
    expect(okDueno.rCb.status).toBe(302);
    expect(okDueno.rCb.headers.get("Location")).toBe("/panel");

    // Invitación de empleado en comercio ya reclamado: acepta rol empleado sin pre-vincular botLinks
    const tokenEmp = "token-empleado-1";
    control.invitations.set(hashToken(tokenEmp), {
      tokenHash: hashToken(tokenEmp),
      tenantId: prov.tenantId,
      email: "empleado@elsol.com",
      rol: "empleado",
      permisos: ["ventas:cobrar"],
      estado: "pendiente",
      expiraAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
      telefonoE164: "+5491155554444",
    });
    oidcEstado.sub = "google-sub-empleado";
    oidcEstado.email = "empleado@elsol.com";
    const okEmp = await ejecutarOAuthConLink(
      `https://modoops.com.ar/api/auth/login?invitation_token=${tokenEmp}`,
    );
    expect(okEmp.rCb.status).toBe(302);
    expect(okEmp.rCb.headers.get("Location")).toBe("/panel");
    expect(control.botLinks.get("+5491155554444")).toBeUndefined();
    const memEmp = [...control.memberships.values()].find(
      (m) => m.tenantId === prov.tenantId && m.googleSub === "google-sub-empleado",
    );
    expect(memEmp).toMatchObject({ rol: "empleado", estado: "activo" });
  });
});
