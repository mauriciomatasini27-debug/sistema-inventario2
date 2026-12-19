import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { altaProducto } from "../src/lib/repos/catalogo.js";
import { registrarEgresoRetiro } from "../src/lib/repos/caja.js";
import { olvidarUsoIAMemoria } from "../src/lib/repos/ia-uso.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { guardarPriceSettings } from "../src/lib/repos/precios.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import type { MensajeLLM, OpcionesCompletar } from "../src/modules/ia/proveedor.js";

const mocks = vi.hoisted(() => {
  const espia = {
    proveedor: "groq",
    modelo: "llama-3.3-70b-versatile",
    llamadas: 0,
    ultimaOpciones: undefined as OpcionesCompletar | undefined,
    ultimoResultadoHerramienta: undefined as string | undefined,
    completar: async (mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar) => {
      espia.llamadas += 1;
      espia.ultimaOpciones = opciones;
      const msgHerramienta = mensajes.find((m) => m.rol === "herramienta");
      if (!msgHerramienta) {
        const tieneRecomendar = opciones?.herramientas?.some(
          (h) => h.nombre === "recomendar_precio_producto",
        );
        if (tieneRecomendar) {
          return {
            texto: "",
            tokensEntrada: 4,
            tokensSalida: 2,
            llamadasHerramientas: [
              {
                id: "call-rec-1",
                nombre: "recomendar_precio_producto",
                argumentos: { producto: "Yerba", margenNetoObjetivoBp: 1500 },
              },
            ],
          };
        }
        return {
          texto: "No tengo habilitada la recomendación de precios.",
          tokensEntrada: 2,
          tokensSalida: 1,
        };
      }
      espia.ultimoResultadoHerramienta = msgHerramienta.contenido;
      return {
        texto: "Precio sugerido calculado para Yerba 1kg con y sin retiro del dueño.",
        tokensEntrada: 3,
        tokensSalida: 2,
      };
    },
  };
  return { espia, crearProveedor: vi.fn(() => espia) };
});

vi.mock("../src/modules/ia/proveedor.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/modules/ia/proveedor.js")>();
  return { ...real, crear_proveedor_llm_desde_env: mocks.crearProveedor };
});

const { GET, POST } = await import("../src/pages/api/asistente.js");

const AHORA = new Date("2026-10-17T12:00:00.000Z");

function sesionPara(sub: string, tenantId: string, rol: "dueno" | "empleado"): string {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco IA",
      slug: "kiosco-ia",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: rol === "dueno" ? sub : `owner-${tenantId}`,
      esDemo: false,
    });
  }
  control.memberships.set(`m-${sub}-${tenantId}`, {
    id: `m-${sub}-${tenantId}`,
    tenantId,
    googleSub: sub,
    rol,
    permisos: [],
    estado: "activo",
  });
  const ahoraSes = new Date();
  const s = crearSesion({ googleSub: sub, tenantId, ahora: ahoraSes });
  control.sessions.set(s.registro.idHash, {
    idHash: s.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: s.registro.expiraAt,
    expiraAbsoluta: s.registro.expiraAbsoluta,
    lastSeenAt: ahoraSes.toISOString(),
  });
  return s.idPlano;
}

