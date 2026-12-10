import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { getControlDb, getTenantDb } from "../src/lib/db.js";
import {
  actualizarBotFlagDb,
  codificarMetodoVincular,
  decodificarMetodoVincular,
} from "../src/lib/control-db.js";
import {
  normalizarNumeroE164Whatsapp,
  rehidratarWhatsappComercio,
  rehidratarWhatsappNumero,
  rehidratarWhatsappNumeros,
} from "../src/lib/rehidratar-whatsapp.js";
import { memberships, products, sessions, tenants, users, whatsappIdentities } from "../src/db/schema.js";
import { botTurnos, whatsappCodes, whatsappUsage } from "../src/db/schema-whatsapp.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { RESPUESTA_SIN_PERMISO_COSTO } from "../src/modules/auth/bot.js";
import { RESPUESTA_NO_VINCULADO } from "../src/modules/whatsapp/resolucion.js";
import type { PersonaVinculos } from "../src/modules/whatsapp/vinculos-panel.js";
import { POST as postVincularCode } from "../src/pages/api/whatsapp/vincular-code.js";
import { GET as getVinculos } from "../src/pages/api/whatsapp/vinculos.js";
import { POST as postDesvincular } from "../src/pages/api/whatsapp/desvincular.js";
import { POST as postWebhook } from "../src/pages/api/whatsapp/webhook.js";
import { POST as postEmpleadoVincular } from "../src/pages/api/onboarding/empleado-vincular.js";
import { GET as getOnboardingEstado } from "../src/pages/api/onboarding/estado.js";
import { POST as postOnboardingAlta } from "../src/pages/api/onboarding/alta.js";

const SECRET = "test-secret-rehidratar-wa";
let wamidSeq = 0;

function firmar(raw: string): string {
  return `sha256=${createHmac("sha256", SECRET).update(raw, "utf8").digest("hex")}`;
}

function sembrarSesionMemoria(sub: string, tenantId: string | null): string {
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
  return c.idPlano;
}

async function enviarMensajeWa(fromSinMas: string, texto: string): Promise<Response> {
  wamidSeq += 1;
  const raw = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: `wamid-rehid-${Date.now()}-${wamidSeq}`,
                  from: fromSinMas.replace(/^\+/, ""),
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  text: { body: texto },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  return postWebhook(
    ctx("http://x/api/whatsapp/webhook", {
      method: "POST",
      headers: { "X-Hub-Signature-256": firmar(raw) },
      body: raw,
    }),
  );
}

async function enviarEstadoWa(wamid: string, status: "delivered" | "read" | "failed", recipientSinMas: string): Promise<Response> {
  const raw = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              statuses: [
                {
                  id: wamid,
                  status,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  recipient_id: recipientSinMas.replace(/^\+/, ""),
                },
              ],
            },
          },
        ],
      },
    ],
  });
  return postWebhook(
    ctx("http://x/api/whatsapp/webhook", {
      method: "POST",
      headers: { "X-Hub-Signature-256": firmar(raw) },
      body: raw,
    }),
  );
}

