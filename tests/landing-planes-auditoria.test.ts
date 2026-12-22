import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { beatPorId, business } from "../src/data/business.js";
import { CUPOS_WHATSAPP_MENSUALES } from "../src/modules/planes/catalogo.js";
import { destinoLogin } from "../src/modules/auth/destino-login.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { POST as postAlta } from "../src/pages/api/onboarding/alta.js";
import { evaluarPrueba } from "../src/modules/planes/prueba.js";
import { crearProveedorCobro, leerSuscripcionActiva, planIncluye } from "../src/lib/repos/planes.js";
import { vistaPlan, accionPlanDestino } from "../src/lib/plan-panel.js";
import { GET as getAuthLogin } from "../src/pages/api/auth/login.js";
import { PLANES_ARS } from "../src/modules/planes/catalogo.js";
import { POST as postSuscribir } from "../src/pages/api/plan/suscribir.js";
import { crearPostPlanCambiar, POST as postCambiar } from "../src/pages/api/plan/cambiar.js";
import { parseFechaAR } from "../src/lib/fecha-ar.js";
import { reiniciarBillingProvider } from "../src/modules/planes/proveedor.js";
import {
  crearPostContacto,
  resetRateLimitContacto,
} from "../src/pages/api/contacto.js";
import {
  crearPostNewsletter,
  resetRateLimitNewsletter,
} from "../src/pages/api/newsletter.js";
import { escaparHtml } from "../src/pages/api/_contacto-handler.js";
import {
  limpiarContactoLandingMemoria,
  listarContactosLanding,
  listarNewsletterLanding,
} from "../src/lib/contacto-landing.js";
import type { EmailEnvio, EmailProvider } from "../src/modules/email/proveedor.js";
import { formatearResumenChecklist } from "../src/modules/landing/checklist.js";

const src = (...p: string[]) => readFileSync(join(process.cwd(), "src", ...p), "utf8");

describe("Q2: Acceso Admin oculto en el header público de la landing", () => {
  it("SiteHeader no expone el enlace público Admin", () => {
    const header = src("components/ui/SiteHeader.astro");
    expect(header).not.toContain("accesos.admin");
    expect(header).not.toContain("/api/auth/login?next=/admin");
  });
});

describe("Ticket 02: Copy honesto de planes, cupos de WhatsApp y operación en la landing", () => {
  it("cupos de WhatsApp en business.planes coinciden con CUPOS_WHATSAPP_MENSUALES", () => {
    const basico = business.planes.find((p) => p.id === "basico")!;
    const plus = business.planes.find((p) => p.id === "plus")!;
    const pro = business.planes.find((p) => p.id === "pro")!;

    expect(CUPOS_WHATSAPP_MENSUALES.basico).toBe(0);
    expect(basico.features.join(" ")).not.toContain("100");
    expect(basico.features.join(" ").toLowerCase()).toMatch(/sin consultas.*whatsapp|no incluye.*whatsapp/);

    expect(plus.features.join(" ")).not.toMatch(/sin tope/i);
    expect(plus.features.join(" ")).toContain(String(CUPOS_WHATSAPP_MENSUALES.plus));

    expect(pro.features.join(" ")).toContain(String(CUPOS_WHATSAPP_MENSUALES.pro));
  });

  it("copy operativo aclara caja única, prueba sobre comercio real sin tarjeta y retención de 90 días", () => {
    expect(business.heroSubtitulo.toLowerCase()).toContain("celular");
    expect(business.heroSubtitulo).not.toContain("2 cajas");

    const oferta = beatPorId("planes");
    expect(oferta.garantia).toContain("90 días");
    const paso2 = oferta.empezar.steps[1];
    expect(paso2?.detail).not.toContain("nunca en tu caja real");
    expect(paso2?.detail.toLowerCase()).toContain("sin tarjeta");

    const faq = beatPorId("faq");
    const datosItem = faq.items.find((i) => i.q.includes("datos"));
    expect(datosItem?.a).toContain("90 días");
  });

  it("Q3/Q4/Q5: Plus aclara cupo IA 100/mes y rubro kiosco; planes y FAQ resumen Mercado Pago, Prueba vencida y alta autoservicio", () => {
    const plus = business.planes.find((p) => p.id === "plus")!;
    const plusTxt = plus.features.join(" ");
    expect(plusTxt).toContain("100");
    expect(plusTxt.toLowerCase()).toContain("kiosco");

    const oferta = beatPorId("planes");
    expect(oferta.nota).toContain("Mercado Pago");
    expect(oferta.nota).toContain("Pesos argentinos");
    expect(oferta.nota).toContain("10 días");
    expect(oferta.nota).toContain("30 días");
    expect(oferta.nota).toContain("90 días");

    const faq = beatPorId("faq");
    const altaItem = faq.items.find((i) => i.q.includes("alta"));
    expect(altaItem?.a).toContain("/alta");
    const pruebaItem = faq.items.find((i) => i.q.includes("prueba"));
    expect(pruebaItem?.a).toContain("Mercado Pago");
    expect(pruebaItem?.a).toContain("10 días");
    expect(pruebaItem?.a).toContain("30 días");
  });
});

