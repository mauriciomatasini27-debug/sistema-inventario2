import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { olvidarUsoIAMemoria } from "../src/lib/repos/ia-uso.js";
import {
  RETENCION_CONVERSACIONES_DIAS,
  crearRepoConversacionesIA,
  olvidarConversacionesIAMemoria,
} from "../src/lib/repos/ia-conversaciones.js";
import type { MensajeLLM, OpcionesCompletar } from "../src/modules/ia/proveedor.js";

const mocks = vi.hoisted(() => {
  const historialVisto: Array<readonly MensajeLLM[]> = [];
  const espia = {
    proveedor: "groq",
    modelo: "llama-3.3-70b-versatile",
    llamadas: 0,
    completar: async (mensajes: readonly MensajeLLM[], _opciones?: OpcionesCompletar) => {
      espia.llamadas += 1;
      historialVisto.push(mensajes);
      return {
        texto: `Respuesta #${espia.llamadas}`,
        tokensEntrada: 5,
        tokensSalida: 4,
      };
    },
  };
  return { espia, historialVisto, crearProveedor: vi.fn(() => espia) };
});

vi.mock("../src/modules/ia/proveedor.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/modules/ia/proveedor.js")>();
  return { ...real, crear_proveedor_llm_desde_env: mocks.crearProveedor };
});

const { POST, GET } = await import("../src/pages/api/asistente.js");

const AHORA = new Date();

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
}

function sesion(sub: string, tenantId: string | null): string {
  const c = crearSesion({ googleSub: sub, tenantId, ahora: AHORA });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: AHORA.toISOString(),
  });
  return `__Host-sesion=${c.idPlano}`;
}

