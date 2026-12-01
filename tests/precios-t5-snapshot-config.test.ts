import { beforeEach, describe, expect, it } from "vitest";
import { costHistoryEnMemoria, productMarkupsEnMemoria, resetStore } from "../src/lib/store.js";
import { guardarPriceSettings } from "../src/lib/repos/precios.js";
import { empujarOperacion, leerLote } from "../src/lib/repos/sync.js";
import {
  agregarProvisorio,
  calcularPrecioDesdeCostoLocal,
  claveCatalogo,
  CONFIG_CALCULADORA_FABRICA,
  configCalculadoraLocal,
  descargarCatalogo,
  leerCatalogoLocal,
  type RespuestaCatalogo,
  type StorageCatalogo,
} from "../src/offline/catalogo-local.js";

const AHORA = new Date("2026-12-01T00:00:00.000Z");
const TENANT = "tenant-precios";

function storageMemoria(inicial: Record<string, string> = {}): StorageCatalogo {
  const mapa = new Map(Object.entries(inicial));
  return {
    getItem: (clave) => mapa.get(clave) ?? null,
    setItem: (clave, valor) => {
      mapa.set(clave, valor);
    },
    removeItem: (clave) => {
      mapa.delete(clave);
    },
    keys: () => [...mapa.keys()],
  };
}

function respuesta(cuerpo: unknown): RespuestaCatalogo {
  return { ok: true, status: 200, json: async () => cuerpo };
}

describe("PRECIOS-01-T5 Seam 1: config en SnapshotCatalogoLocal", () => {
  it("descarga y lee config válida desde el pull", async () => {
    const storage = storageMemoria();
    const res = await descargarCatalogo({
      tenantId: TENANT,
      fetch: async () =>
        respuesta({
          catalogo: {
            stock: { "yerba-1": 4 },
            prices: { "yerba-1": 2500 },
            config: { markup_defecto_bp: 4500, paso_centavos: 5000, direccion: "arriba" },
          },
        }),
      storage,
      ahora: () => AHORA,
    });

    expect(res.ok).toBe(true);
    const snap = leerCatalogoLocal(storage, TENANT);
    expect(snap?.config).toEqual({
      markup_defecto_bp: 4500,
      paso_centavos: 5000,
      direccion: "arriba",
    });
  });

  it("tolera pull sin config o con config inválida sin descartar el catálogo", async () => {
    const storageSin = storageMemoria();
    const rSin = await descargarCatalogo({
      tenantId: TENANT,
      fetch: async () =>
        respuesta({
          catalogo: { stock: { "yerba-1": 2 }, prices: { "yerba-1": 1000 } },
        }),
      storage: storageSin,
      ahora: () => AHORA,
    });
    expect(rSin.ok).toBe(true);
    expect(leerCatalogoLocal(storageSin, TENANT)?.config).toBeUndefined();

    const storageInvalida = storageMemoria();
    const rInv = await descargarCatalogo({
      tenantId: TENANT,
      fetch: async () =>
        respuesta({
          catalogo: {
            stock: { "yerba-1": 2 },
            prices: { "yerba-1": 1000 },
            config: { markup_defecto_bp: -10, paso_centavos: 0, direccion: "abajo" },
          },
        }),
      storage: storageInvalida,
      ahora: () => AHORA,
    });
    expect(rInv.ok).toBe(true);
    expect(leerCatalogoLocal(storageInvalida, TENANT)?.config).toBeUndefined();
  });

  it("descarta snapshot versión 2 al leer desde storage", () => {
    const clave = claveCatalogo(TENANT)!;
    const storage = storageMemoria({
      [clave]: JSON.stringify({
        version: 2,
        descargadoEl: AHORA.toISOString(),
        productos: { "yerba-1": { stock: 3, precioCentavos: 1200 } },
        codigos: {},
      }),
    });

    expect(leerCatalogoLocal(storage, TENANT)).toBeNull();
  });

  it("agregarProvisorio preserva la config del snapshot previo", async () => {
    const storage = storageMemoria();
    await descargarCatalogo({
      tenantId: TENANT,
      fetch: async () =>
        respuesta({
          catalogo: {
            stock: { "yerba-1": 3 },
            prices: { "yerba-1": 1200 },
            config: { markup_defecto_bp: 4500, paso_centavos: 1000, direccion: "arriba" },
          },
        }),
      storage,
      ahora: () => AHORA,
    });

    const actualizado = agregarProvisorio(storage, TENANT, "PROV-1", 3500);

    expect(actualizado?.config).toEqual({
      markup_defecto_bp: 4500,
      paso_centavos: 1000,
      direccion: "arriba",
    });
    expect(leerCatalogoLocal(storage, TENANT)?.config).toEqual({
      markup_defecto_bp: 4500,
      paso_centavos: 1000,
      direccion: "arriba",
    });
  });
});