describe("Q7: Avisos legales en /alta y formularios públicos", () => {
  it("alta.astro, Contacto.astro (consulta y newsletter) y Planes.astro (Consulta Pro) enlazan /terminos y /privacidad", () => {
    const alta = src("pages/alta.astro");
    expect(alta).toContain('href="/terminos"');
    expect(alta).toContain('href="/privacidad"');

    const contacto = src("components/sections/Contacto.astro");
    const contactoForm = contacto.slice(
      contacto.indexOf('action="/api/contacto"'),
      contacto.indexOf('action="/api/newsletter"'),
    );
    expect(contactoForm).toContain('href="/terminos"');
    expect(contactoForm).toContain('href="/privacidad"');

    const newsletterForm = contacto.slice(
      contacto.indexOf('action="/api/newsletter"'),
      contacto.indexOf('aria-label="Información legal"'),
    );
    expect(newsletterForm).toContain('href="/terminos"');
    expect(newsletterForm).toContain('href="/privacidad"');
    expect(newsletterForm.toLowerCase()).toMatch(/dar.*de baja|baja/);

    const planes = src("components/sections/Planes.astro");
    const modalPro = planes.slice(planes.indexOf('id="consulta-pro-form"'));
    expect(modalPro).toContain('href="/terminos"');
    expect(modalPro).toContain('href="/privacidad"');
  });
});

describe("Ticket 03: Puerta de autenticación Google en el alta desde planes (/alta)", () => {
  it("destinoLogin permite next=/alta, /alta?plan=basico y /alta?plan=plus y rechaza otros destinos", () => {
    for (const next of ["/alta", "/alta?plan=basico", "/alta?plan=plus"]) {
      expect(
        destinoLogin({ next, esAdmin: false, tenantId: null, rol: null }),
      ).toEqual({ url: next, recorrido: "alta" });
    }
    expect(
      destinoLogin({ next: "//evil.com", esAdmin: false, tenantId: null, rol: null }),
    ).toEqual({ url: "/?alta=pendiente", recorrido: "alta" });
    expect(
      destinoLogin({ next: "/alta?plan=pro", esAdmin: false, tenantId: null, rol: null }),
    ).toEqual({ url: "/?alta=pendiente", recorrido: "alta" });
  });

  it("alta.astro exige sesión con resolverSesion y redirige a /api/auth/login conservando el plan", () => {
    const alta = src("pages/alta.astro");
    expect(alta).toContain("resolverSesion(Astro.request)");
    expect(alta).toContain("/api/auth/login?next=");
  });

  it("GET /api/auth/login?next=/alta?plan=plus guarda __Host-oauth-next=/alta?plan=plus", async () => {
    const prevId = process.env.GOOGLE_LOGIN_CLIENT_ID;
    const prevSec = process.env.GOOGLE_LOGIN_CLIENT_SECRET;
    const prevRed = process.env.GOOGLE_LOGIN_REDIRECT;
    process.env.GOOGLE_LOGIN_CLIENT_ID = "client-test";
    process.env.GOOGLE_LOGIN_CLIENT_SECRET = "secret-test";
    process.env.GOOGLE_LOGIN_REDIRECT = "https://example.com/api/auth/callback";
    try {
      const r = await getAuthLogin(ctx("http://x/api/auth/login?next=%2Falta%3Fplan%3Dplus"));
      expect(r.status).toBe(302);
      const setCookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get("set-cookie") ?? ""];
      expect(setCookies.join(";")).toContain("__Host-oauth-next=%2Falta%3Fplan%3Dplus");
    } finally {
      if (prevId === undefined) delete process.env.GOOGLE_LOGIN_CLIENT_ID;
      else process.env.GOOGLE_LOGIN_CLIENT_ID = prevId;
      if (prevSec === undefined) delete process.env.GOOGLE_LOGIN_CLIENT_SECRET;
      else process.env.GOOGLE_LOGIN_CLIENT_SECRET = prevSec;
      if (prevRed === undefined) delete process.env.GOOGLE_LOGIN_REDIRECT;
      else process.env.GOOGLE_LOGIN_REDIRECT = prevRed;
    }
  });
});

