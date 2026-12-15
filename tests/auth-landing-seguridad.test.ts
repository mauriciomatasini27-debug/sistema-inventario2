import { describe, expect, it, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { conModoTenant } from "../src/lib/tenant.js";
import { crearSesion, sha256Hex } from "../src/modules/auth/sesiones.js";
import { GET as getLogin } from "../src/pages/api/auth/login.js";
import { GET as getHaciaGoogle } from "../src/pages/api/auth/hacia-google.js";
import { POST as postLogout } from "../src/pages/api/auth/logout.js";
import { POST as postCambiarUsuario } from "../src/pages/api/auth/cambiar-usuario.js";
vi.mock("astro:middleware", () => ({
  defineMiddleware: <T>(fn: T) => fn,
}));

const { onRequest } = await import("../src/middleware.js");

let revocacionesCompletadas: string[] = [];
let retrasoRevocacionMs = 0;
let revocacionDbOk = true;

vi.mock("../src/lib/control-db.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/lib/control-db.js")>();
  return {
    ...mod,
    revocarSesionDb: async (idHash: string, _motivo: string) => {
      if (retrasoRevocacionMs > 0) {
        await new Promise((r) => setTimeout(r, retrasoRevocacionMs));
      }
      revocacionesCompletadas.push(idHash);
      return revocacionDbOk;
    },
  };
});

function setCookies(r: Response): string[] {
  const h = r.headers as Headers & { getSetCookie?: () => string[] };
  return typeof h.getSetCookie === "function" ? h.getSetCookie() : [];
}

function jarDeCookies(cookies: string[]): string {
  return cookies
    .map((c) => c.split(";")[0]!.trim())
    .filter(Boolean)
    .join("; ");
}

async function destinoGoogleDesdeLogin(path: string): Promise<URL> {
  const rLogin = await getLogin(ctx(`https://modoops.com.ar${path}`));
  expect(rLogin.status).toBe(302);
  const hopPath = rLogin.headers.get("Location") ?? "";
  expect(hopPath).toContain("/api/auth/hacia-google");
  const jar = jarDeCookies(setCookies(rLogin));
  const rHop = await getHaciaGoogle(
    ctx(`https://modoops.com.ar${hopPath}`, { headers: { cookie: jar } }),
  );
  expect(rHop.status).toBe(302);
  return new URL(rHop.headers.get("Location") ?? "");
}

async function correrMiddleware(urlStr: string, cookie?: string): Promise<{ res: Response; pasoNext: boolean }> {
  let pasoNext = false;
  const res = (await onRequest(
    ctx(urlStr, cookie ? { headers: { cookie } } : undefined),
    async () => {
      pasoNext = true;
      return new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html" } });
    },
  )) as Response;
  return { res, pasoNext };
}

beforeEach(() => {
  resetStore();
  revocacionesCompletadas = [];
  retrasoRevocacionMs = 0;
  revocacionDbOk = true;
  delete process.env.CONTROL_DATABASE_URL;
  process.env.GOOGLE_LOGIN_CLIENT_ID = "login-client";
  process.env.GOOGLE_LOGIN_CLIENT_SECRET = "shh";
  process.env.GOOGLE_LOGIN_REDIRECT = "https://modoops.com.ar/api/auth/callback";
});