describe("PRECIOS-01-T5 Seam 2: leerLote replica config desde price_settings", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
  });

  it("devuelve valores de fábrica cuando no hay price_settings guardados", async () => {
    const lote = await leerLote(0, 10);
    expect(lote.catalogo.config).toEqual({
      markup_defecto_bp: 3000,
      paso_centavos: 1000,
      direccion: "arriba",
    });
  });

  it("replica la config guardada en price_settings", async () => {
    const res = await guardarPriceSettings({
      rol: "dueno",
      online: true,
      parche: { markupDefectoBp: 4200, pasoCentavos: 5000n, direccion: "arriba" },
      quien: "dueno-1",
      ahoraIso: AHORA.toISOString(),
    });
    expect(res.ok).toBe(true);

    const lote = await leerLote(0, 10);
    expect(lote.catalogo.config).toEqual({
      markup_defecto_bp: 4200,
      paso_centavos: 5000,
      direccion: "arriba",
    });
  });
});

describe("PRECIOS-01-T5 Seam 3: calculadora offline y fallback a fábrica", () => {
  it("usa config del snapshot vigente cuando está presente", () => {
    const cfg = configCalculadoraLocal({
      version: 3,
      descargadoEl: AHORA.toISOString(),
      productos: {},
      codigos: {},
      config: { markup_defecto_bp: 5000, paso_centavos: 5000, direccion: "arriba" },
    });
    expect(cfg).toEqual({ markup_defecto_bp: 5000, paso_centavos: 5000, direccion: "arriba" });
    // Costo $100 (10000 centavos) + 50% = 15000 centavos (múltiplo de $50)
    expect(calcularPrecioDesdeCostoLocal(10_000, cfg)).toBe(15_000);
    // Costo $101 (10100 centavos) + 50% = 15150 -> redondea arriba al próximo $50 = 20000
    expect(calcularPrecioDesdeCostoLocal(10_100, cfg)).toBe(20_000);
  });

  it("cae a valores de fábrica (30% y $10) si falta el snapshot o no trae config", () => {
    expect(configCalculadoraLocal(null)).toEqual(CONFIG_CALCULADORA_FABRICA);
    expect(
      configCalculadoraLocal({
        version: 3,
        descargadoEl: AHORA.toISOString(),
        productos: {},
        codigos: {},
      }),
    ).toEqual({ markup_defecto_bp: 3000, paso_centavos: 1000, direccion: "arriba" });
    // Costo $100 (10000 centavos) + 30% = 13000 centavos
    expect(calcularPrecioDesdeCostoLocal(10_000, CONFIG_CALCULADORA_FABRICA)).toBe(13_000);
  });
});

describe("PRECIOS-01-T5 Seam 4: cola offline replica costo_centavos y markup_bp al sincronizar", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
  });

  it("alta al vuelo offline con costo_centavos y markup_bp escribe cost_history y product_markups", async () => {
    const r = await empujarOperacion({
      opId: "op-t5-alta-1",
      deviceCode: "CAJA1",
      deviceSeq: 1,
      hlc: "2026-12-01T02:00:00.000Z",
      modulo: "sales",
      payload: {
        lineas: [
          {
            product_id: "ALTA-OFFLINE-1",
            qty: 1,
            precio_centavos: 13_000,
            alta: {
              nombre: "Producto Nuevo Offline",
              costo_centavos: 10_000,
              markup_bp: 3000,
            },
          },
        ],
        medio: "Efectivo",
        device_code: "CAJA1",
        seq_local: 1,
        client_occurred_at: "2026-12-01T02:00:00.000Z",
      },
    });

    expect(r.status).toBe(201);
    expect(r.cuerpo["venta"]).toBe("aplicada");

    const historial = costHistoryEnMemoria();
    expect(historial.length).toBe(1);
    expect(historial[0]?.sku).toBe("ALTA-OFFLINE-1");
    expect(historial[0]?.costoCentavos).toBe(10_000n);
    expect(historial[0]?.precioVigenteCentavos).toBe(13_000n);
    expect(historial[0]?.motivo).toBe("alta_al_vender");

    const markups = productMarkupsEnMemoria();
    expect(markups.get("ALTA-OFFLINE-1")).toMatchObject({
      sku: "ALTA-OFFLINE-1",
      modo: "markup_fijo",
      markupBp: 3000,
      precioManualCentavos: null,
    });
  });

  it("alta al vuelo offline sin costo_centavos ni markup_bp no escribe cost_history ni product_markups", async () => {
    const r = await empujarOperacion({
      opId: "op-t5-alta-2",
      deviceCode: "CAJA1",
      deviceSeq: 2,
      hlc: "2026-12-01T02:01:00.000Z",
      modulo: "sales",
      payload: {
        lineas: [
          {
            product_id: "ALTA-OFFLINE-2",
            qty: 1,
            precio_centavos: 5_000,
            alta: { nombre: "Producto Sin Costo" },
          },
        ],
        medio: "Efectivo",
        device_code: "CAJA1",
        seq_local: 2,
        client_occurred_at: "2026-12-01T02:01:00.000Z",
      },
    });

    expect(r.status).toBe(201);
    expect(r.cuerpo["venta"]).toBe("aplicada");
    expect(costHistoryEnMemoria().length).toBe(0);
    expect(productMarkupsEnMemoria().has("ALTA-OFFLINE-2")).toBe(false);
  });
});