describe("Ticket 04: Prueba real de 14 días con plan activo en POST /api/onboarding/alta", () => {
  beforeEach(() => {
    resetStore();
  });

  it("alta con plan=plus crea tenant con esDemo=false, prueba de 14 días activa y suscripción en estado prueba", async () => {
    const ahora = new Date();
    const s = crearSesion({ googleSub: "dueno-prueba-14", tenantId: null, ahora });
    control.sessions.set(s.registro.idHash, {
      idHash: s.registro.idHash,
      googleSub: "dueno-prueba-14",
      tenantId: null,
      expiraAt: s.registro.expiraAt,
      expiraAbsoluta: s.registro.expiraAbsoluta,
      lastSeenAt: ahora.toISOString(),
      reauthAt: ahora.toISOString(),
    });

    const r = await postAlta(
      ctx("http://x/api/onboarding/alta", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: `__Host-sesion=${s.idPlano}` },
        body: {
          nombre_comercio: "Kiosco Prueba Real",
          rubro: "kiosco",
          numero: "11 5555-1234",
          opt_in: true,
          plan: "plus",
        },
      }),
    );
    expect(r.status).toBe(201);
    const j = (await r.json()) as { tenant_id: string };
    const tenant = control.tenants.get(j.tenant_id);
    expect(tenant?.esDemo).toBe(false);
    expect(tenant?.plan).toBe("plus");

    const prueba = evaluarPrueba({
      esDemo: tenant?.esDemo,
      trialHasta: tenant?.trialHasta,
      ahora,
    });
    expect(prueba.en_prueba).toBe(true);
    expect(prueba.dias_restantes).toBeGreaterThanOrEqual(9);

    const sub = await leerSuscripcionActiva(j.tenant_id);
    expect(sub).not.toBeNull();
    expect(sub?.planId).toBe("plus");
    expect(sub?.estadoCobro).toBe("prueba");

    const incIa = await planIncluye(j.tenant_id, "asistente_ia");
    expect(incIa.incluida).toBe(true);
    expect(incIa.planId).toBe("plus");

    const incArca = await planIncluye(j.tenant_id, "facturacion_arca");
    expect(incArca.incluida).toBe(false);
  });
});

