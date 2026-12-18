import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { crearRegistroUsoIA, olvidarUsoIAMemoria } from "../src/lib/repos/ia-uso.js";
import type { LlamadaHerramientaLLM, MensajeLLM } from "../src/modules/ia/proveedor.js";

const mocks = vi.hoisted(() => {
  const estado = {
    proximaLlamada: null as LlamadaHerramientaLLM | null,
    fallar: false,
  };
  const proveedor = {
    proveedor: "groq",
    modelo: "llama-3.3-70b-versatile",
    completar: async (mensajes: readonly MensajeLLM[]) => {
      if (estado.fallar) {
        throw new Error("fallo_simulado_proveedor");
      }
      if (!mensajes.some((m) => m.rol === "herramienta") && estado.proximaLlamada) {
        return {
          texto: "",
          tokensEntrada: 8,
          tokensSalida: 4,
          llamadasHerramientas: [estado.proximaLlamada],
        };
      }
      return { texto: "Comparativa lista.", tokensEntrada: 6, tokensSalida: 3 };
    },
  };
  return { estado, crearProveedor: vi.fn(() => proveedor) };
});

vi.mock("../src/modules/ia/proveedor.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/modules/ia/proveedor.js")>();
  return { ...real, crear_proveedor_llm_desde_env: mocks.crearProveedor };
});

const { POST } = await import("../src/pages/api/asistente.js");
const { preguntar_asistente_bot } = await import("../src/modules/whatsapp/asistente.js");

const AHORA = new Date("2026-10-17T15:00:00.000Z");

function sesionPara(googleSub: string): string {
  const c = crearSesion({ googleSub, tenantId: "t-1", ahora: AHORA });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub,
    tenantId: "t-1",
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: AHORA.toISOString(),
  });
  return c.idPlano;
}

async function sembrarComercio(): Promise<void> {
  control.tenants.set("t-1", {
    id: "t-1",
    nombreComercio: "Kiosco",
    slug: "kiosco",
    estado: "activo",
    plan: "plus",
    moneda: "ARS",
    ownerGoogleSub: "g-dueno",
    esDemo: false,
  });
  control.memberships.set("m-dueno", {
    id: "m-dueno",
    tenantId: "t-1",
    googleSub: "g-dueno",
    rol: "dueno",
    permisos: [],
    estado: "activo",
  });
  control.memberships.set("m-emp", {
    id: "m-emp",
    tenantId: "t-1",
    googleSub: "g-emp",
    rol: "empleado",
    permisos: [],
    estado: "activo",
  });
  await crearProveedorCobro().crearSuscripcion({ tenantId: "t-1", planId: "plus" });
}

function sembrarVenta(id: string, montoCentavos: string, ocurridoEn: string): void {
  store.movements.push({
    id,
    tipo: "egreso",
    metodo: "Efectivo",
    monto_centavos: montoCentavos,
    origen: "venta",
    sale_id: `sale-${id}`,
    idempotency_key: `key-${id}`,
    ocurrido_en: ocurridoEn,
  });
}

