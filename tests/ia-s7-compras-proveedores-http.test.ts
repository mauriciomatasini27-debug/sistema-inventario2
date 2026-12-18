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
      return { texto: "Compras a proveedores listas.", tokensEntrada: 6, tokensSalida: 3 };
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

function sembrarProveedoresYCompras(): void {
  store.suppliers.set("30711111111", {
    id: "sup-30711111111",
    cuit: "30711111111",
    nombre: "Distribuidora Sur",
    email: null,
    telefono: null,
    activo: true,
    creadoEn: "2026-10-01T10:00:00.000Z",
    actualizadoEn: "2026-10-01T10:00:00.000Z",
  });
  store.suppliers.set("30722222222", {
    id: "sup-30722222222",
    cuit: "30722222222",
    nombre: "Lácteos Norte",
    email: null,
    telefono: null,
    activo: true,
    creadoEn: "2026-10-01T10:00:00.000Z",
    actualizadoEn: "2026-10-01T10:00:00.000Z",
  });
  store.facturasProv.set("fac-1", {
    id: "fac-1",
    idempotencyKey: "k-fac-1",
    draftId: "borr-1",
    supplierCuit: "30711111111",
    nombreProveedor: "Distribuidora Sur",
    tipo: "factura",
    fechaIso: "2026-10-05",
    totalCentavos: 60000n,
    items: [],
    compensatoriaDe: null,
    creadoPor: "g-dueno",
    creadoEn: "2026-10-05T12:00:00.000Z",
  });
  store.facturasProv.set("fac-2", {
    id: "fac-2",
    idempotencyKey: "k-fac-2",
    draftId: "borr-2",
    supplierCuit: "30722222222",
    nombreProveedor: "Lácteos Norte",
    tipo: "factura",
    fechaIso: "2026-10-12",
    totalCentavos: 40000n,
    items: [],
    compensatoriaDe: null,
    creadoPor: "g-dueno",
    creadoEn: "2026-10-12T12:00:00.000Z",
  });
  store.pagosProv.set("pag-1", {
    id: "pag-1",
    idempotencyKey: "k-pag-1",
    facturaId: "fac-1",
    supplierCuit: "30711111111",
    montoCentavos: 20000n,
    metodo: "Efectivo",
    creadoPor: "g-dueno",
    fechaIso: "2026-10-06",
    creadoEn: "2026-10-06T12:00:00.000Z",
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

describe("IA-S7 compras_proveedores en seam HTTP (/api/asistente) y WhatsApp", () => {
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

  it("Dueño consulta compras y saldos de proveedores por HTTP con cifras ARS y deep-link", async () => {
    sembrarProveedoresYCompras();
    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "¿Cuánto compré a proveedores este mes?", {
      id: "call-1",
      nombre: "compras_proveedores",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["rechazada"]).toBe(false);
    expect(body["herramienta"]).toBe("compras_proveedores");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Total comprado", valor: "$ 1.000,00" },
      { etiqueta: "Saldo pendiente", valor: "$ 800,00" },
      { etiqueta: "Facturas", valor: "2" },
      { etiqueta: "Distribuidora Sur", valor: "$ 600,00 (pend. $ 400,00)" },
      { etiqueta: "Lácteos Norte", valor: "$ 400,00 (pend. $ 400,00)" },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/proveedores", etiqueta: "proveedores" });

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(1);
  });

  it("Empleado no puede invocar compras_proveedores y no descuenta cupo", async () => {
    sembrarProveedoresYCompras();
    const sid = sesionPara("g-emp");
    const { status, body } = await preguntarHttp(sid, "¿Cuánto compré a proveedores este mes?", {
      id: "call-emp",
      nombre: "compras_proveedores",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["rechazada"]).toBe(true);
    expect(body["motivo"]).toBe("sin_permiso");

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(0);
  });

  it("funciona en estado vacío sin compras registradas", async () => {
    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "¿Cuánto compré a proveedores?", {
      id: "call-empty",
      nombre: "compras_proveedores",
      argumentos: {},
    });

    expect(status).toBe(200);
    expect(body["herramienta"]).toBe("compras_proveedores");
    expect(body["cifras"]).toEqual([
      { etiqueta: "Total comprado", valor: "$ 0,00" },
      { etiqueta: "Saldo pendiente", valor: "$ 0,00" },
      { etiqueta: "Facturas", valor: "0" },
    ]);
    expect(body["reporte"]).toEqual({ href: "/panel/proveedores", etiqueta: "proveedores" });
  });

  it("fallo del proveedor LLM devuelve error_proveedor y no descuenta cupo", async () => {
    mocks.estado.fallar = true;
    const sid = sesionPara("g-dueno");
    const { status, body } = await preguntarHttp(sid, "¿Cuánto compré a proveedores?", {
      id: "call-err",
      nombre: "compras_proveedores",
      argumentos: {},
    });

    expect(status).toBe(503);
    expect(body["codigo"]).toBe("error_proveedor");
    expect(body["reintentable"]).toBe(true);

    const uso = await crearRegistroUsoIA().usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(0);
  });

  it("WhatsApp comparte el catálogo: Dueño accede a compras_proveedores y Empleado es bloqueado", async () => {
    sembrarProveedoresYCompras();
    mocks.estado.proximaLlamada = {
      id: "call-wa-1",
      nombre: "compras_proveedores",
      argumentos: { proveedor: "Distribuidora Sur" },
    };
    const { crearLecturasIA } = await import("../src/lib/repos/ia-lecturas.js");
    const proveedor = mocks.crearProveedor();
    const registro = crearRegistroUsoIA();
    const lecturas = crearLecturasIA({ ahora: () => AHORA });

    const resDueno = await preguntar_asistente_bot({
      tenantId: "t-1",
      rol: "dueno",
      texto: "¿Cuánto le compré a Distribuidora Sur?",
      proveedor,
      registro,
      lecturas,
    });
    expect(resDueno?.rechazada).toBe(false);
    expect(resDueno?.herramienta).toBe("compras_proveedores");

    const resEmp = await preguntar_asistente_bot({
      tenantId: "t-1",
      rol: "empleado",
      texto: "¿Cuánto le compré a Distribuidora Sur?",
      proveedor,
      registro,
      lecturas,
    });
    expect(resEmp?.rechazada).toBe(true);
    expect(resEmp?.motivo).toBe("sin_permiso");
  });
});