describe("Ticket 05: Plan Pro 'A medida' sin autoservicio en el panel del Dueño", () => {
  beforeEach(() => {
    resetStore();
  });

  function sesionDueno(tenantId: string) {
    const ahora = new Date();
    const googleSub = "dueno-pro-test";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Pro",
      slug: "kiosco-pro",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: googleSub,
      esDemo: false,
      rubro: "kiosco",
    });
    control.users.set(googleSub, {
      googleSub,
      email: "dueno@kiosco.test",
      emailVerificado: true,
      nombre: "Dueño",
    });
    control.memberships.set(`m-${tenantId}`, {
      id: `m-${tenantId}`,
      tenantId,
      googleSub,
      rol: "dueno",
      estado: "activo",
      permisos: [],
    });
    const s = crearSesion({ googleSub, tenantId, ahora });
    control.sessions.set(s.registro.idHash, {
      idHash: s.registro.idHash,
      googleSub,
      tenantId,
      expiraAt: s.registro.expiraAt,
      expiraAbsoluta: s.registro.expiraAbsoluta,
      lastSeenAt: ahora.toISOString(),
      reauthAt: ahora.toISOString(),
    });
    return s.idPlano;
  }

  it("vistaPlan excluye 'pro' de otros_planes e incluye el plan actual durante la prueba para poder suscribirse", () => {
    for (const planId of [null, "basico", "plus"] as const) {
      const v = vistaPlan({
        planId,
        catalogo: PLANES_ARS,
        consultasAsistenteMes: 0,
        hoy: parseFechaAR("2026-10-15")!,
      });
      expect(v.otros_planes.some((p) => p.id === "pro")).toBe(false);
    }

    const vPrueba = vistaPlan({
      planId: "basico",
      catalogo: PLANES_ARS,
      consultasAsistenteMes: 0,
      hoy: parseFechaAR("2026-10-15")!,
      estadoCobro: "prueba",
      trialHasta: "2026-10-29",
    });
    expect(vPrueba.otros_planes.map((p) => p.id)).toEqual(["basico", "plus"]);
    expect(
      accionPlanDestino({
        planActualId: "basico",
        precioActualArs: 20000,
        destino: vPrueba.otros_planes[0]!,
      }).tipo,
    ).toBe("suscribir");
  });

  it("POST /api/plan/suscribir y /api/plan/cambiar rechazan plan 'pro' con 403", async () => {
    const cookie = `__Host-sesion=${sesionDueno("t-pro-block")}`;
    const rSub = await postSuscribir(
      ctx("http://x/api/plan/suscribir", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: { plan: "pro" },
      }),
    );
    expect(rSub.status).toBe(403);

    const rCam = await postCambiar(
      ctx("http://x/api/plan/cambiar", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: { plan: "pro" },
      }),
    );
    expect(rCam.status).toBe(403);
  });

  it("AjustesPlan.astro ofrece consulta comercial para Plan Pro a medida", () => {
    const astro = src("pages/panel/_secciones/AjustesPlan.astro");
    expect(astro).toContain("Plan Pro");
    expect(astro).toMatch(/a medida/i);
    expect(astro).toContain("wa.me/");
  });
});

