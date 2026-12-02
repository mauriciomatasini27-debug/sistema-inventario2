import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { createHash } from "node:crypto";
import {
  clasificarSaludConexionGmail,
  clasificarSaludConexionPhotos,
} from "../src/lib/repos/google-conexiones.js";
import { crearPostDisconnect } from "../src/pages/api/integrations/disconnect.js";
import {
  CONSENTIMIENTO_PHOTOS_VERSION,
  SCOPES_PHOTOS,
  TEXTO_CONSENTIMIENTO_PHOTOS,
  construirUrlAutorizacionGmail,
  construirUrlAutorizacionPhotos,
  cookieEstado,
  extraerCookie,
  firmarEstado,
  generarPKCE,
  intercambiarCodigoGmail,
  leerConfigIntegracionGmail,
  leerEstadoFirmado,
  nuevoNonce,
  nuevoState,
  GOOGLE_PERMISOS_CUENTA_URL,
  revocarTokenGoogle,
  verificarIdToken,
  type EstadoIntegracion,
} from "../src/modules/integraciones/google-oauth.js";
import {
  kms_desde_clave,
  kms_integraciones_desde_env,
} from "../src/modules/fiscal/kms.js";

const config = {
  clientId: "cliente",
  clientSecret: "secreto",
  redirectUri: "http://localhost:4321/api/integrations/callback",
};

const envEstado = { INTEGRATIONS_STATE_SECRET: "secreto-de-test" };

function respuestaJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("OAuth de integraciones Google", () => {
  it("pide solo lectura de Gmail, offline y PKCE S256", () => {
    const url = new URL(
      construirUrlAutorizacionGmail({
        config,
        state: "state-1",
        nonce: "nonce-1",
        codeChallenge: "challenge-1",
      }),
    );
    expect(url.searchParams.get("scope")).toBe(
      "openid email https://www.googleapis.com/auth/gmail.readonly",
    );
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("include_granted_scopes")).toBe("false");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("nonce")).toBe("nonce-1");
    expect(url.searchParams.get("scope")).not.toContain("gmail.modify");
    expect(url.searchParams.get("scope")).not.toContain("gmail.send");
  });

  it("pide solo scopes de Photos creados por la app, sin lectura de biblioteca ni include_granted_scopes", () => {
    const url = new URL(
      construirUrlAutorizacionPhotos({
        config,
        state: "state-photos-1",
        nonce: "nonce-photos-1",
        codeChallenge: "challenge-photos-1",
      }),
    );
    const scopes = (url.searchParams.get("scope") ?? "").split(" ").filter(Boolean);
    expect(scopes).toEqual([
      "https://www.googleapis.com/auth/photoslibrary.appendonly",
      "https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata",
    ]);
    expect(SCOPES_PHOTOS).toEqual(scopes);
    expect(scopes).not.toContain("https://www.googleapis.com/auth/photoslibrary.readonly");
    expect(scopes).not.toContain("https://www.googleapis.com/auth/photoslibrary");
    expect(scopes.some((s) => s.includes("sharing") || s.includes("edit") || s.includes("gmail"))).toBe(false);
    expect(url.searchParams.get("client_id")).toBe(config.clientId);
    expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("include_granted_scopes")).toBe("false");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBe("state-photos-1");
    expect(CONSENTIMIENTO_PHOTOS_VERSION).toBeTruthy();
    expect(TEXTO_CONSENTIMIENTO_PHOTOS).toContain("no ve ni toca el resto de tu biblioteca");
  });

  it("lee la config de Gmail y falla si falta una variable", () => {
    expect(
      leerConfigIntegracionGmail({
        GOOGLE_INTEGRATIONS_CLIENT_ID: "id",
        GOOGLE_INTEGRATIONS_CLIENT_SECRET: "secreto",
        GOOGLE_INTEGRATIONS_REDIRECT: "http://localhost/callback",
      }),
    ).toEqual({
      clientId: "id",
      clientSecret: "secreto",
      redirectUri: "http://localhost/callback",
    });
    expect(() => leerConfigIntegracionGmail({})).toThrow(/GOOGLE_INTEGRATIONS/);
  });

  it("canjea el código y devuelve refresh token y scopes", async () => {
    const fetchImpl: typeof fetch = async () =>
      respuestaJson({
        access_token: "access-1",
        refresh_token: "refresh-1",
        expires_in: 3600,
        scope: "openid email https://www.googleapis.com/auth/gmail.readonly",
        id_token: "id-1",
      });
    const tokens = await intercambiarCodigoGmail({
      code: "code-1",
      codeVerifier: "verifier-1",
      config,
      fetchImpl,
    });
    expect(tokens).toEqual({
      refreshToken: "refresh-1",
      accessToken: "access-1",
      expiresIn: 3600,
      scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly"],
      idToken: "id-1",
    });
  });

  it("distingue invalid_grant de un error de red", async () => {
    const fetchImpl: typeof fetch = async () =>
      respuestaJson({ error: "invalid_grant" }, 400);
    await expect(
      intercambiarCodigoGmail({
        code: "code-1",
        codeVerifier: "verifier-1",
        config,
        fetchImpl,
      }),
    ).rejects.toMatchObject({ codigo: "invalid_grant" });
  });

  it("revoca el token y acepta el 400 de un token ya vencido", async () => {
    let llamado = "";
    const fetchImpl: typeof fetch = async (input) => {
      llamado = String(input);
      return new Response("", { status: 400 });
    };
    await revocarTokenGoogle("refresh-1", fetchImpl);
    expect(llamado).toBe("https://oauth2.googleapis.com/revoke");
  });

  it("firma el state, lo vence y rechaza una firma alterada", () => {
    const estado: EstadoIntegracion = {
      state: "state-1",
      verifier: "verifier-1",
      nonce: "nonce-1",
      tenantId: "tenant-1",
      googleSub: "sub-1",
      tipo: "gmail",
      exp: 2_000,
    };
    const firmado = firmarEstado(estado, envEstado);
    expect(leerEstadoFirmado(firmado, envEstado, 1_000)).toEqual(estado);
    expect(leerEstadoFirmado(firmado, envEstado, 2_001)).toBeNull();
    expect(leerEstadoFirmado(`${firmado}x`, envEstado, 1_000)).toBeNull();
  });

  it("la cookie de state es HttpOnly, Secure, SameSite Lax y corta", () => {
    const cookie = cookieEstado("valor");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=600");
  });

  it("genera PKCE S256 y valores de un solo uso", () => {
    const pkce = generarPKCE();
    expect(pkce.challenge).toBe(
      createHash("sha256").update(pkce.verifier).digest("base64url"),
    );
    expect(pkce.verifier.length).toBeGreaterThanOrEqual(43);
    expect(nuevoState()).not.toBe(nuevoState());
    expect(nuevoNonce()).not.toBe(nuevoNonce());
  });

  it("lee la cookie de state del header", () => {
    expect(
      extraerCookie(
        "otra=1; __Host-integrations-state=firmado; sesion=2",
        "__Host-integrations-state",
      ),
    ).toBe("firmado");
    expect(extraerCookie(null, "__Host-integrations-state")).toBeNull();
    expect(extraerCookie("otra=1", "__Host-integrations-state")).toBeNull();
  });

  it("valida el id token y rechaza otro cliente, nonce o correo sin verificar", async () => {
    const base = {
      aud: config.clientId,
      iss: "https://accounts.google.com",
      sub: "sub-1",
      email: "dueno@ejemplo.com",
      email_verified: "true",
      nonce: "nonce-1",
    };
    const respuesta = (over: Record<string, unknown> = {}) =>
      async () => respuestaJson({ ...base, ...over });
    const identidad = await verificarIdToken({
      idToken: "id-1",
      expectedAud: config.clientId,
      nonceEsperado: "nonce-1",
      fetchImpl: respuesta(),
    });
    expect(identidad).toEqual({
      sub: "sub-1",
      email: "dueno@ejemplo.com",
      emailVerificado: true,
      nonce: "nonce-1",
    });
    await expect(
      verificarIdToken({
        idToken: "id-1",
        expectedAud: "otro-cliente",
        nonceEsperado: "nonce-1",
        fetchImpl: respuesta(),
      }),
    ).rejects.toMatchObject({ codigo: "aud_invalida" });
    await expect(
      verificarIdToken({
        idToken: "id-1",
        expectedAud: config.clientId,
        nonceEsperado: "nonce-2",
        fetchImpl: respuesta(),
      }),
    ).rejects.toMatchObject({ codigo: "nonce_invalido" });
    await expect(
      verificarIdToken({
        idToken: "id-1",
        expectedAud: config.clientId,
        nonceEsperado: "nonce-1",
        fetchImpl: respuesta({ email_verified: "false" }),
      }),
    ).rejects.toMatchObject({ codigo: "email_no_verificado" });
  });

  it("KMS de integraciones usa AAD y una clave separada", async () => {
    expect(kms_integraciones_desde_env({})).toBeNull();
    const kms = kms_desde_clave(Buffer.alloc(32, 7), "integraciones-test");
    const envelope = await kms.encrypt("refresh-token", "tenant-1:gmail:conn-1");
    expect(await kms.decrypt(envelope, "tenant-1:gmail:conn-1")).toBe("refresh-token");
    await expect(kms.decrypt(envelope, "tenant-2:gmail:conn-1")).rejects.toThrow();
    expect(kms_integraciones_desde_env({
      INTEGRATIONS_KMS_KEY_B64: Buffer.alloc(32, 7).toString("base64"),
      INTEGRATIONS_KMS_KEY_ID: "clave-1",
    })?.keyId).toBe("clave-1");
  });

  it("clasificarSaludConexionGmail distingue desconexión del usuario de revocación externa y error", () => {
    expect(clasificarSaludConexionGmail("activa", null)).toEqual({
      estado: "activa",
      requiereReconexion: false,
      avisoDueño: null,
    });
    expect(clasificarSaludConexionGmail("revocada", "usuario")).toEqual({
      estado: "desconectada",
      requiereReconexion: true,
      avisoDueño: "Desconectaste Gmail. Podés volver a conectar cuando quieras.",
    });
    expect(clasificarSaludConexionGmail("revocada", "invalid_grant")).toMatchObject({
      estado: "revocada",
      requiereReconexion: true,
    });
    expect(clasificarSaludConexionGmail("error", "invalid_grant")).toMatchObject({
      estado: "error",
      requiereReconexion: true,
    });
    expect(clasificarSaludConexionGmail("error", "timeout")).toMatchObject({
      estado: "error",
      requiereReconexion: false,
    });
  });

  it("clasificarSaludConexionPhotos distingue desconexión del usuario de revocación externa y error", () => {
    expect(clasificarSaludConexionPhotos("activa", null)).toEqual({
      estado: "activa",
      requiereReconexion: false,
      avisoDueño: null,
    });
    expect(clasificarSaludConexionPhotos("revocada", "usuario")).toEqual({
      estado: "desconectada",
      requiereReconexion: true,
      avisoDueño: "Desconectaste Google Photos. Podés volver a activar la copia cuando quieras.",
    });
    expect(clasificarSaludConexionPhotos("revocada", "invalid_grant")).toMatchObject({
      estado: "revocada",
      requiereReconexion: true,
    });
    expect(clasificarSaludConexionPhotos("error", "invalid_grant")).toMatchObject({
      estado: "error",
      requiereReconexion: true,
    });
    expect(clasificarSaludConexionPhotos("error", "timeout")).toMatchObject({
      estado: "error",
      requiereReconexion: false,
    });
  });

  it("POST /api/integrations/disconnect rechaza no-Dueño, no llama a Google revoke y marca desconexión local", async () => {
    const fetchOriginal = globalThis.fetch;
    let fetchLlamado = false;
    globalThis.fetch = (async () => {
      fetchLlamado = true;
      throw new Error("disconnect no debe llamar a red ni a Google revoke");
    }) as typeof fetch;

    try {
      const noDueno = crearPostDisconnect({
        exigirDueno: () => ({ ok: false, respuesta: Response.json({ error: "forbidden" }, { status: 403 }) }),
        leerConexion: async () => null,
        detenerWatch: async () => {},
        descartarJobs: async () => 0,
        marcarConexion: async () => {},
      });
      const r403 = await noDueno(
        ctx("http://x/api/integrations/disconnect", { method: "POST" }),
      );
      expect(r403.status).toBe(403);

      let watchDetenido = "";
      let jobsDescartados = "";
      let marcado: { estado: string; evento: string; motivo: string; actor?: string | undefined } | null = null;

      const handler = crearPostDisconnect({
        exigirDueno: () => ({
          ok: true,
          tenantId: "tenant-1",
          ctx: {
            tenantId: "tenant-1",
            googleSub: "sub-dueno",
            sesion: {
              idHash: "hash-1",
              googleSub: "sub-dueno",
              tenantId: "tenant-1",
              expiraAt: "2099-01-01T00:00:00.000Z",
              expiraAbsoluta: "2099-01-01T00:00:00.000Z",
              lastSeenAt: "2026-12-02T00:00:00.000Z",
            },
          },
        }),
        leerConexion: async () => ({
          id: "conn-1",
          cuentaEmail: "facturas@ejemplo.com",
          scopes: ["gmail.readonly"],
          estado: "activa",
          ultimoError: null,
          consentimientoVersion: "v1",
          createdAt: new Date(),
          gmailHistoryCursor: null,
          watchHistoryId: "h-1",
          watchExpiraAt: null,
          labels: ["INBOX"],
        }),
        detenerWatch: async ({ tenantId }) => {
          watchDetenido = tenantId;
        },
        descartarJobs: async ({ connectionId }) => {
          jobsDescartados = connectionId;
          return 2;
        },
        marcarConexion: async (input) => {
          marcado = {
            estado: input.estado,
            evento: input.evento,
            motivo: input.motivo,
            actor: input.actor,
          };
        },
      });

      const resp = await handler(
        ctx("http://x/api/integrations/disconnect", { method: "POST" }),
      );
      expect(resp.status).toBe(200);
      expect(resp.headers.get("cache-control")).toBe("no-store");
      expect(await resp.json()).toEqual({
        ok: true,
        revocado_en_google: false,
        permisos_google_url: GOOGLE_PERMISOS_CUENTA_URL,
        jobs_descartados: true,
      });
      expect(fetchLlamado).toBe(false);
      expect(watchDetenido).toBe("tenant-1");
      expect(jobsDescartados).toBe("conn-1");
      expect(marcado).toEqual({
        estado: "revocada",
        evento: "desconectada",
        motivo: "usuario",
        actor: "sub-dueno",
      });
    } finally {
      globalThis.fetch = fetchOriginal;
    }
  });

  it("IntegracionGmail.astro enlaza a permisos de Google en desconectada y no promete revoke remoto", () => {
    const uiSrc = readFileSync("src/components/panel/IntegracionGmail.astro", "utf8");
    expect(uiSrc).not.toContain("se revoca el token en Google");
    expect(uiSrc).toContain("GOOGLE_PERMISOS_CUENTA_URL");
    expect(uiSrc).toContain('"desconectada"');
    expect(uiSrc).toContain("Guardar copia en Google Photos");
    expect(uiSrc).toContain("CONSENTIMIENTO_PHOTOS_VERSION");
    expect(uiSrc).toContain("TEXTO_CONSENTIMIENTO_PHOTOS");
    expect(uiSrc).toContain('role="switch"');
    expect(uiSrc).toContain("disabled={!dueno}");
  });
});
