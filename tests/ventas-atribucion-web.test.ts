import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { POST as postAlta } from "../src/pages/api/onboarding/alta.js";
import { POST as postWebhook } from "../src/pages/api/whatsapp/webhook.js";
import { obtenerProspectoPorTelefono } from "../src/lib/repos/prospectos.js";
import { whatsappWithUtm } from "../src/data/business.js";
import {
  ATRIBUCION_TTL_SEGUNDOS,
  COOKIE_ATRIBUCION_WEB,
  capturarAtribucionEnNavegador,
  extraerAtribucionDeTextoWhatsapp,
  formatearAtribucionParaQuery,
  leerAtribucionDeCookieHeader,
  parsearAtribucionDeQuery,
  serializarCookieAtribucion,
} from "../src/modules/ventas/atribucion-web.js";

describe("atribucion-web: helpers de cookie first-party 90d", () => {
  it("parsea utm_*, gclid y fbclid ignorando parámetros ajenos o vacíos", () => {
    const res = parsearAtribucionDeQuery(
      "?utm_source=google&utm_medium=cpc&utm_campaign=kioscos_2026&utm_content=hero&utm_term=pos&gclid=GCLID_123&fbclid=FB_999&otro=ignorar&utm_source_extra=no",
    );
    expect(res).toEqual({
      utmSource: "google",
      utmMedium: "cpc",
      utmCampaign: "kioscos_2026",
      utmContent: "hero",
      utmTerm: "pos",
      gclid: "GCLID_123",
      fbclid: "FB_999",
    });
  });

  it("retorna null si no hay parámetros de atribución o son solo espacios", () => {
    expect(parsearAtribucionDeQuery("")).toBeNull();
    expect(parsearAtribucionDeQuery("?foo=bar&utm_source=%20%20")).toBeNull();
  });

  it("serializa y lee cookie con vigencia de 90 días (7776000s)", () => {
    const atrib = parsearAtribucionDeQuery("?utm_source=gbp&gclid=g-1");
    expect(atrib).not.toBeNull();
    const setCookie = serializarCookieAtribucion(atrib!, { secure: true });
    expect(setCookie).toContain(`${COOKIE_ATRIBUCION_WEB}=`);
    expect(setCookie).toContain(`Max-Age=${ATRIBUCION_TTL_SEGUNDOS}`);
    expect(ATRIBUCION_TTL_SEGUNDOS).toBe(90 * 24 * 60 * 60);
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");

    const parCookie = setCookie.split(";")[0]!;
    const leida = leerAtribucionDeCookieHeader(`otra=1; ${parCookie}; ultima=2`);
    expect(leida).toEqual(atrib);
  });

  it("ignora cookies malformadas o ausentes sin lanzar errores", () => {
    expect(leerAtribucionDeCookieHeader(null)).toBeNull();
    expect(leerAtribucionDeCookieHeader("")).toBeNull();
    expect(leerAtribucionDeCookieHeader(`${COOKIE_ATRIBUCION_WEB}=%E0%A4%A`)).toBeNull();
    expect(leerAtribucionDeCookieHeader(`${COOKIE_ATRIBUCION_WEB}={no-es-json`)).toBeNull();
    expect(leerAtribucionDeCookieHeader(`${COOKIE_ATRIBUCION_WEB}=[1,2,3]`)).toBeNull();
    expect(leerAtribucionDeCookieHeader(`${COOKIE_ATRIBUCION_WEB}=${encodeURIComponent(JSON.stringify({ utmSource: 123 }))}`)).toBeNull();
  });

  it("no sobrescribe una atribución válida si la visita posterior llega sin parámetros", () => {
    const escrituras: string[] = [];
    const previa = parsearAtribucionDeQuery("?utm_source=google&gclid=G123")!;
    const cookiePrevia = serializarCookieAtribucion(previa).split(";")[0]!;

    const resultado = capturarAtribucionEnNavegador({
      search: "",
      cookie: cookiePrevia,
      escribirCookie: (v) => escrituras.push(v),
    });

    expect(resultado).toEqual(previa);
    expect(escrituras).toHaveLength(0);
  });

  it("actualiza la cookie cuando llegan nuevos parámetros de atribución", () => {
    const escrituras: string[] = [];
    const previa = parsearAtribucionDeQuery("?utm_source=google&gclid=G123")!;
    const cookiePrevia = serializarCookieAtribucion(previa).split(";")[0]!;

    const resultado = capturarAtribucionEnNavegador({
      search: "?utm_source=meta&fbclid=FB777",
      cookie: cookiePrevia,
      secure: false,
      escribirCookie: (v) => escrituras.push(v),
    });

    expect(resultado).toEqual({
      utmSource: "meta",
      utmMedium: null,
      utmCampaign: null,
      utmContent: null,
      utmTerm: null,
      gclid: null,
      fbclid: "FB777",
    });
    expect(escrituras).toHaveLength(1);
    expect(escrituras[0]).toContain(`Max-Age=${ATRIBUCION_TTL_SEGUNDOS}`);
  });

  it("formatea atribución para query y la recupera desde texto de WhatsApp", () => {
    const atrib = parsearAtribucionDeQuery("?utm_source=google&utm_medium=cpc&gclid=GCLID_99")!;
    const qs = formatearAtribucionParaQuery(atrib);
    expect(qs).toBe("utm_source=google&utm_medium=cpc&gclid=GCLID_99");

    const mensaje = `Hola ModoOps — vengo de chat (${qs}) — rubro: __, cajas: __`;
    expect(extraerAtribucionDeTextoWhatsapp(mensaje)).toEqual(atrib);
    expect(extraerAtribucionDeTextoWhatsapp("Hola quiero info")).toBeNull();
    expect(extraerAtribucionDeTextoWhatsapp(null)).toBeNull();
  });
});