describe("Ticket 06: Upgrades reales de plan vía Mercado Pago en POST /api/plan/cambiar", () => {
  beforeEach(() => {
    resetStore();
    reiniciarBillingProvider();
  });

  it("upgrade de basico a plus inicia checkout real de Mercado Pago y devuelve init_point", async () => {
    const ahora = new Date();
    const googleSub = "dueno-mp-upgrade";
    const tenantId = "t-mp-upgrade";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco MP",
      slug: "kiosco-mp",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: googleSub,
      esDemo: false,
      rubro: "kiosco",
    });
    control.users.set(googleSub, {
      googleSub,
      email: "dueno-mp@kiosco.test",
      emailVerificado: true,
      nombre: "Dueño MP",
    });
    control.memberships.set("m-mp-1", {
      id: "m-mp-1",
      tenantId,
      googleSub,
      rol: "dueno",
      estado: "activo",
      permisos: [],
    });
    const s = crearSesion({ googleSub, tenantId, ahora });
    control.sessions.set(s.registro.idHash, {
      idHash: s.registro.idHash,
      googleSub,
      tenantId,
      expiraAt: s.registro.expiraAt,
      expiraAbsoluta: s.registro.expiraAbsoluta,
      lastSeenAt: ahora.toISOString(),
      reauthAt: ahora.toISOString(),
    });
    await crearProveedorCobro().crearSuscripcion({ tenantId, planId: "basico" });

    const llamados: Array<{ tenantId: string; planId: string; payerEmail: string }> = [];
    const handler = crearPostPlanCambiar({
      solicitarSuscripcion: async (args) => {
        llamados.push({ tenantId: args.tenantId, planId: args.planId, payerEmail: args.payerEmail });
        return {
          ok: true,
          preapprovalId: "pre-up-123",
          initPoint: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-up-123",
        };
      },
    });

    const r = await handler(
      ctx("http://x/api/plan/cambiar", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: `__Host-sesion=${s.idPlano}` },
        body: { plan: "plus" },
      }),
    );
    expect(r.status).toBe(201);
    const j = (await r.json()) as {
      efecto: string;
      plan_destino: string;
      preapproval_id: string;
      init_point: string;
    };
    expect(j.efecto).toBe("requiere_checkout");
    expect(j.plan_destino).toBe("plus");
    expect(j.preapproval_id).toBe("pre-up-123");
    expect(j.init_point).toContain("mercadopago.com.ar");
    expect(llamados).toEqual([
      { tenantId, planId: "plus", payerEmail: "dueno-mp@kiosco.test" },
    ]);
  });

  it("upgrade maneja mp_sin_credenciales (503), mp_no_disponible (502) y falta de email (422)", async () => {
    const ahora = new Date();
    const googleSub = "dueno-mp-err";
    const tenantId = "t-mp-err";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Err",
      slug: "kiosco-err",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: googleSub,
      esDemo: false,
      rubro: "kiosco",
    });
    control.memberships.set("m-mp-err", {
      id: "m-mp-err",
      tenantId,
      googleSub,
      rol: "dueno",
      estado: "activo",
      permisos: [],
    });
    const s = crearSesion({ googleSub, tenantId, ahora });
    control.sessions.set(s.registro.idHash, {
      idHash: s.registro.idHash,
      googleSub,
      tenantId,
      expiraAt: s.registro.expiraAt,
      expiraAbsoluta: s.registro.expiraAbsoluta,
      lastSeenAt: ahora.toISOString(),
      reauthAt: ahora.toISOString(),
    });
    await crearProveedorCobro().crearSuscripcion({ tenantId, planId: "basico" });

    const rSinEmail = await crearPostPlanCambiar()(
      ctx("http://x/api/plan/cambiar", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: `__Host-sesion=${s.idPlano}` },
        body: { plan: "plus" },
      }),
    );
    expect(rSinEmail.status).toBe(422);

    control.users.set(googleSub, {
      googleSub,
      email: "err@kiosco.test",
      emailVerificado: true,
      nombre: "Err",
    });

    const r503 = await crearPostPlanCambiar({
      solicitarSuscripcion: async () => ({ ok: false, motivo: "sin_credenciales" }),
    })(
      ctx("http://x/api/plan/cambiar", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: `__Host-sesion=${s.idPlano}` },
        body: { plan: "plus" },
      }),
    );
    expect(r503.status).toBe(503);

    const r502 = await crearPostPlanCambiar({
      solicitarSuscripcion: async () => ({ ok: false, motivo: "http" }),
    })(
      ctx("http://x/api/plan/cambiar", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: `__Host-sesion=${s.idPlano}` },
        body: { plan: "plus" },
      }),
    );
    expect(r502.status).toBe(502);
  });
});