async function preguntarHttp(sid: string, pregunta: string, llamada: LlamadaHerramientaLLM) {
  mocks.estado.proximaLlamada = llamada;
  const res = await POST(
    ctx("http://x/api/asistente", {
      headers: { cookie: `__Host-sesion=${sid}` },
      body: { pregunta },
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(async () => {
  vi.useFakeTimers({ now: AHORA, toFake: ["Date"] });
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  resetStore();
  olvidarPlanesEnMemoria();
  olvidarUsoIAMemoria();
  mocks.estado.proximaLlamada = null;
  mocks.estado.fallar = false;
  await sembrarComercio();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("IA-S6 comparar_ventas en seam HTTP (/api/asistente) y WhatsApp", () => {
  it("Dueño obtiene comparativa con cifras en ARS, deep-link a /panel/reportes y descuenta 1 consulta", async () => {
    sembrarVenta("v-oct", "30000", "2026-10-10T15:00:00.000Z");
    sembrarVenta("v-sep", "20000", "2026-09-10T15:00:00.000Z");

    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "Compará ventas de este mes vs el anterior", {
      id: "call-cmp-1",
      nombre: "comparar_ventas",
      argumentos: { preset: "mes_vs_anterior" },
    });

    expect(status).toBe(200);
    expect(body["rechazada"]).toBe(false);
    expect(body["herramienta"]).toBe("comparar_ventas");
    expect(body["cifras"]).toEqual([
      { etiqueta: "2026-10-01 al 2026-10-17", valor: "$ 300,00" },
      { etiqueta: "2026-09-01 al 2026-09-30", valor: "$ 200,00" },
      { etiqueta: "Diferencia", valor: "+$ 100,00" },
      { etiqueta: "Variación", valor: "+50%" },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/reportes", etiqueta: "reportes" });

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(1);
  });

  it("Empleado no puede invocar comparar_ventas y no descuenta cupo", async () => {
    sembrarVenta("v-oct", "30000", "2026-10-10T15:00:00.000Z");

    const sid = sesionPara("g-emp");
    const { status, body } = await preguntarHttp(sid, "Compará ventas de este mes vs el anterior", {
      id: "call-cmp-emp",
      nombre: "comparar_ventas",
      argumentos: { preset: "mes_vs_anterior" },
    });

    expect(status).toBe(200);
    expect(body["rechazada"]).toBe(true);
    expect(body["motivo"]).toBe("sin_permiso");

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(0);
  });

  it("estado vacío devuelve $ 0,00 en ambos períodos y variación 0%", async () => {
    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "Compará ventas de hoy vs ayer", {
      id: "call-cmp-empty",
      nombre: "comparar_ventas",
      argumentos: { preset: "hoy_vs_ayer" },
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("comparar_ventas");
    expect(body["cifras"]).toEqual([
      { etiqueta: "2026-10-17", valor: "$ 0,00" },
      { etiqueta: "2026-10-16", valor: "$ 0,00" },
      { etiqueta: "Diferencia", valor: "$ 0,00" },
      { etiqueta: "Variación", valor: "0%" },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/reportes", etiqueta: "reportes" });
  });

  it("fallo del proveedor LLM devuelve error_proveedor y no descuenta cupo", async () => {
    mocks.estado.fallar = true;
    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "Compará ventas", {
      id: "call-cmp-err",
      nombre: "comparar_ventas",
      argumentos: {},
    });

    expect(status).toBe(503);
    expect(body["codigo"]).toBe("error_proveedor");
    expect(body["reintentable"]).toBe(true);

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(0);
  });

  it("WhatsApp comparte el catálogo: Dueño accede a comparar_ventas y Empleado es bloqueado", async () => {
    sembrarVenta("v-oct", "30000", "2026-10-10T15:00:00.000Z");
    mocks.estado.proximaLlamada = {
      id: "call-wa-1",
      nombre: "comparar_ventas",
      argumentos: { preset: "mes_vs_anterior" },
    };
    const { crearLecturasIA } = await import("../src/lib/repos/ia-lecturas.js");
    const proveedor = mocks.crearProveedor();
    const registro = crearRegistroUsoIA();
    const lecturas = crearLecturasIA({ ahora: () => AHORA });

    const resDueno = await preguntar_asistente_bot({
      tenantId: "t-1",
      rol: "dueno",
      texto: "Compará ventas de este mes vs el anterior",
      proveedor,
      registro,
      lecturas,
    });
    expect(resDueno?.rechazada).toBe(false);
    expect(resDueno?.herramienta).toBe("comparar_ventas");

    const resEmp = await preguntar_asistente_bot({
      tenantId: "t-1",
      rol: "empleado",
      texto: "Compará ventas de este mes vs el anterior",
      proveedor,
      registro,
      lecturas,
    });
    expect(resEmp?.rechazada).toBe(true);
    expect(resEmp?.motivo).toBe("sin_permiso");
  });
});
