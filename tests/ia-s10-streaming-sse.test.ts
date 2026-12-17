import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { crearRegistroUsoIA, olvidarUsoIAMemoria } from "../src/lib/repos/ia-uso.js";
import {
  crearRepoConversacionesIA,
  olvidarConversacionesIAMemoria,
} from "../src/lib/repos/ia-conversaciones.js";
import { mesAR } from "../src/lib/fecha-ar.js";
import {
  ErrorProveedorLLMTimeout,
  type EventoStreamLLM,
  type MensajeLLM,
  type OpcionesCompletar,
  type ResultadoLLM,
} from "../src/modules/ia/proveedor.js";
import { RESPUESTA_SIN_PERMISO } from "../src/modules/ia/asistente.js";

const mocks = vi.hoisted(() => {
  type Handler = (
    mensajes: readonly MensajeLLM[],
    opciones?: OpcionesCompletar,
  ) => Promise<ResultadoLLM>;
  type StreamHandler = (
    mensajes: readonly MensajeLLM[],
    opciones?: OpcionesCompletar,
  ) => AsyncIterable<EventoStreamLLM>;

  const estado = {
    handler: null as Handler | null,
    streamHandler: null as StreamHandler | null,
    llamadas: 0,
  };

  const proveedor = {
    proveedor: "groq",
    modelo: "llama-3.3-70b-versatile",
    completar: async (mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar) => {
      estado.llamadas += 1;
      if (estado.handler) return estado.handler(mensajes, opciones);
      return { texto: "ok", tokensEntrada: 5, tokensSalida: 2 };
    },
    completarStream: (mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar) => {
      estado.llamadas += 1;
      if (estado.streamHandler) return estado.streamHandler(mensajes, opciones);
      return (async function* () {
        const res = estado.handler
          ? await estado.handler(mensajes, opciones)
          : { texto: "ok", tokensEntrada: 5, tokensSalida: 2 };
        if (res.texto) yield { tipo: "texto" as const, delta: res.texto };
        yield { tipo: "resultado" as const, resultado: res };
      })();
    },
  };

  return { estado, proveedor, crearProveedor: vi.fn(() => proveedor) };
});

vi.mock("../src/modules/ia/proveedor.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/modules/ia/proveedor.js")>();
  return { ...real, crear_proveedor_llm_desde_env: mocks.crearProveedor };
});

const { POST, GET } = await import("../src/pages/api/asistente.js");
const { POST: postWebhook } = await import("../src/pages/api/whatsapp/webhook.js");

const AHORA = new Date();
process.env.WHATSAPP_APP_SECRET = "ia10-secret";

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
}

function sesion(sub: string, tenantId: string): string {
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
    puedeUsarBot: true,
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
  await crearProveedorCobro().crearSuscripcion({ tenantId: id, planId: "pro" });
}

interface EventoSSEParseado {
  event: string;
  data: Record<string, unknown>;
}

async function leerSSE(res: Response): Promise<EventoSSEParseado[]> {
  const raw = await res.text();
  const bloques = raw.split(/\n\n+/).filter((b) => b.trim().length > 0);
  return bloques.map((bloque) => {
    let event = "message";
    let dataRaw = "{}";
    for (const linea of bloque.split(/\r?\n/)) {
      if (linea.startsWith("event:")) event = linea.slice(6).trim();
      if (linea.startsWith("data:")) dataRaw = linea.slice(5).trim();
    }
    return { event, data: JSON.parse(dataRaw) as Record<string, unknown> };
  });
}