async function sembrarComercio(id: string, subDueno: string, subEmpleado?: string) {
  control.users.set(subDueno, {
    googleSub: subDueno,
    email: `${subDueno}@test.local`,
    nombre: subDueno,
    emailVerificado: true,
  });
  control.tenants.set(id, {
    id,
    nombreComercio: id,
    slug: id,
    estado: "activo",
    plan: "pro",
    moneda: "ARS",
    ownerGoogleSub: subDueno,
    esDemo: false,
  });
  control.memberships.set(`${id}:${subDueno}`, {
    id: `m-${id}-${subDueno}`,
    tenantId: id,
    googleSub: subDueno,
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  if (subEmpleado) {
    control.users.set(subEmpleado, {
      googleSub: subEmpleado,
      email: `${subEmpleado}@test.local`,
      nombre: subEmpleado,
      emailVerificado: true,
    });
    control.memberships.set(`${id}:${subEmpleado}`, {
      id: `m-${id}-${subEmpleado}`,
      tenantId: id,
      googleSub: subEmpleado,
      rol: "empleado",
      permisos: [],
      estado: "activo",
    });
  }
  const prov = crearProveedorCobro();
  await prov.crearSuscripcion({
    tenantId: id,
    planId: "pro",
  });
}

describe("ia-s9 HTTP /api/asistente: conversaciones multi-turno y aislamiento", () => {
  beforeEach(async () => {
    singleSinDb();
    resetStore();
    olvidarPlanesEnMemoria();
    olvidarUsoIAMemoria();
    olvidarConversacionesIAMemoria();
    mocks.espia.llamadas = 0;
    mocks.historialVisto.length = 0;
    await sembrarComercio("t-1", "dueno-1", "emp-1");
    await sembrarComercio("t-2", "dueno-2");
  });

  afterEach(() => {
    singleSinDb();
  });

  it("crea conversación en el primer POST, reanuda con historial en el segundo y la lista en GET", async () => {
    const cookie = sesion("dueno-1", "t-1");

    const r1 = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ pregunta: "¿Cómo está la caja hoy?" }),
      }),
    );
    expect(r1.status).toBe(200);
    const body1 = (await r1.json()) as { conversacionId?: string; texto: string };
    expect(body1.conversacionId).toBeTruthy();

    const r2 = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          pregunta: "¿Y cuánto fue en efectivo?",
          conversacionId: body1.conversacionId,
        }),
      }),
    );
    expect(r2.status).toBe(200);
    const body2 = (await r2.json()) as { conversacionId?: string; texto: string };
    expect(body2.conversacionId).toBe(body1.conversacionId);

    // El segundo llamado al LLM recibió el turno 1 en el historial antes de la pregunta 2
    const msgs2 = mocks.historialVisto[1]!;
    expect(msgs2.map((m) => [m.rol, m.contenido])).toEqual([
      [msgs2[0]!.rol, msgs2[0]!.contenido],
      ["usuario", "¿Cómo está la caja hoy?"],
      ["asistente", "Respuesta #1"],
      ["usuario", "¿Y cuánto fue en efectivo?"],
    ]);

    const gList = await GET(ctx("http://localhost/api/asistente", { headers: { cookie } }));
    expect(gList.status).toBe(200);
    const listBody = (await gList.json()) as { conversaciones?: Array<{ id: string; titulo: string }> };
    expect(listBody.conversaciones).toHaveLength(1);
    expect(listBody.conversaciones![0]!.id).toBe(body1.conversacionId);

    const gOne = await GET(
      ctx(`http://localhost/api/asistente?conversacionId=${body1.conversacionId}`, {
        headers: { cookie },
      }),
    );
    expect(gOne.status).toBe(200);
    const oneBody = (await gOne.json()) as {
      conversacion?: { id: string; mensajes: Array<{ rol: string; contenido: string }> };
    };
    expect(oneBody.conversacion?.mensajes).toHaveLength(4);
  });

  it("impide leer o escribir conversaciones de otro usuario del mismo Comercio o de otro Comercio (404 sin llamar al LLM)", async () => {
    const cookieDueno1 = sesion("dueno-1", "t-1");
    const cookieEmp1 = sesion("emp-1", "t-1");
    const cookieDueno2 = sesion("dueno-2", "t-2");

    const r1 = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie: cookieDueno1, "content-type": "application/json" },
        body: JSON.stringify({ pregunta: "Ventas del mes" }),
      }),
    );
    const { conversacionId } = (await r1.json()) as { conversacionId: string };
    const llamadasAntes = mocks.espia.llamadas;

    for (const cookieAjena of [cookieEmp1, cookieDueno2]) {
      const gList = await GET(ctx("http://localhost/api/asistente", { headers: { cookie: cookieAjena } }));
      expect(gList.status).toBe(200);
      const listBody = (await gList.json()) as { conversaciones?: unknown[] };
      expect(listBody.conversaciones).toEqual([]);

      const gOne = await GET(
        ctx(`http://localhost/api/asistente?conversacionId=${conversacionId}`, {
          headers: { cookie: cookieAjena },
        }),
      );
      expect(gOne.status).toBe(404);

      const pFollow = await POST(
        ctx("http://localhost/api/asistente", {
          method: "POST",
          headers: { cookie: cookieAjena, "content-type": "application/json" },
          body: JSON.stringify({ pregunta: "Intruso", conversacionId }),
        }),
      );
      expect(pFollow.status).toBe(404);
    }

    expect(mocks.espia.llamadas).toBe(llamadasAntes);
  });

  it("mantiene ventana de 8 turnos (16 mensajes) al continuar una conversación larga vía HTTP", async () => {
    const cookie = sesion("dueno-1", "t-1");
    let conversacionId: string | undefined;

    for (let i = 1; i <= 10; i++) {
      const res = await POST(
        ctx("http://localhost/api/asistente", {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({
            pregunta: `Pregunta ${i}`,
            ...(conversacionId ? { conversacionId } : {}),
          }),
        }),
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as { conversacionId: string };
      conversacionId = data.conversacionId;
    }

    const r11 = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ pregunta: "Pregunta 11", conversacionId }),
      }),
    );
    expect(r11.status).toBe(200);

    const msgs11 = mocks.historialVisto[10]!;
    expect(msgs11).toHaveLength(18);
    expect(msgs11[1]).toEqual({ rol: "usuario", contenido: "Pregunta 3" });
    expect(msgs11[16]).toEqual({ rol: "asistente", contenido: "Respuesta #10" });
    expect(msgs11[17]).toEqual({ rol: "usuario", contenido: "Pregunta 11" });
  });

  it("rechaza conversacionId con formato inválido (400)", async () => {
    const cookie = sesion("dueno-1", "t-1");
    const gBad = await GET(
      ctx("http://localhost/api/asistente?conversacionId=no-es-uuid", { headers: { cookie } }),
    );
    expect(gBad.status).toBe(400);

    const pBad = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ pregunta: "Hola", conversacionId: "no-es-uuid" }),
      }),
    );
    expect(pBad.status).toBe(400);
  });

  it("devuelve lista vacía sin conversaciones previas y purga conversaciones con > 30 días en GET/POST", async () => {
    const cookie = sesion("dueno-1", "t-1");
    const gVacio = await GET(ctx("http://localhost/api/asistente", { headers: { cookie } }));
    expect(gVacio.status).toBe(200);
    const bodyVacio = (await gVacio.json()) as { conversaciones?: unknown[] };
    expect(bodyVacio.conversaciones).toEqual([]);

    const repo = crearRepoConversacionesIA();
    const viejaFecha = new Date(Date.now() - (RETENCION_CONVERSACIONES_DIAS + 1) * 86_400_000);
    const vieja = await repo.crearConversacion({
      tenantId: "t-1",
      userId: "dueno-1",
      titulo: "Consulta vencida",
      ahora: viejaFecha,
    });

    const gPurga = await GET(ctx("http://localhost/api/asistente", { headers: { cookie } }));
    expect(gPurga.status).toBe(200);
    const bodyPurga = (await gPurga.json()) as { conversaciones?: unknown[] };
    expect(bodyPurga.conversaciones).toEqual([]);

    const gVieja = await GET(
      ctx(`http://localhost/api/asistente?conversacionId=${vieja.id}`, { headers: { cookie } }),
    );
    expect(gVieja.status).toBe(404);

    const pVieja = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ pregunta: "Seguimiento", conversacionId: vieja.id }),
      }),
    );
    expect(pVieja.status).toBe(404);
  });

  it("responde 503 base_no_disponible si falla la base al persistir una conversación en modo multi", async () => {
    const cookie = sesion("dueno-1", "t-1");
    process.env.TENANT_MODE = "multi";
    delete process.env["TENANT_DATABASE_URL_t-1"];

    const res = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ pregunta: "¿Cómo está la caja?" }),
      }),
    );
    expect(res.status).toBe(503);
    const data = (await res.json()) as { error?: string };
    expect(data.error).toBe("base_no_disponible");
    delete process.env.TENANT_MODE;
  });
});