function sesionEnStore(sub: string): string {
  const ahora = new Date();
  const c = crearSesion({ googleSub: sub, tenantId: null, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId: null,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: ahora.toISOString(),
  });
  return c.idPlano;
}

describe("atribucion-web: alta web Google OAuth y webhook WhatsApp", () => {
  beforeEach(() => {
    resetStore();
    process.env.WHATSAPP_APP_SECRET = "test-secret-atribucion";
  });

  it("persiste la atribución de la cookie en Tenant y Prospecto al completar alta web", async () => {
    const plano = sesionEnStore("dueno-atrib-1");
    const atrib = parsearAtribucionDeQuery("?utm_source=google&utm_medium=cpc&utm_campaign=alta_web&gclid=GCLID_ALTA")!;
    const parCookie = serializarCookieAtribucion(atrib).split(";")[0]!;

    const res = await postAlta(
      ctx("http://x/api/onboarding/alta", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `__Host-sesion=${plano}; ${parCookie}`,
        },
        body: {
          nombre_comercio: "Kiosco Atribuido",
          rubro: "kiosco",
          numero: "11 5555-7788",
          opt_in: true,
        },
      }),
    );

    expect(res.status).toBe(201);
    const data = (await res.json()) as { tenant_id: string };
    const tenant = control.tenants.get(data.tenant_id);
    expect(tenant?.atribucion).toEqual(atrib);

    const prospecto = await obtenerProspectoPorTelefono("+5491155557788");
    expect(prospecto).not.toBeNull();
    expect(prospecto?.tenantId).toBe(data.tenant_id);
    expect(prospecto?.utmSource).toBe("google");
    expect(prospecto?.utmMedium).toBe("cpc");
    expect(prospecto?.utmCampaign).toBe("alta_web");
    expect(prospecto?.gclid).toBe("GCLID_ALTA");
  });

  it("completa el alta normalmente sin cookie o con cookie malformada", async () => {
    const plano = sesionEnStore("dueno-atrib-2");
    const res = await postAlta(
      ctx("http://x/api/onboarding/alta", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: `__Host-sesion=${plano}; ${COOKIE_ATRIBUCION_WEB}={no-es-json`,
        },
        body: {
          nombre_comercio: "Kiosco Sin Cookie",
          rubro: "almacen",
          numero: "11 5555-9900",
          opt_in: false,
        },
      }),
    );

    expect(res.status).toBe(201);
    const data = (await res.json()) as { tenant_id: string };
    const tenant = control.tenants.get(data.tenant_id);
    expect(tenant?.atribucion).toBeUndefined();
  });

  it("conserva los parámetros de atribución al iniciar WhatsApp desde la web y los guarda en el Prospecto", async () => {
    const qs = "utm_source=gbp&utm_medium=organic&gclid=GCLID_WA_1";
    const raw = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid-web-atrib-1",
                    from: "5491166661234",
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: "text",
                    text: {
                      body: `Hola ModoOps — vengo de chat (${qs}) — rubro: __, cajas: __`,
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const firma = `sha256=${createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(raw).digest("hex")}`;
    const res = await postWebhook(
      ctx("http://x/api/whatsapp/webhook", {
        method: "POST",
        headers: { "x-hub-signature-256": firma, "content-type": "application/json" },
        body: raw,
      }),
    );

    expect(res.status).toBe(200);
    const prospecto = await obtenerProspectoPorTelefono("5491166661234");
    expect(prospecto).not.toBeNull();
    expect(prospecto?.utmSource).toBe("gbp");
    expect(prospecto?.utmMedium).toBe("organic");
    expect(prospecto?.gclid).toBe("GCLID_WA_1");
  });
});

describe("atribucion-web: wiring en landing y whatsappWithUtm", () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;

  afterEach(() => {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
    if (prevDocument === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDocument;
  });

  it("whatsappWithUtm conserva la atribución desde la cookie 90d aunque la visita actual no tenga query", () => {
    const atrib = parsearAtribucionDeQuery("?utm_source=google&gclid=GCLID_COOKIE")!;
    const parCookie = serializarCookieAtribucion(atrib).split(";")[0]!;
    (globalThis as Record<string, unknown>).window = {
      location: { search: "", protocol: "https:" },
    };
    (globalThis as Record<string, unknown>).document = {
      cookie: parCookie,
    };

    const href = whatsappWithUtm("chat");
    const decodificado = decodeURIComponent(href);
    expect(decodificado).toContain("utm_source=google&gclid=GCLID_COOKIE");
  });

  it("BaseLayout.astro invoca capturarAtribucionEnNavegador para capturar la cookie en la landing", () => {
    const ruta = fileURLToPath(new URL("../src/layouts/BaseLayout.astro", import.meta.url));
    const layout = readFileSync(ruta, "utf8");
    expect(layout).toContain("capturarAtribucionEnNavegador");
  });
});
