import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { crearRegistroUsoIA, olvidarUsoIAMemoria } from "../src/lib/repos/ia-uso.js";
import { mesAR } from "../src/lib/fecha-ar.js";
import { RegistroUsoIAMemoria } from "../src/modules/ia/registro.js";
import { TIMEOUT_LLM_MS } from "../src/modules/ia/proveedor.js";

import type { MensajeLLM, OpcionesCompletar } from "../src/modules/ia/proveedor.js";

const mocks = vi.hoisted(() => {
  const espia = {
    proveedor: "groq",
    modelo: "llama-3.3-70b-versatile",
    llamadas: 0,
    ultimaOpciones: undefined as OpcionesCompletar | undefined,
    completar: async (mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar) => {
      espia.llamadas += 1;
      espia.ultimaOpciones = opciones;
      if (!mensajes.some((m) => m.rol === "herramienta")) {
        const pregunta = mensajes.find((m) => m.rol === "usuario")?.contenido.toLowerCase() ?? "";
        if (pregunta.includes("caja")) {
          return {
            texto: "",
            tokensEntrada: 2,
            tokensSalida: 1,
            llamadasHerramientas: [{ id: "c1", nombre: "caja_dia", argumentos: {} }],
          };
        }
        if (pregunta.includes("vendí más")) {
          return {
            texto: "",
            tokensEntrada: 2,
            tokensSalida: 1,
            llamadasHerramientas: [{ id: "c1", nombre: "top_productos", argumentos: {} }],
          };
        }
        if (pregunta.includes("del 2026-")) {
          return {
            texto: "",
            tokensEntrada: 2,
            tokensSalida: 1,
            llamadasHerramientas: [
              { id: "c1", nombre: "ventas_periodo", argumentos: { desde: "2026-10-01", hasta: "2026-10-15" } },
            ],
          };
        }
        if (pregunta.includes("margen")) {
          return { texto: "[SIN_PERMISO]", tokensEntrada: 2, tokensSalida: 1 };
        }
        return {
          texto: "Todavía no sé responder eso. Probá con una de las preguntas sugeridas.",
          tokensEntrada: 2,
          tokensSalida: 1,
        };
      }
      return { texto: "Vendiste Yerba", tokensEntrada: 1, tokensSalida: 1 };
    },
  };
  return { espia, crearProveedor: vi.fn(() => espia) };
});

vi.mock("../src/modules/ia/proveedor.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/modules/ia/proveedor.js")>();
  return { ...real, crear_proveedor_llm_desde_env: mocks.crearProveedor };
});

const { POST, GET } = await import("../src/pages/api/asistente.js");

const AHORA = new Date("2026-10-17T12:00:00.000Z");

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
  return c.idPlano;
}