describe("ia-s10 Streaming SSE en /api/asistente y compatibilidad WhatsApp", () => {
  beforeEach(async () => {
    singleSinDb();
    resetStore();
    olvidarPlanesEnMemoria();
    olvidarUsoIAMemoria();
    olvidarConversacionesIAMemoria();
    mocks.estado.handler = null;
    mocks.estado.streamHandler = null;
    mocks.estado.llamadas = 0;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    await sembrarComercio("t-1", "dueno-1", "emp-1");
    await sembrarComercio("t-2", "dueno-2");
  });

  afterEach(() => {
    singleSinDb();
  });

  it("emite eventos SSE ordenados (herramienta -> deltas -> fin con cifras, deep-link, conversacionId y cupo)", async () => {
    mocks.estado.streamHandler = async function* (mensajes) {
      if (!mensajes.some((m) => m.rol === "herramienta")) {
        yield {
          tipo: "resultado",
          resultado: {
            texto: "",
            tokensEntrada: 10,
            tokensSalida: 4,
            llamadasHerramientas: [{ id: "tc-1", nombre: "ventas_periodo", argumentos: {} }],
          },
        };
        return;
      }
      yield { tipo: "texto", delta: "Este mes " };
      yield { tipo: "texto", delta: "no hubo ventas." };
      yield {
        tipo: "resultado",
        resultado: { texto: "Este mes no hubo ventas.", tokensEntrada: 12, tokensSalida: 6 },
      };
    };

    const cookie = sesion("dueno-1", "t-1");
    const res = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, accept: "text/event-stream" },
        body: { pregunta: "¿Cuánto vendí este mes?" },
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const eventos = await leerSSE(res);
    expect(eventos.map((e) => e.event)).toEqual(["herramienta", "delta", "delta", "fin"]);

    expect(eventos[0]?.data).toEqual({
      herramienta: "ventas_periodo",
      mensaje: "Consultando ventas del período...",
    });
    expect(eventos[1]?.data).toEqual({ texto: "Este mes " });
    expect(eventos[2]?.data).toEqual({ texto: "no hubo ventas." });

    const fin = eventos[3]?.data;
    expect(fin).toMatchObject({
      texto: "Este mes no hubo ventas.",
      rechazada: false,
      herramienta: "ventas_periodo",
      reporte: { href: "/panel#kpi-strip" },
      cupo: { usado: 1, cupo: 100, restante: 99, agotado: false },
    });
    expect(Array.isArray(fin?.cifras)).toBe(true);
    expect(typeof fin?.conversacionId).toBe("string");

    const getRes = await GET(
      ctx(`http://localhost/api/asistente?conversacionId=${fin?.conversacionId}`, {
        headers: { cookie },
      }),
    );
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.conversacion.mensajes).toHaveLength(2);
    expect(getBody.conversacion.mensajes[1].contenido).toBe("Este mes no hubo ventas.");
  });

  it("bloquea herramienta de solo dueño en stream para Empleado sin filtrar [SIN_PERMISO] ni descontar cupo", async () => {
    mocks.estado.streamHandler = async function* () {
      yield { tipo: "texto", delta: "[SIN_PERMISO] " };
      yield { tipo: "texto", delta: "No podés ver costos." };
      yield {
        tipo: "resultado",
        resultado: { texto: "[SIN_PERMISO] No podés ver costos.", tokensEntrada: 5, tokensSalida: 4 },
      };
    };

    const cookie = sesion("emp-1", "t-1");
    const res = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, accept: "text/event-stream" },
        body: { pregunta: "¿Cuál es el margen de la yerba?" },
      }),
    );

    const eventos = await leerSSE(res);
    expect(eventos.map((e) => e.event)).toEqual(["fin"]);
    expect(eventos[0]?.data).toMatchObject({
      rechazada: true,
      motivo: "sin_permiso",
      texto: RESPUESTA_SIN_PERMISO,
    });

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", mesAR());
    expect(uso.consultas).toBe(0);
  });

  it("emite evento error controlado si hay timeout durante el stream sin descontar cupo ni persistir mensajes", async () => {
    mocks.estado.streamHandler = async function* () {
      throw new ErrorProveedorLLMTimeout(15_000);
    };

    const cookie = sesion("dueno-1", "t-1");
    const res = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, accept: "text/event-stream" },
        body: { pregunta: "¿Cómo está la caja hoy?" },
      }),
    );

    expect(res.status).toBe(200);
    const eventos = await leerSSE(res);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.event).toBe("error");
    expect(eventos[0]?.data).toMatchObject({
      codigo: "timeout_proveedor",
      reintentable: true,
    });

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", mesAR());
    expect(uso.consultas).toBe(0);
    const convs = await crearRepoConversacionesIA().listarConversaciones({
      tenantId: "t-1",
      userId: "dueno-1",
    });
    expect(convs).toHaveLength(0);
  });

  it("emite evento error controlado si el proveedor falla después de ejecutar una herramienta sin dejar mensajes corruptos", async () => {
    mocks.estado.streamHandler = async function* (mensajes) {
      if (!mensajes.some((m) => m.rol === "herramienta")) {
        yield {
          tipo: "resultado",
          resultado: {
            texto: "",
            tokensEntrada: 8,
            tokensSalida: 3,
            llamadasHerramientas: [{ id: "tc-caja", nombre: "caja_dia", argumentos: {} }],
          },
        };
        return;
      }
      throw new Error("socket hang up");
    };

    const cookie = sesion("dueno-1", "t-1");
    const res = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie, accept: "text/event-stream" },
        body: { pregunta: "¿Qué hay en caja hoy?" },
      }),
    );

    const eventos = await leerSSE(res);
    expect(eventos.map((e) => e.event)).toEqual(["herramienta", "error"]);
    expect(eventos[0]?.data).toEqual({
      herramienta: "caja_dia",
      mensaje: "Consultando la caja del día...",
    });
    expect(eventos[1]?.data).toMatchObject({
      codigo: "error_proveedor",
      reintentable: true,
    });

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", mesAR());
    expect(uso.consultas).toBe(0);
    const convs = await crearRepoConversacionesIA().listarConversaciones({
      tenantId: "t-1",
      userId: "dueno-1",
    });
    expect(convs).toHaveLength(0);
  });

  it("WhatsApp sigue respondiendo en texto breve síncrono usando el mismo motor compartido", async () => {
    control.botLinks.set("+5491100000000", {
      tenantId: "t-1",
      googleSub: "dueno-1",
      estado: "verificado",
    });
    mocks.estado.handler = async (mensajes) => {
      if (!mensajes.some((m) => m.rol === "herramienta")) {
        return {
          texto: "",
          tokensEntrada: 4,
          tokensSalida: 2,
          llamadasHerramientas: [{ id: "wa-1", nombre: "caja_dia", argumentos: {} }],
        };
      }
      return { texto: "Caja abierta: $12.000.", tokensEntrada: 6, tokensSalida: 4 };
    };

    const raw = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    id: "wamid-ia10-1",
                    from: "+5491100000000",
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    text: { body: "¿Cómo está la caja de hoy?" },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const firma = `sha256=${createHmac("sha256", "ia10-secret").update(raw, "utf8").digest("hex")}`;
    const res = await postWebhook(
      ctx("http://localhost/api/whatsapp/webhook", {
        method: "POST",
        headers: { "X-Hub-Signature-256": firma },
        body: raw,
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["accion"]).toBe("asistente");
    expect(body["respuesta"]).toBe("Caja abierta: $12.000.");
    expect(body["herramienta"]).toBe("caja_dia");
    const uso = await crearRegistroUsoIA().usoDelMes("t-1", mesAR());
    expect(uso.consultas).toBe(1);
  });

  it("aísla conversaciones cross-tenant en modo SSE y rechaza con 404 sin llamar al LLM", async () => {
    const repo = crearRepoConversacionesIA();
    const convT1 = await repo.crearConversacion({
      tenantId: "t-1",
      userId: "dueno-1",
      titulo: "Privada t-1",
    });

    const res = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie: sesion("dueno-2", "t-2"), accept: "text/event-stream" },
        body: { pregunta: "¿Cuánto vendí?", conversacionId: convT1.id },
      }),
    );

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ codigo: "conversacion_no_encontrada" });
    expect(mocks.estado.llamadas).toBe(0);
  });

  it("emite evento error sin_cupo en modo SSE cuando el cupo mensual está agotado", async () => {
    const registro = crearRegistroUsoIA();
    const mes = mesAR();
    for (let i = 0; i < 100; i++) {
      await registro.registrar({
        tenantId: "t-1",
        mes,
        tokensEntrada: 1,
        tokensSalida: 1,
        costoCentavos: 0,
      });
    }

    const res = await POST(
      ctx("http://localhost/api/asistente", {
        method: "POST",
        headers: { cookie: sesion("dueno-1", "t-1"), accept: "text/event-stream" },
        body: { pregunta: "¿Cómo está la caja hoy?" },
      }),
    );

    expect(res.status).toBe(200);
    const eventos = await leerSSE(res);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]?.event).toBe("error");
    expect(eventos[0]?.data).toMatchObject({
      codigo: "sin_cupo",
      reintentable: false,
      reinicia_el: expect.any(String),
    });
    expect(mocks.estado.llamadas).toBe(0);
  });
});