describe("Seguridad de ingreso desde landing y cierre de sesión", () => {
  it("todos los puntos de login desde landing fuerzan prompt=select_account en Google", async () => {
    for (const path of [
      "/api/auth/login?next=/panel",
      "/api/auth/login?next=/admin",
      "/api/auth/login?next=%2Falta%3Fplan%3Dbasico",
      "/api/auth/login?next=%2Falta%3Fplan%3Dplus",
      "/api/auth/login",
    ]) {
      const googleUrl = await destinoGoogleDesdeLogin(path);
      expect(googleUrl.origin).toBe("https://accounts.google.com");
      expect(googleUrl.searchParams.get("prompt")).toBe("select_account");
    }
  });

  it("ignora valores arbitrarios de prompt y mantiene select_account", async () => {
    for (const raw of ["none", "consent", "login"]) {
      const googleUrl = await destinoGoogleDesdeLogin(`/api/auth/login?next=/panel&prompt=${raw}`);
      expect(googleUrl.searchParams.get("prompt")).toBe("select_account");
    }
  });

  it("en modo aislado (shared/multi), rutas operativas sin sesión redirigen a login con no-store", async () => {
    for (const ruta of ["/panel", "/panel/caja", "/panel/productos", "/venta", "/alta/estado"]) {
      const { res, pasoNext } = await conModoTenant(
        { multi: false, shared: true, tenantPorDefecto: "slice0" },
        () => correrMiddleware(`https://modoops.com.ar${ruta}`),
      );
      expect(pasoNext, `ruta ${ruta} no debe renderizar sin sesión`).toBe(false);
      expect(res.status, `ruta ${ruta} debe redirigir`).toBe(302);
      expect(res.headers.get("Location")).toMatch(/^\/api\/auth\/login\?next=/);
      expect(res.headers.get("Cache-Control")).toContain("no-store");
    }
  });

  it("en modo aislado con sesión válida (Dueño y Empleado), /panel pasa y responde con Cache-Control no-store", async () => {
    const ahora = new Date();
    control.tenants.set("t-1", {
      id: "t-1",
      slug: "kiosco",
      nombreComercio: "Kiosco",
      plan: "basico",
      moneda: "ARS",
      estado: "activo",
      ownerGoogleSub: "sub-mauri",
      esDemo: false,
    });

    for (const { sub, rol } of [
      { sub: "sub-mauri", rol: "dueno" as const },
      { sub: "sub-emp", rol: "empleado" as const },
    ]) {
      const c = crearSesion({ googleSub: sub, tenantId: "t-1", ahora });
      control.sessions.set(c.registro.idHash, {
        idHash: c.registro.idHash,
        googleSub: sub,
        tenantId: "t-1",
        expiraAt: c.registro.expiraAt,
        expiraAbsoluta: c.registro.expiraAbsoluta,
        lastSeenAt: ahora.toISOString(),
        reauthAt: ahora.toISOString(),
      });
      control.memberships.set(`m-${rol}`, {
        id: `m-${rol}`,
        tenantId: "t-1",
        googleSub: sub,
        rol,
        permisos: [],
        estado: "activo",
        puedeUsarBot: true,
      });

      const { res, pasoNext } = await conModoTenant(
        { multi: false, shared: true, tenantPorDefecto: "slice0" },
        () => correrMiddleware("https://modoops.com.ar/panel", `__Host-sesion=${c.idPlano}`),
      );
      expect(pasoNext, `rol ${rol}`).toBe(true);
      expect(res.status, `rol ${rol}`).toBe(200);
      expect(res.headers.get("Cache-Control"), `rol ${rol}`).toContain("no-store");
    }
  });

  it("POST /api/auth/logout espera la revocación en DB antes de responder incluso sin sesión en memoria", async () => {
    retrasoRevocacionMs = 25;
    const tokenPlano = "a".repeat(64);
    const idHash = sha256Hex(tokenPlano);

    const res = (await postLogout(
      ctx("https://modoops.com.ar/api/auth/logout", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${tokenPlano}` },
      }),
    )) as Response;

    expect(res.status).toBe(200);
    expect(revocacionesCompletadas).toContain(idHash);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("Set-Cookie") ?? "").toContain("Max-Age=0");
  });

  it("POST /api/auth/cambiar-usuario espera la revocación en DB y responde con Cache-Control no-store", async () => {
    retrasoRevocacionMs = 25;
    const ahora = new Date();
    const c = crearSesion({ googleSub: "sub-cambio", tenantId: "t-1", ahora });
    control.sessions.set(c.registro.idHash, {
      idHash: c.registro.idHash,
      googleSub: "sub-cambio",
      tenantId: "t-1",
      expiraAt: c.registro.expiraAt,
      expiraAbsoluta: c.registro.expiraAbsoluta,
      lastSeenAt: ahora.toISOString(),
      reauthAt: ahora.toISOString(),
    });

    const res = (await postCambiarUsuario(
      ctx("https://modoops.com.ar/api/auth/cambiar-usuario", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${c.idPlano}` },
      }),
    )) as Response;

    expect(res.status).toBe(200);
    expect(revocacionesCompletadas).toContain(c.registro.idHash);
    expect(control.sessions.get(c.registro.idHash)?.revocadaAt).toBeTruthy();
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("Set-Cookie") ?? "").toContain("Max-Age=0");
  });

  it("si la base falla al revocar sesión, logout y cambiar-usuario revocan en memoria y borran cookie sin romper", async () => {
    revocacionDbOk = false;
    const ahora = new Date();

    const sLogout = crearSesion({ googleSub: "sub-fail-1", tenantId: "t-1", ahora });
    control.sessions.set(sLogout.registro.idHash, {
      idHash: sLogout.registro.idHash,
      googleSub: "sub-fail-1",
      tenantId: "t-1",
      expiraAt: sLogout.registro.expiraAt,
      expiraAbsoluta: sLogout.registro.expiraAbsoluta,
      lastSeenAt: ahora.toISOString(),
      reauthAt: ahora.toISOString(),
    });
    const rLogout = (await postLogout(
      ctx("https://modoops.com.ar/api/auth/logout", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sLogout.idPlano}` },
      }),
    )) as Response;
    expect(rLogout.status).toBe(200);
    expect(revocacionesCompletadas).toContain(sLogout.registro.idHash);
    expect(control.sessions.get(sLogout.registro.idHash)?.revocadaAt).toBeTruthy();
    expect(rLogout.headers.get("Cache-Control")).toContain("no-store");
    expect(rLogout.headers.get("Set-Cookie") ?? "").toContain("Max-Age=0");

    const sCambio = crearSesion({ googleSub: "sub-fail-2", tenantId: "t-1", ahora });
    control.sessions.set(sCambio.registro.idHash, {
      idHash: sCambio.registro.idHash,
      googleSub: "sub-fail-2",
      tenantId: "t-1",
      expiraAt: sCambio.registro.expiraAt,
      expiraAbsoluta: sCambio.registro.expiraAbsoluta,
      lastSeenAt: ahora.toISOString(),
      reauthAt: ahora.toISOString(),
    });
    const rCambio = (await postCambiarUsuario(
      ctx("https://modoops.com.ar/api/auth/cambiar-usuario", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sCambio.idPlano}` },
      }),
    )) as Response;
    expect(rCambio.status).toBe(200);
    expect(revocacionesCompletadas).toContain(sCambio.registro.idHash);
    expect(control.sessions.get(sCambio.registro.idHash)?.revocadaAt).toBeTruthy();
    expect(rCambio.headers.get("Cache-Control")).toContain("no-store");
    expect(rCambio.headers.get("Set-Cookie") ?? "").toContain("Max-Age=0");
  });

  it("botones de auth/alta en la landing deshabilitan prefetch de Astro", () => {
    const header = readFileSync(resolve("src/components/ui/SiteHeader.astro"), "utf8");
    const planes = readFileSync(resolve("src/components/sections/Planes.astro"), "utf8");
    expect(header).toContain('data-astro-prefetch="false"');
    expect(planes).toContain('data-astro-prefetch="false"');
  });
});
