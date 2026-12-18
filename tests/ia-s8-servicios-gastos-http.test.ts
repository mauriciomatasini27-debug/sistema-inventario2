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
      return { texto: "Servicios y vencimientos al día.", tokensEntrada: 6, tokensSalida: 3 };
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
    permisos: ["ventas"],
    estado: "activo",
  });
  await crearProveedorCobro().crearSuscripcion({ tenantId: "t-1", planId: "plus" });
}

function sembrarServicios(): void {
  store.serviceAccounts.set("c-luz", {
    id: "c-luz",
    servicio: "luz",
    proveedor: "Edenor",
    titular: "Kiosco SRL",
    numeroCuenta: "123456",
    alias: "Local",
    vencimientoTipicoDia: 20,
    emailOrigen: null,
    medioHabitual: "Transferencia",
    debitoAutomatico: false,
    activa: true,
  });
  store.serviceAccounts.set("c-gas", {
    id: "c-gas",
    servicio: "gas",
    proveedor: "Metrogas",
    titular: "Kiosco SRL",
    numeroCuenta: "654321",
    alias: null,
    vencimientoTipicoDia: 10,
    emailOrigen: null,
    medioHabitual: "Efectivo",
    debitoAutomatico: false,
    activa: true,
  });
  store.utilityBills.set("b-1", {
    id: "b-1",
    accountId: "c-luz",
    messageId: "msg-1",
    periodo: "2026-10",
    vencimiento: "2026-10-20",
    montoCentavos: 45000n,
    estado: "pendiente",
    necesitaRevision: false,
    origen: "pdf_digital",
    confianzaMonto: "alta",
    confianzaVencimiento: "alta",
  });
  store.utilityBills.set("b-2", {
    id: "b-2",
    accountId: "c-gas",
    messageId: "msg-2",
    periodo: "2026-10",
    vencimiento: "2026-10-10",
    montoCentavos: 20000n,
    estado: "pagada",
    necesitaRevision: false,
    origen: "pdf_digital",
    confianzaMonto: "alta",
    confianzaVencimiento: "alta",
  });
}

async function preguntarHttp(
  sid: string,
  pregunta: string,
  llamada: LlamadaHerramientaLLM,
): Promise<{ status: number; body: Record<string, unknown> }> {
  mocks.estado.proximaLlamada = llamada;
  const res = await POST(
    ctx("http://x/api/asistente", {
      headers: { cookie: `__Host-sesion=${sid}` },
      body: { pregunta },
    }),
  );
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body };
}

describe("IA-S8 servicios_gastos en seam HTTP (/api/asistente) y WhatsApp", () => {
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

  it("Dueño consulta servicios y gastos por HTTP con cifras ARS y deep-link", async () => {
    sembrarServicios();
    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "¿Cuánto gasté en servicios este mes?", {
      id: "call-1",
      nombre: "servicios_gastos",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["rechazada"]).toBe(false);
    expect(body["herramienta"]).toBe("servicios_gastos");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Total del período", valor: "$ 650,00" },
      { etiqueta: "Pagado en período", valor: "$ 200,00" },
      { etiqueta: "Pendiente total", valor: "$ 450,00" },
      { etiqueta: "Próximos vencimientos", valor: "1" },
      { etiqueta: "luz", valor: "$ 450,00" },
      { etiqueta: "gas", valor: "$ 200,00" },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/servicios", etiqueta: "servicios" });

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(1);
  });

  it("Empleado no puede invocar servicios_gastos y no descuenta cupo", async () => {
    sembrarServicios();
    const sid = sesionPara("g-emp");
    const { status, body } = await preguntarHttp(sid, "¿Cuánto gasté en servicios este mes?", {
      id: "call-emp",
      nombre: "servicios_gastos",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["rechazada"]).toBe(true);
    expect(body["motivo"]).toBe("sin_permiso");

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(0);
  });

  it("funciona en estado vacío sin facturas de servicios registradas", async () => {
    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "¿Qué facturas de servicios tengo por vencer?", {
      id: "call-empty",
      nombre: "servicios_gastos",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("servicios_gastos");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Total del período", valor: "$ 0,00" },
      { etiqueta: "Pagado en período", valor: "$ 0,00" },
      { etiqueta: "Pendiente total", valor: "$ 0,00" },
      { etiqueta: "Próximos vencimientos", valor: "0" },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/servicios", etiqueta: "servicios" });
  });

  it("fallo del proveedor LLM devuelve error_proveedor y no descuenta cupo", async () => {
    mocks.estado.fallar = true;
    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "¿Cuánto gasté en servicios este mes?", {
      id: "call-err",
      nombre: "servicios_gastos",
      argumentos: {},
    });

    expect(status).toBe(503);
    expect(body["codigo"]).toBe("error_proveedor");
    expect(body["reintentable"]).toBe(true);

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(0);
  });

  it("WhatsApp comparte el catálogo: Dueño accede a servicios_gastos y Empleado es bloqueado", async () => {
    sembrarServicios();
    mocks.estado.proximaLlamada = {
      id: "call-wa-1",
      nombre: "servicios_gastos",
      argumentos: { servicio: "luz" },
    };
    const { crearLecturasIA } = await import("../src/lib/repos/ia-lecturas.js");
    const proveedor = mocks.crearProveedor();
    const registro = crearRegistroUsoIA();
    const lecturas = crearLecturasIA({ ahora: () => AHORA });

    const resDueno = await preguntar_asistente_bot({
      tenantId: "t-1",
      rol: "dueno",
      texto: "¿Cuánto pagué de luz este mes?",
      proveedor,
      registro,
      lecturas,
    });
    expect(resDueno?.rechazada).toBe(false);
    expect(resDueno?.herramienta).toBe("servicios_gastos");

    const resEmp = await preguntar_asistente_bot({
      tenantId: "t-1",
      rol: "empleado",
      texto: "¿Cuánto pagué de luz este mes?",
      proveedor,
      registro,
      lecturas,
    });
    expect(resEmp?.rechazada).toBe(true);
    expect(resEmp?.motivo).toBe("sin_permiso");
  });
});