function comercio() {
  control.tenants.set("t-1", {
    id: "t-1",
    nombreComercio: "Kiosco",
    slug: "kiosco",
    estado: "activo",
    plan: "base",
    moneda: "ARS",
    ownerGoogleSub: "g-1",
    esDemo: false,
  });
  control.memberships.set("m-1", {
    id: "m-1",
    tenantId: "t-1",
    googleSub: "g-1",
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  control.memberships.set("m-3", {
    id: "m-3",
    tenantId: "t-1",
    googleSub: "g-3",
    rol: "empleado",
    permisos: [],
    estado: "activo",
  });
}

function pedir(plano: string | undefined, body: string | Record<string, unknown>) {
  return POST(
    ctx("http://x/api/asistente", {
      headers: plano ? { cookie: `__Host-sesion=${plano}` } : {},
      body,
    }),
  );
}

function consultar(plano: string | undefined) {
  return GET(
    ctx("http://x/api/asistente", {
      headers: plano ? { cookie: `__Host-sesion=${plano}` } : {},
    }),
  );
}

async function activarPlan(planId: "basico" | "plus" | "pro") {
  await crearProveedorCobro().crearSuscripcion({ tenantId: "t-1", planId });
}

beforeEach(() => {
  vi.useFakeTimers({ now: AHORA, toFake: ["Date"] });
  singleSinDb();
  resetStore();
  olvidarPlanesEnMemoria();
  olvidarUsoIAMemoria();
  mocks.espia.llamadas = 0;
  mocks.espia.ultimaOpciones = undefined;
  mocks.crearProveedor.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  singleSinDb();
});

describe("IA-S4 POST /api/asistente", () => {
  it("sin sesión no deja pasar ni llama al LLM", async () => {
    comercio();
    const r = await pedir(undefined, { pregunta: "¿qué vendí más esta semana?" });
    expect(r.status).toBe(403);
    expect(mocks.espia.llamadas).toBe(0);
    expect(mocks.crearProveedor).not.toHaveBeenCalled();
  });

  it("sin plan activo responde 403 fuera_de_plan sin llamar al LLM", async () => {
    comercio();
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano, { pregunta: "¿qué vendí más esta semana?" });
    expect(r.status).toBe(403);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["codigo"]).toBe("fuera_de_plan");
    expect(String(body["error"])).toMatch(/no está disponible|no incluye/i);
    expect(mocks.espia.llamadas).toBe(0);
    expect(mocks.crearProveedor).not.toHaveBeenCalled();
    expect((await crearRegistroUsoIA().usoDelMes("t-1", mesAR())).consultas).toBe(0);
  });

  it("con plan Básico responde 403 fuera_de_plan sin llamar al LLM", async () => {
    comercio();
    await activarPlan("basico");
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano, { pregunta: "¿qué vendí más esta semana?" });
    expect(r.status).toBe(403);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["codigo"]).toBe("fuera_de_plan");
    expect(mocks.espia.llamadas).toBe(0);
    expect(mocks.crearProveedor).not.toHaveBeenCalled();
    expect((await crearRegistroUsoIA().usoDelMes("t-1", mesAR())).consultas).toBe(0);
  });

  it("con plan Plus responde 200 usando el proveedor y registra uso", async () => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano, { pregunta: "¿cuál es el saldo de caja de hoy?" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      texto: "Vendiste Yerba",
      rechazada: false,
      herramienta: "caja_dia",
      reporte: { href: "/panel/caja", etiqueta: "caja" },
    });
    expect(body["cifras"]).toContainEqual({ etiqueta: "Total en caja", valor: "$ 0,00" });
    expect(body["datos"]).toBeUndefined();
    expect(mocks.espia.llamadas).toBe(2);
    const registro = crearRegistroUsoIA();
    const uso = await registro.usoDelMes("t-1", mesAR());
    expect(uso.consultas).toBe(1);
    expect(uso.tokensEntrada).toBe(3);
    expect(uso.tokensSalida).toBe(2);
    expect(uso.costoCentavos).toBeGreaterThan(0);
    expect(registro).toBeInstanceOf(RegistroUsoIAMemoria);
    const filas = await (registro as RegistroUsoIAMemoria).listarDelMes("t-1", mesAR());
    expect(filas).toHaveLength(1);
    expect(filas?.[0]).toMatchObject({
      tenantId: "t-1",
      mes: mesAR(),
      proveedor: "groq",
      modelo: "llama-3.3-70b-versatile",
      tokensEntrada: 3,
      tokensSalida: 2,
    });
    expect(filas?.[0]?.costoCentavos).toBeGreaterThan(0);
    expect(mocks.espia.ultimaOpciones).toMatchObject({ maxTokens: 600 });
  });

  it("un empleado no ve herramientas financieras ni consume cupo", async () => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-3", "t-1");
    const r = await pedir(plano, { pregunta: "¿cuál es el margen del producto Yerba?" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["rechazada"]).toBe(true);
    expect(body["motivo"]).toBe("sin_permiso");
    expect(String(body["texto"])).toContain("No tenés permiso");
    const herramientasExpuestas = mocks.espia.ultimaOpciones?.herramientas?.map((h) => h.nombre) ?? [];
    expect(herramientasExpuestas).not.toContain("margen_producto");
    expect(herramientasExpuestas).not.toContain("ventas_periodo");
    expect((await crearRegistroUsoIA().usoDelMes("t-1", mesAR())).consultas).toBe(0);
  });

  it("ventas_periodo con rango de fechas devuelve cifras del período y consume 1 Consulta IA", async () => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano, { pregunta: "¿cuánto vendí del 2026-10-01 al 2026-10-15?" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["rechazada"]).toBe(false);
    expect(body["herramienta"]).toBe("ventas_periodo");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Ventas del período", valor: "$ 0,00" },
      { etiqueta: "Tickets", valor: "0" },
    ]);
    expect((await crearRegistroUsoIA().usoDelMes("t-1", mesAR())).consultas).toBe(1);
  });

  it("top_productos responde con lectura real y ya no dice que no puede leer", async () => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano, { pregunta: "¿qué vendí más esta semana?" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["rechazada"]).toBe(false);
    expect(body["herramienta"]).toBe("top_productos");
    expect(String(body["texto"])).not.toContain("Todavía no puedo leer");
    expect(mocks.espia.llamadas).toBe(2);
    expect((await crearRegistroUsoIA().usoDelMes("t-1", mesAR())).consultas).toBe(1);
  });

  it("una pregunta de mutación recibe respuesta de solo lectura sin ejecutar herramientas", async () => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano, { pregunta: "borrá el producto X" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["rechazada"]).toBe(false);
    expect(body["herramienta"]).toBeUndefined();
    expect(String(body["texto"])).toContain("Todavía no sé responder eso");
    expect(body["datos"]).toBeUndefined();
  });

  it.each([
    ["pregunta vacía", { pregunta: "   " }],
    ["pregunta ausente", {}],
    ["pregunta no string", { pregunta: 42 }],
    ["pregunta demasiado larga", { pregunta: "x".repeat(501) }],
  ])("body inválido responde 400: %s", async (_nombre, body) => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano, body);
    expect(r.status).toBe(400);
    expect(mocks.espia.llamadas).toBe(0);
  });

  it("un JSON roto responde 400", async () => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    const r = await pedir(plano, "{no es json");
    expect(r.status).toBe(400);
    expect(mocks.espia.llamadas).toBe(0);
  });

  it("si el proveedor tarda más de 15s aborta con 504 reintentable y no consume cupo", async () => {
    vi.useFakeTimers({ now: AHORA });
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    let abortado = false;
    mocks.crearProveedor.mockImplementationOnce(() => ({
      proveedor: "groq",
      modelo: "llama-3.3-70b-versatile",
      llamadas: 0,
      ultimaOpciones: undefined,
      completar: (_mensajes: unknown, opciones?: unknown) =>
        new Promise((_resolve, reject) => {
          const signal = (opciones as { signal?: AbortSignal } | undefined)?.signal;
          signal?.addEventListener("abort", () => {
            abortado = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    }));

    const promesa = pedir(plano, { pregunta: "¿cuál es el saldo de caja de hoy?" });
    await vi.advanceTimersByTimeAsync(TIMEOUT_LLM_MS);
    const r = await promesa;
    expect(abortado).toBe(true);
    expect(r.status).toBe(504);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["codigo"]).toBe("timeout_proveedor");
    expect(body["reintentable"]).toBe(true);
    expect((await crearRegistroUsoIA().usoDelMes("t-1", mesAR())).consultas).toBe(0);
  });

  it("si el proveedor falla responde 503 reintentable y no consume cupo", async () => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    mocks.crearProveedor.mockImplementationOnce(() => ({
      proveedor: "groq",
      modelo: "llama-3.3-70b-versatile",
      llamadas: 0,
      ultimaOpciones: undefined,
      completar: async () => {
        throw new Error("llm_openai: 502 bad gateway");
      },
    }));

    const r = await pedir(plano, { pregunta: "¿cuál es el saldo de caja de hoy?" });
    expect(r.status).toBe(503);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["codigo"]).toBe("error_proveedor");
    expect(body["reintentable"]).toBe(true);
    expect((await crearRegistroUsoIA().usoDelMes("t-1", mesAR())).consultas).toBe(0);
  });
});

describe("IA-S4 GET /api/asistente", () => {
  it("informa si el plan incluye el asistente", async () => {
    comercio();
    await activarPlan("basico");
    const plano = sesion("g-1", "t-1");
    const r = await consultar(plano);
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["incluido"]).toBe(false);
    expect(String(body["explicacion"])).toMatch(/no incluye/i);
  });

  it("con plan Plus lo marca incluido", async () => {
    comercio();
    await activarPlan("plus");
    const plano = sesion("g-1", "t-1");
    const body = (await (await consultar(plano)).json()) as Record<string, unknown>;
    expect(body["incluido"]).toBe(true);
    expect(body["explicacion"]).toBe("");
  });
});
