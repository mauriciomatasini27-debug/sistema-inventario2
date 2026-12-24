import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  actualizarPrecioCatalogoLocal,
  agregarProvisorio,
  claveCatalogo,
  esPorPesoLocal,
  leerCatalogoLocal,
  precioLocal,
  VERSION_CATALOGO,
  type StorageCatalogo,
} from "../src/offline/catalogo-local.js";
import { stockLocal } from "../src/offline/stock-local.js";
import { resolverLectura } from "../src/modules/stock/escaner.js";

function crearMemoria(): StorageCatalogo {
  const mapa = new Map<string, string>();
  return {
    getItem: (k) => mapa.get(k) ?? null,
    setItem: (k, v) => {
      mapa.set(k, v);
    },
    removeItem: (k) => {
      mapa.delete(k);
    },
  };
}

describe("POS /venta: persistencia local, resolucion HTTP y controles UX", () => {
  it("actualizarPrecioCatalogoLocal y stockLocal resuelven SKU case-insensitive y bloquean claves peligrosas", () => {
    const storage = crearMemoria();
    const clave = claveCatalogo("t1")!;
    storage.setItem(
      clave,
      JSON.stringify({
        version: VERSION_CATALOGO,
        descargadoEl: "2026-12-24T12:00:00.000Z",
        productos: {
          "demo-sku-0": { stock: 4, precioCentavos: 0, porPeso: false },
          "SKU-PESO": { stock: 2, precioCentavos: 150000, porPeso: true },
        },
        codigos: { "7790001": "demo-sku-0" },
      }),
    );

    const actualizado = actualizarPrecioCatalogoLocal(storage, "t1", "DEMO-SKU-0", 245000);
    expect(actualizado?.productos["demo-sku-0"]).toEqual({
      stock: 4,
      precioCentavos: 245000,
      porPeso: false,
    });
    const leido = leerCatalogoLocal(storage, "t1");
    expect(precioLocal(leido, "DEMO-SKU-0")).toBe(245000);
    expect(precioLocal(leido, "demo-sku-0")).toBe(245000);
    expect(esPorPesoLocal(leido, "sku-peso")).toBe(true);
    expect(stockLocal(leido, [], "DEMO-SKU-0", 1)).toBe(3);

    const sinDuplicar = agregarProvisorio(storage, "t1", "DEMO-SKU-0", 99900);
    expect(Object.keys(sinDuplicar.productos)).toEqual(["demo-sku-0", "SKU-PESO"]);
    expect(precioLocal(sinDuplicar, "demo-sku-0")).toBe(245000);

    const peligroso = actualizarPrecioCatalogoLocal(storage, "t1", "CONSTRUCTOR", 10000);
    expect(Object.keys(peligroso?.productos ?? {})).toEqual(["demo-sku-0", "SKU-PESO"]);
  });

  it("resolverLectura propaga precioCentavos y nombre cuando resuelve por red", async () => {
    const res = await resolverLectura({
      raw: "7790895000997",
      tenantId: "t1",
      skusLocales: [],
      codigosLocales: {},
      fetch: async () => ({
        ok: true,
        json: async () => ({
          productos: [{ sku: "COCA-500", nombre: "Coca Cola 500ml", precioCentavos: 180000, porPeso: false }],
        }),
      }),
    });
    expect(res).toEqual({
      estado: "encontrado",
      sku: "COCA-500",
      precioCentavos: 180000,
      nombre: "Coca Cola 500ml",
      porPeso: false,
    });
  });

  it("venta.astro mantiene CSS global de carrito, hoja-cuerpo en dialogs, freno $0 y aviso de fallo PATCH", () => {
    const s = readFileSync(join(process.cwd(), "src/pages/venta.astro"), "utf8");
    const globalIdx = s.indexOf("<style is:global>");
    expect(globalIdx).toBeGreaterThan(-1);
    const bloqueGlobal = s.slice(globalIdx);
    expect(bloqueGlobal).toContain("#lista-carrito .fila-cabecera");
    expect(bloqueGlobal).toContain("#lista-carrito .fila-controles");
    expect(s).toContain('class="hoja-cuerpo"');
    expect(s).toContain('id="agregar-linea"');
    expect(s).toContain('id="hoja-precio-linea"');
    expect(s).toContain("parseo.centavos <= 0");
    expect(s).toContain("cerrarVisorCamara(!frenoPorDato)");
    expect(s).toContain("max-height: calc(100dvh - 24px)");
    expect(s).toContain("patchSeqPorSku");
  });
});