describe("P10-106 unidad: codificación y rehidratación de WhatsApp con adaptadores inyectados", () => {
  beforeEach(() => {
    resetStore();
  });

  it("codifica y decodifica { tenantId, googleSub } en metodo sin aceptar formatos corruptos", () => {
    const raw = codificarMetodoVincular({ tenantId: "t-1", googleSub: "sub-1" });
    expect(decodificarMetodoVincular(raw)).toEqual({ tenantId: "t-1", googleSub: "sub-1" });
    expect(decodificarMetodoVincular("vincular")).toBeNull();
    expect(decodificarMetodoVincular("vincular:{mal")).toBeNull();
    expect(decodificarMetodoVincular('vincular:{"tenantId":""}')).toBeNull();
  });

  it("normaliza recipient_id sin '+' a formato E.164 con '+' y maneja estado vacío", () => {
    expect(normalizarNumeroE164Whatsapp("5493513592875")).toBe("+5493513592875");
    expect(normalizarNumeroE164Whatsapp("+5493513592875")).toBe("+5493513592875");
    expect(normalizarNumeroE164Whatsapp("   ")).toBe("");
  });

  it("estado vacío y fallo de base: no lanza ni inventa vínculos cuando la base falla o devuelve null", async () => {
    await expect(rehidratarWhatsappNumero("")).resolves.toBeUndefined();
    await expect(rehidratarWhatsappComercio("")).resolves.toBeUndefined();

    await expect(
      rehidratarWhatsappNumero("5493511112233", {
        leer: async () => {
          throw new BaseNoDisponible("caída");
        },
      }),
    ).resolves.toBeUndefined();
    await expect(
      rehidratarWhatsappComercio("t-1", async () => {
        throw new Error("timeout");
      }),
    ).resolves.toBeUndefined();

    expect(control.botLinks.size).toBe(0);
    expect(control.vincularCodes.size).toBe(0);
  });

  it("aislamiento por Comercio: rehidratarWhatsappComercio ignora filas de otro Comercio", async () => {
    await rehidratarWhatsappComercio("comercio-a", async () => ({
      vinculos: [
        { numero: "+5491111111111", tenantId: "comercio-a", googleSub: "sub-a", estado: "verificado" },
        { numero: "+5492222222222", tenantId: "comercio-b", googleSub: "sub-b", estado: "verificado" },
      ],
      codigos: [
        {
          numeroRegistrado: "+5491133333333",
          codigoHash: "hash-a",
          expiraEn: Date.now() + 60_000,
          usado: false,
          tenantId: "comercio-a",
          googleSub: "sub-a",
          intentosFallidos: 0,
        },
        {
          numeroRegistrado: "+5492244444444",
          codigoHash: "hash-b",
          expiraEn: Date.now() + 60_000,
          usado: false,
          tenantId: "comercio-b",
          googleSub: "sub-b",
          intentosFallidos: 0,
        },
      ],
      membresias: [
        { id: "m-a", tenantId: "comercio-a", googleSub: "sub-a", rol: "dueno", permisos: [], estado: "activo", puedeUsarBot: true },
        { id: "m-b", tenantId: "comercio-b", googleSub: "sub-b", rol: "dueno", permisos: [], estado: "activo", puedeUsarBot: true },
      ],
      usuarios: [],
    }));

    expect(control.botLinks.has("+5491111111111")).toBe(true);
    expect(control.botLinks.has("+5492222222222")).toBe(false);
    expect(control.vincularCodes.has("+5491133333333")).toBe(true);
    expect(control.vincularCodes.has("+5492244444444")).toBe(false);
    expect(control.memberships.has("m-a")).toBe(true);
    expect(control.memberships.has("m-b")).toBe(false);
  });

  it("deduplica números equivalentes con y sin '+' en rehidratarWhatsappNumeros", async () => {
    let lecturas = 0;
    await rehidratarWhatsappNumeros(["5493513592875", "+5493513592875", ""], {
      leer: async () => {
        lecturas += 1;
        return { vinculo: null, codigo: null, membresias: [] };
      },
      hidratarMembresias: async () => {},
      hidratarUsuario: async () => {},
    });
    expect(lecturas).toBe(1);
  });
});

const URL_A = process.env.PG_TEST_URL_A ?? "";
const URL_B = process.env.PG_TEST_URL_B ?? "";
const hayPG = Boolean(URL_A && URL_B);