describe("Ticket 07: Backend propio de Contacto y Newsletter con Postgres y Resend", () => {
  beforeEach(() => {
    limpiarContactoLandingMemoria();
    resetRateLimitContacto();
    resetRateLimitNewsletter();
  });

  it("POST /api/contacto valida, persiste y notifica por Resend al admin", async () => {
    const enviados: EmailEnvio[] = [];
    const emailProvider: EmailProvider = {
      async send(envio) {
        enviados.push(envio);
        return { ok: true, providerMessageId: "msg-1" };
      },
    };
    const handler = crearPostContacto({
      emailProvider,
      adminEmail: "admin@inventario.test",
    });

    const bad = await handler(
      ctx("http://x/api/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { nombre: "A", email: "no-es-email", mensaje: "ok" },
      }),
    );
    expect(bad.status).toBe(422);

    const ok = await handler(
      ctx("http://x/api/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: {
          nombre: "Marta",
          email: "marta@kiosco.test",
          mensaje: "Quiero una demo para mi kiosco.",
        },
      }),
    );
    expect(ok.status).toBe(201);
    const contactos = await listarContactosLanding();
    expect(contactos).toHaveLength(1);
    expect(contactos[0]?.email).toBe("marta@kiosco.test");
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.para).toBe("admin@inventario.test");
    expect(enviados[0]?.replyTo).toBe("marta@kiosco.test");
  });

  it("POST /api/newsletter valida email, persiste y notifica por Resend al admin", async () => {
    const enviados: EmailEnvio[] = [];
    const emailProvider: EmailProvider = {
      async send(envio) {
        enviados.push(envio);
        return { ok: true, providerMessageId: "msg-2" };
      },
    };
    const handler = crearPostNewsletter({
      emailProvider,
      adminEmail: "admin@inventario.test",
    });

    const bad = await handler(
      ctx("http://x/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { email: "invalido" },
      }),
    );
    expect(bad.status).toBe(422);

    const ok = await handler(
      ctx("http://x/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { email: "lector@kiosco.test" },
      }),
    );
    expect(ok.status).toBe(201);
    const subs = await listarNewsletterLanding();
    expect(subs).toHaveLength(1);
    expect(subs[0]?.email).toBe("lector@kiosco.test");
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.para).toBe("admin@inventario.test");
    expect(enviados[0]?.asunto).toBe("Nueva suscripción a la newsletter");
    expect(enviados[0]?.html).toContain("Se suscribió a la newsletter:");

    const conComilla = await handler(
      ctx("http://x/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { email: "o'connor@kiosco.test" },
      }),
    );
    expect(conComilla.status).toBe(201);
    expect(enviados).toHaveLength(2);
    expect(enviados[1]?.html).toContain("<strong>o&#39;connor@kiosco.test</strong>");
    expect(enviados[1]?.html).not.toContain("o'connor@kiosco.test");
    expect(escaparHtml(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  });

  it("POST /api/contacto y /api/newsletter manejan honeypot, rate limit 429 y fallo de Resend", async () => {
    const failingEmail: EmailProvider = {
      async send() {
        throw new Error("resend down");
      },
    };
    const contactoHandler = crearPostContacto({
      emailProvider: failingEmail,
      adminEmail: "admin@inventario.test",
    });

    const bot = await contactoHandler(
      ctx("http://x/api/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "1.2.3.4" },
        body: { nombre: "Bot", email: "bot@spam.test", mensaje: "hola mundo", _gotcha: "soy-bot" },
      }),
    );
    expect(bot.status).toBe(200);
    expect(await listarContactosLanding()).toHaveLength(0);

    const okEvenIfResendFails = await contactoHandler(
      ctx("http://x/api/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "1.2.3.4" },
        body: { nombre: "Real", email: "real@kiosco.test", mensaje: "Consulta real." },
      }),
    );
    expect(okEvenIfResendFails.status).toBe(201);
    expect(await listarContactosLanding()).toHaveLength(1);

    for (let i = 0; i < 3; i++) {
      await contactoHandler(
        ctx("http://x/api/contacto", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "1.2.3.4" },
          body: { nombre: "Real", email: "real@kiosco.test", mensaje: "Consulta." },
        }),
      );
    }
    const limited = await contactoHandler(
      ctx("http://x/api/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "1.2.3.4" },
        body: { nombre: "Real", email: "real@kiosco.test", mensaje: "Consulta 6." },
      }),
    );
    expect(limited.status).toBe(429);
  });

  it("Contacto.astro usa /api/contacto y /api/newsletter sin Formspree", () => {
    const contacto = src("components/sections/Contacto.astro");
    expect(contacto).toContain("/api/contacto");
    expect(contacto).toContain("/api/newsletter");
    expect(contacto).not.toContain("formspree.io");
  });
});

describe("Ticket 08: Checklist de diagnóstico conectado al formulario de Contacto", () => {
  it("formatearResumenChecklist arma el resumen con ítems cubiertos, pendientes y vacío", () => {
    const texto = formatearResumenChecklist([
      { label: "Sé cuánto stock tengo ahora mismo.", checked: true },
      { label: "El cierre de turno me lleva minutos.", checked: false },
    ]);
    expect(texto).toContain("Ya tengo");
    expect(texto).toContain("Sé cuánto stock tengo ahora mismo.");
    expect(texto).toContain("Me falta");
    expect(texto).toContain("El cierre de turno me lleva minutos.");

    const vacio = formatearResumenChecklist([]);
    expect(vacio).toBe("Mi checklist de mostrador:");

    const todos = formatearResumenChecklist([{ label: "Todo", checked: true }]);
    expect(todos).toContain("Ya tengo");
    expect(todos).not.toContain("Me falta");
  });

  it("Checklist.astro conecta las casillas y el CTA con #contacto-mensaje", () => {
    const checklist = src("components/sections/Checklist.astro");
    expect(checklist).toContain("data-checklist-item");
    expect(checklist).toContain("data-checklist-cta");
    expect(checklist).toContain("contacto-mensaje");
    expect(checklist).toContain("formatearResumenChecklist");
  });
});