describe("ADR-0142 T13 (#693): herramienta recomendar_precio_producto en /api/asistente", () => {
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(async () => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
    resetAdmin();
    olvidarPlanesEnMemoria();
    olvidarUsoIAMemoria();
    mocks.espia.llamadas = 0;
    mocks.espia.ultimaOpciones = undefined;
    mocks.espia.ultimoResultadoHerramienta = undefined;
    await crearProveedorCobro().crearSuscripcion({ tenantId: "t-ia-1", planId: "plus" });
  });

  afterEach(() => {
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
  });

  it("no expone recomendar_precio_producto si beta_ia_precios está inactivo o si el rol es empleado", async () => {
    const duenoTok = sesionPara("g-dueno", "t-ia-1", "dueno");
    const empTok = sesionPara("g-emp", "t-ia-1", "empleado");

    const sinFlag = await POST(
      ctx("http://x/api/asistente", {
        headers: { cookie: `__Host-sesion=${duenoTok}` },
        body: { pregunta: "¿Qué precio me recomendás para Yerba?" },
      }),
    );
    expect(sinFlag.status).toBe(200);
    const herramientasSinFlag = (mocks.espia.ultimaOpciones?.herramientas ?? []).map((h) => h.nombre);
    expect(herramientasSinFlag).not.toContain("recomendar_precio_producto");

    adminStore.overrides.set("t-ia-1:beta_ia_precios", {
      tenantId: "t-ia-1",
      flag: "beta_ia_precios",
      valor: true,
      motivo: "piloto",
      expiraEn: null,
      creadoEn: AHORA.toISOString(),
    });

    const empRes = await POST(
      ctx("http://x/api/asistente", {
        headers: { cookie: `__Host-sesion=${empTok}` },
        body: { pregunta: "¿Qué precio me recomendás para Yerba?" },
      }),
    );
    expect(empRes.status).toBe(200);
    const herramientasEmp = (mocks.espia.ultimaOpciones?.herramientas ?? []).map((h) => h.nombre);
    expect(herramientasEmp).not.toContain("recomendar_precio_producto");
  });

  it("con Dueño y beta_ia_precios activo invoca recomendar_precio_producto, devuelve cifras verificadas y deep-link /panel/precios", async () => {
    const duenoTok = sesionPara("g-dueno", "t-ia-1", "dueno");
    adminStore.overrides.set("t-ia-1:beta_ia_precios", {
      tenantId: "t-ia-1",
      flag: "beta_ia_precios",
      valor: true,
      motivo: "piloto",
      expiraEn: null,
      creadoEn: AHORA.toISOString(),
    });

    await conTenant("t-ia-1", async () => {
      await altaProducto({
        sku: "YERBA-1",
        nombre: "Yerba 1kg",
        precioCentavos: 18_000,
        costoCentavos: 10_000,
        sector: "almacen",
        controlaVencimiento: false,
      });
      await guardarPriceSettings({
        rol: "dueno",
        online: true,
        parche: { impuestosBp: 500, comisionesBp: 300, pasoCentavos: 1_000n },
        quien: "g-dueno",
        ahoraIso: AHORA.toISOString(),
      });
      store.movements.push({
        id: "m-ia-venta-1",
        tipo: "egreso",
        metodo: "Efectivo",
        monto_centavos: "1000000",
        origen: "venta",
        categoria_id: "venta",
        sale_id: "s-ia-1",
        idempotency_key: "k-ia-venta-1",
        ocurrido_en: new Date().toISOString(),
      });
      await registrarEgresoRetiro({
        key: "eg-ia-alq",
        montoCentavos: 100_000n,
        metodo: "Efectivo",
        categoriaId: "alquiler",
      });
      await registrarEgresoRetiro({
        key: "eg-ia-ret",
        montoCentavos: 100_000n,
        metodo: "Efectivo",
        categoriaId: "retiro_dueno",
      });
    });

    const getRes = await GET(
      ctx("http://x/api/asistente", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${duenoTok}` },
      }),
    );
    expect(getRes.status).toBe(200);

    const postRes = await POST(
      ctx("http://x/api/asistente", {
        headers: { cookie: `__Host-sesion=${duenoTok}` },
        body: { pregunta: "¿Qué precio me recomendás para Yerba?" },
      }),
    );
    expect(postRes.status).toBe(200);
    const body = (await postRes.json()) as {
      herramienta: string;
      cifras: Array<{ etiqueta: string; valor: string }>;
      reporte: { href: string; etiqueta: string } | null;
      respuesta: string;
    };

    expect(body.herramienta).toBe("recomendar_precio_producto");
    expect(body.reporte).toEqual({ href: "/panel/productos?seccion=precios", etiqueta: "precios" });
    const etiquetas = body.cifras.map((c) => c.etiqueta);
    expect(etiquetas).toContain("Sugerido (sin retiro)");
    expect(etiquetas).toContain("Sugerido (con retiro)");
    expect(etiquetas).toContain("Carga sobre precio (sin retiro)");
    expect(etiquetas).toContain("Confianza");

    const toolPayload = JSON.parse(mocks.espia.ultimoResultadoHerramienta ?? "{}") as {
      producto?: {
        sku: string;
        sinRetiro: { estado: string; precioSugeridoCentavos: string };
        conRetiro: { estado: string; precioSugeridoCentavos: string };
        cargaSobrePrecio: { cargaTotalSinRetiroBp: number; cargaTotalConRetiroBp: number };
      };
    };
    expect(toolPayload.producto?.sku).toBe("YERBA-1");
    expect(toolPayload.producto?.sinRetiro.estado).toBe("ok");
    expect(toolPayload.producto?.conRetiro.estado).toBe("ok");
    expect(BigInt(toolPayload.producto!.conRetiro.precioSugeridoCentavos)).toBeGreaterThan(
      BigInt(toolPayload.producto!.sinRetiro.precioSugeridoCentavos),
    );
    expect(toolPayload.producto?.cargaSobrePrecio.cargaTotalConRetiroBp).toBeGreaterThan(
      toolPayload.producto!.cargaSobrePrecio.cargaTotalSinRetiroBp,
    );
  });
});