describe.skipIf(!hayPG)("P10-106 integración Postgres: cold start serverless en webhook y panel WhatsApp", () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const subDuenoA = `sub-dueno-a-${randomUUID()}`;
  const subEmpleadoA = `sub-emp-a-${randomUUID()}`;
  const subDuenoB = `sub-dueno-b-${randomUUID()}`;
  const memDuenoA = randomUUID();
  const memEmpleadoA = randomUUID();
  const memDuenoB = randomUUID();

  const suf8 = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  const numDuenoA = `+54935${suf8}`;
  const numEmpleadoA = `+54911${suf8}`;
  const numEmpleadoAlta = `+54926${suf8}`;
  const numAltaComercio = `+54929${suf8}`;
  const subAltaC = `sub-alta-c-${randomUUID()}`;
  const tenantC = randomUUID();
  const codigoProductoA = `COD-WA-A-${suf8}`;
  const codigoProductoB = `COD-WA-B-${suf8}`;
  const wamidEntregaA = `wamid.entrega.a.${suf8}`;
  const wamidEntregaB = `wamid.entrega.b.${suf8}`;

  const envPrevio = new Map<string, string | undefined>();
  const clavesEnv = [
    "WHATSAPP_APP_SECRET",
    "CONTROL_DATABASE_URL",
    "TENANT_MODE",
    `TENANT_DATABASE_URL_${tenantA}`,
    `TENANT_DATABASE_URL_${tenantB}`,
    `TENANT_DATABASE_URL_${tenantC}`,
  ];

  beforeAll(async () => {
    for (const k of clavesEnv) envPrevio.set(k, process.env[k]);
    process.env.WHATSAPP_APP_SECRET = SECRET;
    process.env.CONTROL_DATABASE_URL = URL_A;
    process.env.TENANT_MODE = "multi";
    process.env[`TENANT_DATABASE_URL_${tenantA}`] = URL_A;
    process.env[`TENANT_DATABASE_URL_${tenantB}`] = URL_B;

    const controlDb = getControlDb();
    await controlDb.insert(users).values([
      { googleSub: subDuenoA, email: `dueno-a-${suf8}@modoops.test`, emailVerificado: true, nombre: "Dueño A" },
      { googleSub: subEmpleadoA, email: `emp-a-${suf8}@modoops.test`, emailVerificado: true, nombre: "Empleado A" },
      { googleSub: subDuenoB, email: `dueno-b-${suf8}@modoops.test`, emailVerificado: true, nombre: "Dueño B" },
      { googleSub: subAltaC, email: `alta-c-${suf8}@modoops.test`, emailVerificado: true, nombre: "Dueño C" },
    ]);
    await controlDb.insert(tenants).values([
      {
        id: tenantA,
        nombreComercio: "Almacén Norte",
        slug: `almacen-norte-${suf8}`,
        estado: "activo",
        plan: "basico",
        moneda: "ARS",
        ownerGoogleSub: subDuenoA,
        esDemo: false,
      },
      {
        id: tenantB,
        nombreComercio: "Ferretería Sur",
        slug: `ferreteria-sur-${suf8}`,
        estado: "activo",
        plan: "basico",
        moneda: "ARS",
        ownerGoogleSub: subDuenoB,
        esDemo: false,
      },
    ]);
    await controlDb.insert(memberships).values([
      { id: memDuenoA, tenantId: tenantA, googleSub: subDuenoA, rol: "dueno", permisos: [], estado: "activo", puedeUsarBot: true },
      { id: memEmpleadoA, tenantId: tenantA, googleSub: subEmpleadoA, rol: "empleado", permisos: [], estado: "activo", puedeUsarBot: true },
      { id: memDuenoB, tenantId: tenantB, googleSub: subDuenoB, rol: "dueno", permisos: [], estado: "activo", puedeUsarBot: true },
    ]);

    await conTenant(tenantA, async () => {
      const dbA = getTenantDb(tenantA);
      await dbA.insert(products).values({
        tenantId: tenantA,
        sku: codigoProductoA,
        nombre: "Yerba Canarias",
        precioCentavos: 450000n,
        stockActual: 12,
      });
      await dbA.insert(whatsappUsage).values({
        tenantId: tenantA,
        numeroE164: numDuenoA,
        wamid: wamidEntregaA,
        tipo: "plantilla",
        plantilla: "alerta_stock_bajo",
        estado: "enviado",
      });
    });

    await conTenant(tenantB, async () => {
      const dbB = getTenantDb(tenantB);
      await dbB.insert(products).values({
        tenantId: tenantB,
        sku: codigoProductoB,
        nombre: "Taladro Percutor",
        precioCentavos: 9900000n,
        stockActual: 4,
      });
      await dbB.insert(whatsappUsage).values({
        tenantId: tenantB,
        numeroE164: numDuenoA,
        wamid: wamidEntregaB,
        tipo: "plantilla",
        plantilla: "alerta_stock_bajo",
        estado: "enviado",
      });
    });
  });

  afterAll(async () => {
    try {
      const controlDb = getControlDb();
      await controlDb
        .delete(whatsappCodes)
        .where(inArray(whatsappCodes.numeroE164, [numDuenoA, numEmpleadoA, numEmpleadoAlta, numAltaComercio]));
      await controlDb.delete(whatsappIdentities).where(inArray(whatsappIdentities.tenantId, [tenantA, tenantB, tenantC]));
      await controlDb.delete(sessions).where(inArray(sessions.googleSub, [subDuenoA, subEmpleadoA, subDuenoB, subAltaC]));
      await controlDb.delete(memberships).where(inArray(memberships.tenantId, [tenantA, tenantB, tenantC]));
      await controlDb
        .update(tenants)
        .set({ ownerGoogleSub: null, estado: "baja" })
        .where(inArray(tenants.id, [tenantA, tenantB, tenantC]));
      await controlDb.delete(tenants).where(eq(tenants.id, tenantB));
      await controlDb.delete(users).where(inArray(users.googleSub, [subDuenoA, subEmpleadoA, subDuenoB, subAltaC]));

      await conTenant(tenantA, async () => {
        const dbA = getTenantDb(tenantA);
        await dbA.delete(botTurnos).where(eq(botTurnos.tenantId, tenantA));
        await dbA.delete(whatsappUsage).where(eq(whatsappUsage.wamid, wamidEntregaA));
        await dbA.delete(products).where(eq(products.sku, codigoProductoA));
      });
      await conTenant(tenantB, async () => {
        const dbB = getTenantDb(tenantB);
        await dbB.delete(botTurnos).where(eq(botTurnos.tenantId, tenantB));
        await dbB.delete(whatsappUsage).where(eq(whatsappUsage.wamid, wamidEntregaB));
        await dbB.delete(products).where(eq(products.sku, codigoProductoB));
      });
    } finally {
      for (const [k, v] of envPrevio) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      resetStore();
    }
  });

  it("completa VINCULAR, consulta aislada por Comercio y estado de entrega tras cold starts (resetStore)", async () => {
    // Instancia web A: el Dueño genera el código VINCULAR
    resetStore();
    control.tenants.set(tenantA, {
      id: tenantA,
      nombreComercio: "Almacén Norte",
      slug: `almacen-norte-${suf8}`,
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: subDuenoA,
      esDemo: false,
    });
    control.memberships.set(memDuenoA, {
      id: memDuenoA,
      tenantId: tenantA,
      googleSub: subDuenoA,
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    const cookieDueno = sembrarSesionMemoria(subDuenoA, tenantA);

    const resCode = await postVincularCode(
      ctx("http://x/api/whatsapp/vincular-code", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${cookieDueno}` },
        body: { tenant_id: tenantA, numero: numDuenoA },
      }),
    );
    expect(resCode.status).toBe(201);
    const { codigo } = (await resCode.json()) as { codigo: string };
    expect(codigo).toMatch(/^\d{6}$/);

    // Cold start completo: la instancia del webhook arranca con memoria vacía
    resetStore();
    expect(control.vincularCodes.size).toBe(0);
    expect(control.botLinks.size).toBe(0);
    expect(control.memberships.size).toBe(0);

    const resVincular = await enviarMensajeWa(numDuenoA, `VINCULAR ${codigo}`);
    expect(resVincular.status).toBe(200);
    expect((await resVincular.json()) as Record<string, unknown>).toMatchObject({
      ok: true,
      accion: "vincular_ok",
    });

    // Otro cold start: reutilizar el mismo código debe fallar como "usado"
    resetStore();
    const resReplay = await enviarMensajeWa(numDuenoA, `VINCULAR ${codigo}`);
    expect((await resReplay.json()) as Record<string, unknown>).toMatchObject({
      ok: true,
      accion: "vincular_error",
      motivo: "usado",
    });

    // Cold start en consulta: responde del catálogo de Comercio A y nunca ve productos de Comercio B
    resetStore();
    const resStockA = await enviarMensajeWa(numDuenoA, "precio Yerba Canarias");
    const jsonStockA = (await resStockA.json()) as { ok: boolean; accion: string; respuesta: string };
    expect(jsonStockA.ok).toBe(true);
    expect(jsonStockA.accion).toBe("consulta");
    expect(jsonStockA.respuesta).toContain("Yerba Canarias");

    const resStockAjeno = await enviarMensajeWa(numDuenoA, "precio Taladro Percutor");
    const jsonStockAjeno = (await resStockAjeno.json()) as { respuesta: string };
    expect(jsonStockAjeno.respuesta).not.toContain("99.000");
    expect(jsonStockAjeno.respuesta).toContain("Almacén Norte");

    // Cold start en estado de entrega: Meta envía recipient_id SIN '+' ("549...")
    resetStore();
    const recipientSinMas = numDuenoA.slice(1);
    expect(recipientSinMas.startsWith("+")).toBe(false);
    const resEstado = await enviarEstadoWa(wamidEntregaA, "delivered", recipientSinMas);
    expect((await resEstado.json()) as Record<string, unknown>).toEqual({ ok: true, estados: 1 });

    const [usoA] = await conTenant(tenantA, () =>
      getTenantDb(tenantA).select().from(whatsappUsage).where(eq(whatsappUsage.wamid, wamidEntregaA)),
    );
    expect(usoA?.estado).toBe("entregado");
    expect(usoA?.entregadoEn).not.toBeNull();

    // Comercio B permanece intacto
    const [usoB] = await conTenant(tenantB, () =>
      getTenantDb(tenantB).select().from(whatsappUsage).where(eq(whatsappUsage.wamid, wamidEntregaB)),
    );
    expect(usoB?.estado).toBe("enviado");
  });

  it("permisos por rol (Dueño vs Empleado) y refresco de puedeUsarBot/desvincular entre instancias", async () => {
    // Instancia web: el Empleado genera su código y vincula en otra instancia
    resetStore();
    control.tenants.set(tenantA, {
      id: tenantA,
      nombreComercio: "Almacén Norte",
      slug: `almacen-norte-${suf8}`,
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: subDuenoA,
      esDemo: false,
    });
    control.memberships.set(memEmpleadoA, {
      id: memEmpleadoA,
      tenantId: tenantA,
      googleSub: subEmpleadoA,
      rol: "empleado",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    const cookieEmp = sembrarSesionMemoria(subEmpleadoA, tenantA);
    const resCodeEmp = await postVincularCode(
      ctx("http://x/api/whatsapp/vincular-code", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${cookieEmp}` },
        body: { tenant_id: tenantA, numero: numEmpleadoA },
      }),
    );
    expect(resCodeEmp.status).toBe(201);
    const { codigo: codigoEmp } = (await resCodeEmp.json()) as { codigo: string };

    // Cold start -> VINCULAR del Empleado
    resetStore();
    const vincEmp = await enviarMensajeWa(numEmpleadoA, `VINCULAR ${codigoEmp}`);
    expect((await vincEmp.json()) as Record<string, unknown>).toMatchObject({ accion: "vincular_ok" });

    // Cold start -> Empleado pregunta por Costo: se le niega por rol rehidratado
    resetStore();
    const resCostoEmp = await enviarMensajeWa(numEmpleadoA, "cuánto me cuesta la Yerba Canarias");
    expect((await resCostoEmp.json()) as Record<string, unknown>).toMatchObject({
      accion: "consulta",
      respuesta: RESPUESTA_SIN_PERMISO_COSTO,
    });

    // En otra instancia el Dueño apaga puede_usar_bot en la DB; la instancia tibia debe enterarse
    await actualizarBotFlagDb(memEmpleadoA, false);
    const resDeshab = await enviarMensajeWa(numEmpleadoA, "precio Yerba Canarias");
    expect((await resDeshab.json()) as Record<string, unknown>).toMatchObject({
      accion: "consulta",
      respuesta: RESPUESTA_NO_VINCULADO,
    });

    // Rehabilitamos y verificamos GET /api/whatsapp/vinculos + POST /api/whatsapp/desvincular en cold start
    await actualizarBotFlagDb(memEmpleadoA, true);
    resetStore();
    control.tenants.set(tenantA, {
      id: tenantA,
      nombreComercio: "Almacén Norte",
      slug: `almacen-norte-${suf8}`,
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: subDuenoA,
      esDemo: false,
    });
    control.memberships.set(memDuenoA, {
      id: memDuenoA,
      tenantId: tenantA,
      googleSub: subDuenoA,
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    const cookieDuenoCold = sembrarSesionMemoria(subDuenoA, tenantA);

    const resVinculos = await getVinculos(
      ctx("http://x/api/whatsapp/vinculos", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${cookieDuenoCold}` },
      }),
    );
    expect(resVinculos.status).toBe(200);
    const jsonVinculos = (await resVinculos.json()) as { personas: PersonaVinculos[] };
    expect(jsonVinculos.personas.find((p) => p.google_sub === subDuenoA)?.telefonos[0]?.estado).toBe("vinculado");
    expect(jsonVinculos.personas.find((p) => p.google_sub === subEmpleadoA)?.telefonos[0]?.estado).toBe("vinculado");

    // Cold start -> Dueño desvincula al Empleado
    resetStore();
    control.tenants.set(tenantA, {
      id: tenantA,
      nombreComercio: "Almacén Norte",
      slug: `almacen-norte-${suf8}`,
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: subDuenoA,
      esDemo: false,
    });
    control.memberships.set(memDuenoA, {
      id: memDuenoA,
      tenantId: tenantA,
      googleSub: subDuenoA,
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    const cookieDesv = sembrarSesionMemoria(subDuenoA, tenantA);
    const resDesv = await postDesvincular(
      ctx("http://x/api/whatsapp/desvincular", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${cookieDesv}` },
        body: { numero: numEmpleadoA, tenant_id: tenantA },
      }),
    );
    expect(resDesv.status).toBe(200);

    // Cold start en webhook: el Empleado desvinculado ya no accede a datos
    resetStore();
    const resPostRevoc = await enviarMensajeWa(numEmpleadoA, "precio Yerba Canarias");
    expect((await resPostRevoc.json()) as Record<string, unknown>).toMatchObject({
      accion: "consulta",
      respuesta: RESPUESTA_NO_VINCULADO,
    });
  });

  it("cubre rutas del Cuestionario de configuración (empleado-vincular, estado, alta) y bordes de Spec tras cold start", async () => {
    // 1. empleado-vincular en cold start rechaza con 409 un número ya vinculado al Dueño en DB
    resetStore();
    control.tenants.set(tenantA, {
      id: tenantA,
      nombreComercio: "Almacén Norte",
      slug: `almacen-norte-${suf8}`,
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: subDuenoA,
      esDemo: false,
    });
    control.memberships.set(memEmpleadoA, {
      id: memEmpleadoA,
      tenantId: tenantA,
      googleSub: subEmpleadoA,
      rol: "empleado",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    const cookieEmp = sembrarSesionMemoria(subEmpleadoA, tenantA);

    const resOcupado = await postEmpleadoVincular(
      ctx("http://x/api/onboarding/empleado-vincular", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${cookieEmp}` },
        body: { tenant_id: tenantA, numero: numDuenoA },
      }),
    );
    expect(resOcupado.status).toBe(409);

    // 2. empleado-vincular persiste el código; un código más nuevo con otro metodo ("codigo_verificacion") no lo oculta
    const resNuevo = await postEmpleadoVincular(
      ctx("http://x/api/onboarding/empleado-vincular", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${cookieEmp}` },
        body: { tenant_id: tenantA, numero: numEmpleadoAlta },
      }),
    );
    expect(resNuevo.status).toBe(201);
    const { codigo: codigoEmpAlta } = (await resNuevo.json()) as { codigo: string };

    await getControlDb().insert(whatsappCodes).values({
      numeroE164: numEmpleadoAlta,
      codigoHash: "otro-hash-verificacion",
      metodo: "codigo_verificacion",
      expiraEn: new Date(Date.now() + 600_000),
      createdAt: new Date(Date.now() + 5_000),
    });

    resetStore();
    const resVincAlt = await enviarMensajeWa(numEmpleadoAlta, `VINCULAR ${codigoEmpAlta}`);
    expect((await resVincAlt.json()) as Record<string, unknown>).toMatchObject({ ok: true, accion: "vincular_ok" });

    // 3. GET /api/onboarding/estado en cold start reporta whatsapp.verificado: true desde DB
    resetStore();
    control.tenants.set(tenantA, {
      id: tenantA,
      nombreComercio: "Almacén Norte",
      slug: `almacen-norte-${suf8}`,
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: subDuenoA,
      esDemo: false,
    });
    control.memberships.set(memDuenoA, {
      id: memDuenoA,
      tenantId: tenantA,
      googleSub: subDuenoA,
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    const cookieEstado = sembrarSesionMemoria(subDuenoA, tenantA);
    const resEstadoOnb = await getOnboardingEstado(
      ctx(`http://x/api/onboarding/estado?tenant_id=${tenantA}`, {
        method: "GET",
        headers: { cookie: `__Host-sesion=${cookieEstado}` },
      }),
    );
    expect(resEstadoOnb.status).toBe(200);
    expect(((await resEstadoOnb.json()) as { whatsapp: { verificado: boolean } }).whatsapp.verificado).toBe(true);

    // 4. Instancia tibia: si una membresía se revoca en DB, GET /api/whatsapp/vinculos propaga estado "revocado"
    control.memberships.set(memEmpleadoA, {
      id: memEmpleadoA,
      tenantId: tenantA,
      googleSub: subEmpleadoA,
      rol: "empleado",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    await getControlDb().update(memberships).set({ estado: "revocado" }).where(eq(memberships.id, memEmpleadoA));
    const resVinculosPostRevoc = await getVinculos(
      ctx("http://x/api/whatsapp/vinculos", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${cookieEstado}` },
      }),
    );
    expect(resVinculosPostRevoc.status).toBe(200);
    const jsonPostRevoc = (await resVinculosPostRevoc.json()) as { personas: PersonaVinculos[] };
    expect(control.memberships.get(memEmpleadoA)?.estado).toBe("revocado");
    expect(jsonPostRevoc.personas.some((p) => p.google_sub === subEmpleadoA)).toBe(false);

    // 5. POST /api/onboarding/alta persiste el código VINCULAR en whatsapp_codes y sobrevive a resetStore
    resetStore();
    process.env[`TENANT_DATABASE_URL_${tenantC}`] = URL_A;
    control.users.set(subAltaC, { googleSub: subAltaC, email: `alta-c-${suf8}@modoops.test`, emailVerificado: true });
    const cookieAlta = sembrarSesionMemoria(subAltaC, null);
    const resAlta = await postOnboardingAlta(
      ctx("http://x/api/onboarding/alta", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${cookieAlta}` },
        body: {
          nombre_comercio: `Kiosco Alta ${suf8.slice(-4)}`,
          rubro: "kiosco",
          numero: numAltaComercio,
          opt_in: false,
        },
      }),
    );
    expect(resAlta.status).toBe(201);
    const jsonAlta = (await resAlta.json()) as { vincular: { codigo: string } | null };
    expect(jsonAlta.vincular?.codigo).toMatch(/^\d{6}$/);

    resetStore();
    await rehidratarWhatsappNumero(numAltaComercio);
    expect(control.vincularCodes.get(numAltaComercio)?.numeroRegistrado).toBe(numAltaComercio);
  });
});
