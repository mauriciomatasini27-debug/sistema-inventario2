import { beforeEach, describe, expect, it } from "vitest";
import { resetStore } from "../src/lib/store.js";
import { guardarPriceSettings } from "../src/lib/repos/precios.js";
import { leerLote } from "../src/lib/repos/sync.js";
import {
  agregarProvisorio,
  claveCatalogo,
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
