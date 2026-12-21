import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { ctx } from "./helpers/ctx.js";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import {
  descifrarRefreshTokenGmail,
  descifrarRefreshTokenPhotos,
  guardarConexionGmail,
  leerSaludConexionGmail,
  leerSaludConexionPhotos,
} from "../src/lib/repos/google-conexiones.js";
import {
  CONSENTIMIENTO_GOOGLE_VERSION,
  CONSENTIMIENTO_PHOTOS_VERSION,
  extraerCookie,
} from "../src/modules/integraciones/google-oauth.js";
import { kms_integraciones_desde_env } from "../src/modules/fiscal/kms.js";
import { POST as postStart } from "../src/pages/api/integrations/start.js";
import { GET as getCallback } from "../src/pages/api/integrations/callback.js";
import { POST as postDisconnect } from "../src/pages/api/integrations/disconnect.js";

const URL_A = process.env.PG_TEST_URL_A;
const hayPG = Boolean(URL_A);

describe.skipIf(!hayPG)("rutas de integración Google", () => {
  const tenantId = randomUUID();
  const googleSub = "g-rutas-integracion";
  const clientId = "cliente-integracion";
  const secretoKms = Buffer.alloc(32, 9).toString("base64");
  let sql: ReturnType<typeof postgres> | null = null;
  let plano = "";
  let stateCookie = "";
  let stateQuery = "";
  let nonce = "";
  let fetchOriginal: typeof fetch;

  beforeAll(async () => {
    const url = await asegurarBasePrivada("google_rutas_integracion", URL_A!);
    process.env.TENANT_DATABASE_URL = url;
    // disconnect descarta jobs de ingesta en control: la base privada tiene
    // también el esquema de control.
    process.env.CONTROL_DATABASE_URL = url;
    process.env.DEFAULT_TENANT_ID = tenantId;
    delete process.env.TENANT_MODE;
    process.env.GOOGLE_INTEGRATIONS_CLIENT_ID = clientId;
    process.env.GOOGLE_INTEGRATIONS_CLIENT_SECRET = "secreto-integracion";
    process.env.GOOGLE_INTEGRATIONS_REDIRECT =
      "http://localhost:4321/api/integrations/callback";
    process.env.INTEGRATIONS_STATE_SECRET = "state-secreto-de-test";
    process.env.GOOGLE_INTEGRATIONS_MODO = "verificada";
    process.env.INTEGRATIONS_KMS_KEY_B64 = secretoKms;
    process.env.INTEGRATIONS_KMS_KEY_ID = "kms-integracion-test";
    // Hueco 4 (GGL-P0-HUECOS): guardarConexionGmail calcula el HMAC de la
    // casilla para el 409 anticipado al conectar.
    process.env.GMAIL_ROUTE_PEPPER = "pepper-rutas-test";

    sql = postgres(url, { max: 1 });
    await sql`
      insert into users (google_sub, email, email_verificado, estado)
      values (${googleSub}, 'rutas@ejemplo.com', true, 'activo')
      on conflict (google_sub) do nothing
    `;
    await sql`
      insert into tenants (id, nombre_comercio, slug, plan, estado, owner_google_sub)
      values (
        ${tenantId},
        'Integraciones',
        ${`integraciones-${randomUUID().slice(0, 8)}`}, 'basico',
        'activo',
        ${googleSub}
      )
    `;

    resetStore();
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Integraciones",
      slug: "integraciones",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: googleSub,
      esDemo: false,
    });
    control.memberships.set("m-integ", {
      id: "m-integ",
      tenantId,
      googleSub,
      rol: "dueno",
      permisos: [],
      estado: "activo",
    });
    const sesion = crearSesion({ googleSub, tenantId });
    plano = sesion.idPlano;
    control.sessions.set(sesion.registro.idHash, {
      idHash: sesion.registro.idHash,
      googleSub,
      tenantId,
      expiraAt: sesion.registro.expiraAt,
      expiraAbsoluta: sesion.registro.expiraAbsoluta,
      lastSeenAt: new Date().toISOString(),
    });

    fetchOriginal = globalThis.fetch;
  });

  afterAll(async () => {
    globalThis.fetch = fetchOriginal;
    await sql?.end();
    delete process.env.TENANT_DATABASE_URL;
    delete process.env.CONTROL_DATABASE_URL;
    delete process.env.DEFAULT_TENANT_ID;
    delete process.env.GOOGLE_INTEGRATIONS_CLIENT_ID;
    delete process.env.GOOGLE_INTEGRATIONS_CLIENT_SECRET;
    delete process.env.GOOGLE_INTEGRATIONS_REDIRECT;
    delete process.env.INTEGRATIONS_STATE_SECRET;
    delete process.env.INTEGRATIONS_KMS_KEY_B64;
    delete process.env.INTEGRATIONS_KMS_KEY_ID;
    delete process.env.GOOGLE_INTEGRATIONS_MODO;
    delete process.env.GOOGLE_INTEGRATIONS_USUARIOS_PRUEBA;
  });

  function conSesion(cookieExtra = ""): HeadersInit {
    const cookie = `__Host-sesion=${plano}${cookieExtra ? `; ${cookieExtra}` : ""}`;
    return { cookie };
  }

  it("inicia el flujo con consentimiento versionado, PKCE y state firmado", async () => {
    const r = await postStart(
      ctx("http://x/api/integrations/start", {
        body: { tipo: "gmail", consentimiento_version: "2026-10-19-v1" },
        headers: conSesion(),
      }),
    );
    expect(r.status).toBe(303);
    const hop = new URL(r.headers.get("location") ?? "", "http://x");
    expect(hop.pathname).toBe("/api/auth/hacia-google");
    const location = new URL(hop.searchParams.get("d") ?? "");
    expect(location.origin).toBe("https://accounts.google.com");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("access_type")).toBe("offline");
    expect(location.searchParams.get("scope")).not.toContain("gmail.modify");
    stateQuery = location.searchParams.get("state") ?? "";
    nonce = location.searchParams.get("nonce") ?? "";
    const setCookie = r.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("__Host-integrations-state=");
    expect(setCookie).toContain("HttpOnly");
    stateCookie = extraerCookie(setCookie, "__Host-integrations-state") ?? "";
    expect(stateCookie).not.toBe("");
  });

  it("el empleado no inicia el flujo", async () => {
    const subEmpleado = "g-rutas-empleado";
    control.memberships.set("m-integ-empleado", {
      id: "m-integ-empleado",
      tenantId,
      googleSub: subEmpleado,
      rol: "empleado",
      permisos: [],
      estado: "activo",
    });
    const sesion = crearSesion({ googleSub: subEmpleado, tenantId });
    control.sessions.set(sesion.registro.idHash, {
      idHash: sesion.registro.idHash,
      googleSub: subEmpleado,
      tenantId,
      expiraAt: sesion.registro.expiraAt,
      expiraAbsoluta: sesion.registro.expiraAbsoluta,
      lastSeenAt: new Date().toISOString(),
    });
    const r = await postStart(
      ctx("http://x/api/integrations/start", {
        body: { tipo: "gmail", consentimiento_version: "2026-10-19-v1" },
        headers: { cookie: `__Host-sesion=${sesion.idPlano}` },
      }),
    );
    expect(r.status).toBe(403);
  });

  it("inicia el flujo desde el formulario de consentimiento", async () => {
    const r = await postStart(
      ctx("http://x/api/integrations/start", {
        method: "POST",
        body: new URLSearchParams({
          tipo: "gmail",
          consentimiento_version: "2026-10-19-v1",
        }).toString(),
        headers: {
          ...conSesion(),
          "content-type": "application/x-www-form-urlencoded",
        },
      }),
    );
    expect(r.status).toBe(303);
    const hopForm = new URL(r.headers.get("location") ?? "", "http://x");
    expect(hopForm.pathname).toBe("/api/auth/hacia-google");
    expect(new URL(hopForm.searchParams.get("d") ?? "").origin).toBe("https://accounts.google.com");
    expect(r.headers.get("set-cookie") ?? "").toContain("__Host-integrations-state=");
  });

  it("rechaza el formulario si la versión del consentimiento no es la vigente", async () => {
    const r = await postStart(
      ctx("http://x/api/integrations/start", {
        method: "POST",
        body: new URLSearchParams({
          tipo: "gmail",
          consentimiento_version: "v0",
        }).toString(),
        headers: {
          ...conSesion(),
          "content-type": "application/x-www-form-urlencoded",
        },
      }),
    );
    expect(r.status).toBe(422);
    expect(r.headers.get("content-type") ?? "").toContain("text/html");
    expect(await r.text()).toContain("El consentimiento no es la versión vigente.");
  });

  it("rechaza iniciar sin aceptar la versión vigente del consentimiento", async () => {
    const r = await postStart(
      ctx("http://x/api/integrations/start", {
        body: { tipo: "gmail", consentimiento_version: "v0" },
        headers: conSesion(),
      }),
    );
    expect(r.status).toBe(422);
  });

  it("canjea el código, valida el id token y guarda la conexión cifrada", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("tokeninfo")) {
        return Response.json({
          aud: clientId,
          iss: "https://accounts.google.com",
          sub: "sub-casilla",
          email: "casilla@ejemplo.com",
          email_verified: "true",
          nonce,
        });
      }
      if (url.includes("oauth2.googleapis.com/token")) {
        return Response.json({
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3600,
          scope: "openid email https://www.googleapis.com/auth/gmail.readonly",
          id_token: "id-token-1",
        });
      }
      throw new Error(`fetch inesperado: ${url}`);
    }) as typeof fetch;

    const r = await getCallback(
      ctx(
        `http://x/api/integrations/callback?code=code-1&state=${encodeURIComponent(stateQuery)}`,
        {
          headers: conSesion(
            `__Host-integrations-state=${stateCookie}`,
          ),
        },
      ),
    );
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/panel/servicios?seccion=conexiones&google=conectado");
    expect(await descifrarRefreshTokenGmail(tenantId)).toBe("refresh-1");

    const cliente = sql;
    if (!cliente) throw new Error("sin cliente de prueba");
    const [fila] = await cliente<
      { cuenta_email: string; refresh_token_cifrado: string | null }[]
    >`
      select cuenta_email, refresh_token_cifrado
      from google_connections
      where tenant_id = ${tenantId}
    `;
    expect(fila?.cuenta_email).toBe("casilla@ejemplo.com");
    expect(fila?.refresh_token_cifrado).toBeTruthy();
    expect(fila?.refresh_token_cifrado).not.toBe("refresh-1");
  });

  it("rechaza un callback sin state o con state de otro par", async () => {
    const sinState = await getCallback(
      ctx("http://x/api/integrations/callback?code=code-1&state=x", {
        headers: conSesion(),
      }),
    );
    expect(sinState.status).toBe(303);
    expect(sinState.headers.get("location")).toContain("motivo=sin_state");

    const otroState = await getCallback(
      ctx("http://x/api/integrations/callback?code=code-1&state=otro", {
        headers: conSesion(`__Host-integrations-state=${stateCookie}`),
      }),
    );
    expect(otroState.status).toBe(303);
    expect(otroState.headers.get("location")).toContain("motivo=state_no_coincide");
  });

  it("desconecta: no revoca en Google, borra el token, guarda revocada/usuario y salud expone desconectada", async () => {
    let revocado = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("oauth2.googleapis.com/revoke")) {
        revocado = true;
        return new Response("", { status: 200 });
      }
      throw new Error(`fetch inesperado: ${String(input)}`);
    }) as typeof fetch;

    const r = await postDisconnect(
      ctx("http://x/api/integrations/disconnect", {
        method: "POST",
        headers: conSesion(),
      }),
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      ok: true,
      revocado_en_google: false,
      permisos_google_url: "https://myaccount.google.com/permissions",
    });
    expect(revocado).toBe(false);
    expect(await descifrarRefreshTokenGmail(tenantId)).toBeNull();

    const cliente = sql;
    if (!cliente) throw new Error("sin cliente de prueba");
    const [fila] = await cliente<{ estado: string; ultimo_error: string | null }[]>`
      select estado, ultimo_error from google_connections where tenant_id = ${tenantId}
    `;
    expect(fila).toEqual({ estado: "revocada", ultimo_error: "usuario" });

    const salud = await leerSaludConexionGmail(tenantId);
    expect(salud.estado).toBe("desconectada");
    expect(salud.requiereReconexion).toBe(true);
  });

  describe("flujo OAuth y desconexión de Copia en Photos", () => {
    let photosStateCookie = "";
    let photosStateQuery = "";

    it("arranca apagada por defecto y rechaza a un Empleado en start y disconnect", async () => {
      const saludInicial = await leerSaludConexionPhotos(tenantId);
      expect(saludInicial.estado).toBe("sin_conexion");
      expect(saludInicial.activa).toBe(false);

      const subEmpleado = "g-rutas-empleado-photos";
      control.memberships.set("m-integ-empleado-photos", {
        id: "m-integ-empleado-photos",
        tenantId,
        googleSub: subEmpleado,
        rol: "empleado",
        permisos: [],
        estado: "activo",
      });
      const sesion = crearSesion({ googleSub: subEmpleado, tenantId });
      control.sessions.set(sesion.registro.idHash, {
        idHash: sesion.registro.idHash,
        googleSub: subEmpleado,
        tenantId,
        expiraAt: sesion.registro.expiraAt,
        expiraAbsoluta: sesion.registro.expiraAbsoluta,
        lastSeenAt: new Date().toISOString(),
      });

      const rStart = await postStart(
        ctx("http://x/api/integrations/start", {
          body: { tipo: "photos", consentimiento_version: CONSENTIMIENTO_PHOTOS_VERSION },
          headers: { cookie: `__Host-sesion=${sesion.idPlano}` },
        }),
      );
      expect(rStart.status).toBe(403);

      const rDisconnect = await postDisconnect(
        ctx("http://x/api/integrations/disconnect", {
          method: "POST",
          body: { tipo: "photos" },
          headers: { cookie: `__Host-sesion=${sesion.idPlano}` },
        }),
      );
      expect(rDisconnect.status).toBe(403);
    });

    it("exige la versión vigente del consentimiento de Photos antes de redirigir a Google", async () => {
      const conVersionGmail = await postStart(
        ctx("http://x/api/integrations/start", {
          body: { tipo: "photos", consentimiento_version: CONSENTIMIENTO_GOOGLE_VERSION },
          headers: conSesion(),
        }),
      );
      expect(conVersionGmail.status).toBe(422);

      const conVersionVieja = await postStart(
        ctx("http://x/api/integrations/start", {
          method: "POST",
          body: new URLSearchParams({
            tipo: "photos",
            consentimiento_version: "v0",
          }).toString(),
          headers: {
            ...conSesion(),
            "content-type": "application/x-www-form-urlencoded",
          },
        }),
      );
      expect(conVersionVieja.status).toBe(422);
      expect(await conVersionVieja.text()).toContain("El consentimiento no es la versión vigente.");
    });

    it("inicia OAuth de Photos con cliente compartido, scopes estrictos e include_granted_scopes=false", async () => {
      const r = await postStart(
        ctx("http://x/api/integrations/start", {
          body: { tipo: "photos", consentimiento_version: CONSENTIMIENTO_PHOTOS_VERSION },
          headers: conSesion(),
        }),
      );
      expect(r.status).toBe(303);
      const hop = new URL(r.headers.get("location") ?? "", "http://x");
      expect(hop.pathname).toBe("/api/auth/hacia-google");
      const location = new URL(hop.searchParams.get("d") ?? "");
      expect(location.origin).toBe("https://accounts.google.com");
      expect(location.searchParams.get("client_id")).toBe(clientId);
      expect(location.searchParams.get("include_granted_scopes")).toBe("false");
      expect(location.searchParams.get("code_challenge_method")).toBe("S256");
      expect(location.searchParams.get("access_type")).toBe("offline");
      const scopes = (location.searchParams.get("scope") ?? "").split(" ").filter(Boolean);
      expect(scopes).toEqual([
        "https://www.googleapis.com/auth/photoslibrary.appendonly",
        "https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata",
      ]);
      expect(scopes).not.toContain("https://www.googleapis.com/auth/photoslibrary.readonly");
      expect(scopes.some((s) => s.includes("sharing") || s.includes("edit") || s.includes("gmail"))).toBe(false);

      photosStateQuery = location.searchParams.get("state") ?? "";
      const setCookie = r.headers.get("set-cookie") ?? "";
      photosStateCookie = extraerCookie(setCookie, "__Host-integrations-state") ?? "";
      expect(photosStateCookie).not.toBe("");
    });

    it("callback persiste tipo='photos' con refresh token cifrado con AAD ligado a (tenant_id, tipo, connection_id)", async () => {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) {
          return Response.json({
            access_token: "access-photos-1",
            refresh_token: "refresh-photos-1",
            expires_in: 3600,
            scope:
              "https://www.googleapis.com/auth/photoslibrary.appendonly https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata",
          });
        }
        throw new Error(`fetch inesperado: ${url}`);
      }) as typeof fetch;

      const r = await getCallback(
        ctx(
          `http://x/api/integrations/callback?code=code-photos-1&state=${encodeURIComponent(photosStateQuery)}`,
          {
            headers: conSesion(`__Host-integrations-state=${photosStateCookie}`),
          },
        ),
      );
      expect(r.status).toBe(303);
      expect(r.headers.get("location")).toBe("/panel/servicios?seccion=conexiones&photos=conectado");
      expect(await descifrarRefreshTokenPhotos(tenantId)).toBe("refresh-photos-1");

      const salud = await leerSaludConexionPhotos(tenantId);
      expect(salud.estado).toBe("activa");
      expect(salud.activa).toBe(true);

      const cliente = sql;
      if (!cliente) throw new Error("sin cliente de prueba");
      const [fila] = await cliente<
        {
          id: string;
          tipo: string;
          refresh_token_cifrado: string | null;
          refresh_token_iv: string | null;
          refresh_token_tag: string | null;
          cifrado_version: number;
          kms_key_id: string | null;
          consentimiento_version: string;
        }[]
      >`
        select id, tipo, refresh_token_cifrado, refresh_token_iv, refresh_token_tag, cifrado_version, kms_key_id, consentimiento_version
        from google_connections
        where tenant_id = ${tenantId} and tipo = 'photos'
      `;
      expect(fila?.tipo).toBe("photos");
      expect(fila?.consentimiento_version).toBe(CONSENTIMIENTO_PHOTOS_VERSION);
      expect(fila?.refresh_token_cifrado).toBeTruthy();
      expect(fila?.refresh_token_cifrado).not.toBe("refresh-photos-1");

      const kms = kms_integraciones_desde_env(process.env);
      expect(kms).not.toBeNull();
      const envelope = {
        ciphertextB64: fila!.refresh_token_cifrado!,
        ivB64: fila!.refresh_token_iv!,
        tagB64: fila!.refresh_token_tag!,
        version: fila!.cifrado_version,
        keyId: fila!.kms_key_id!,
      };
      expect(await kms!.decrypt(envelope, `${tenantId}:photos:${fila!.id}`)).toBe("refresh-photos-1");
      await expect(kms!.decrypt(envelope, `${tenantId}:gmail:${fila!.id}`)).rejects.toThrow();
      await expect(kms!.decrypt(envelope, `otro-tenant:photos:${fila!.id}`)).rejects.toThrow();
    });

    it("desconectar Photos borra su material cifrado, apaga el interruptor sin llamar a revoke y mantiene Gmail activo", async () => {
      await guardarConexionGmail({
        tenantId,
        cuentaEmail: "casilla-activa@ejemplo.com",
        scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly"],
        refreshToken: "refresh-gmail-activo",
        consentimientoVersion: CONSENTIMIENTO_GOOGLE_VERSION,
        consentidoPor: googleSub,
      });

      let revocado = false;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        if (String(input).includes("oauth2.googleapis.com/revoke")) {
          revocado = true;
          return new Response("", { status: 200 });
        }
        throw new Error(`fetch inesperado: ${String(input)}`);
      }) as typeof fetch;

      const r = await postDisconnect(
        ctx("http://x/api/integrations/disconnect", {
          method: "POST",
          body: { tipo: "photos" },
          headers: conSesion(),
        }),
      );
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({
        ok: true,
        revocado_en_google: false,
        permisos_google_url: "https://myaccount.google.com/permissions",
      });
      expect(revocado).toBe(false);
      expect(await descifrarRefreshTokenPhotos(tenantId)).toBeNull();

      const saludPhotos = await leerSaludConexionPhotos(tenantId);
      expect(saludPhotos.estado).toBe("desconectada");
      expect(saludPhotos.activa).toBe(false);

      expect(await descifrarRefreshTokenGmail(tenantId)).toBe("refresh-gmail-activo");
      const saludGmail = await leerSaludConexionGmail(tenantId);
      expect(saludGmail.estado).toBe("activa");
    });
  });
});
