import { afterEach, describe, expect, it } from "vitest";
import {
  buscarEnCatalogoMaestroPorCodigo,
  buscarEnCatalogoMaestroPorTexto,
  esCodigoBalanza,
  limpiarCatalogoMaestroMemoria,
  normalizarGtin14,
  registrarCatalogoMaestroMemoria,
  registrarCatalogoOffMemoria,
} from "../src/lib/repos/catalogo-maestro.js";
import { resolverLectura } from "../src/modules/stock/escaner.js";

afterEach(() => {
  limpiarCatalogoMaestroMemoria();
});

describe("catalogo-maestro", () => {
  it("normaliza EAN-13, EAN-8 y UPC-A válidos a GTIN-14 y rechaza dígitos inválidos", () => {
    expect(normalizarGtin14("7790895000997")).toBe("07790895000997");
    expect(normalizarGtin14("77980229")).toBe("00000077980229");
    expect(normalizarGtin14("070330200487")).toBe("00070330200487");
    expect(normalizarGtin14("7790895000998")).toBeNull();
    expect(normalizarGtin14("ABC-123")).toBeNull();
  });

  it("detecta códigos de balanza (prefijo 20-29) para no consultar el catálogo maestro", () => {
    expect(esCodigoBalanza("2000123004501")).toBe(true);
    expect(esCodigoBalanza("2912345001009")).toBe(true);
    expect(esCodigoBalanza("7790895000997")).toBe(false);
  });

  it("devuelve la sugerencia del catálogo maestro en modo memoria", async () => {
    registrarCatalogoMaestroMemoria({
      gtin14: "07790895000997",
      ean: "7790895000997",
      nombre: "Coca-Cola Sabor Original 2.25 l",
      marca: "Coca-Cola",
      descripcionCompleta: "Gaseosa sabor cola original 2.25 l",
      sector: "bebidas",
      contenidoNeto: "2.25 l",
      controlaVencimiento: true,
      porPeso: false,
      fuente: "curado",
    });

    const hit = await buscarEnCatalogoMaestroPorCodigo("7790895000997");
    expect(hit?.nombre).toBe("Coca-Cola Sabor Original 2.25 l");
    expect(hit?.sector).toBe("bebidas");
    expect(await buscarEnCatalogoMaestroPorCodigo("2000123004501")).toBeNull();
  });

  it("resolverLectura propaga sugerenciaMaestro cuando el producto no está en el tenant", async () => {
    const res = await resolverLectura({
      raw: "7790895000997",
      tenantId: "t-1",
      skusLocales: [],
      fetch: async (url) => {
        if (url.includes("?codigo=")) {
          return {
            ok: true,
            json: async () => ({
              productos: [],
              alta_corta: {
                codigo: "7790895000997",
                sugerencia_maestro: {
                  ean: "7790895000997",
                  nombre: "Coca-Cola Sabor Original 2.25 l",
                  marca: "Coca-Cola",
                  descripcion_completa: "Gaseosa sabor cola original 2.25 l",
                  sector: "bebidas",
                  contenido_neto: "2.25 l",
                  controla_vencimiento: true,
                  por_peso: false,
                  fuente: "curado",
                },
              },
            }),
          };
        }
        return { ok: true, json: async () => ({ productos: [] }) };
      },
    });

    expect(res.estado).toBe("desconocido");
    if (res.estado === "desconocido") {
      expect(res.sugerenciaMaestro?.nombre).toBe("Coca-Cola Sabor Original 2.25 l");
      expect(res.sugerenciaMaestro?.sector).toBe("bebidas");
    }
  });

  it("prioriza catálogo maestro (SEPA/curado) sobre Open Food Facts y cae a OFF como respaldo", async () => {
    registrarCatalogoOffMemoria({
      gtin14: "07790895000997",
      ean: "7790895000997",
      nombre: "Coca Cola OFF",
      marca: "Coca-Cola",
      descripcionCompleta: null,
      sector: "bebidas",
      contenidoNeto: "2.25 l",
      controlaVencimiento: true,
      porPeso: false,
      fuente: "openfoodfacts",
    });
    const soloOff = await buscarEnCatalogoMaestroPorCodigo("7790895000997");
    expect(soloOff?.fuente).toBe("openfoodfacts");

    registrarCatalogoMaestroMemoria({
      gtin14: "07790895000997",
      ean: "7790895000997",
      nombre: "Coca-Cola Sabor Original 2.25 l",
      marca: "Coca-Cola",
      descripcionCompleta: null,
      sector: "bebidas",
      contenidoNeto: "2.25 l",
      controlaVencimiento: true,
      porPeso: false,
      fuente: "curado",
    });
    const conCurado = await buscarEnCatalogoMaestroPorCodigo("7790895000997");
    expect(conCurado?.fuente).toBe("curado");
    expect(conCurado?.nombre).toBe("Coca-Cola Sabor Original 2.25 l");
  });

  it("busca por texto sin tildes, deduplica entre fuentes y exige mínimo 2 caracteres", async () => {
    registrarCatalogoMaestroMemoria({
      gtin14: "07790387110159",
      ean: "7790387110159",
      nombre: "Taragüi Yerba Mate 1 kg",
      marca: "Taragüi",
      descripcionCompleta: null,
      sector: "infusiones",
      contenidoNeto: "1 kg",
      controlaVencimiento: true,
      porPeso: false,
      fuente: "curado",
    });
    registrarCatalogoOffMemoria({
      gtin14: "07790387110159",
      ean: "7790387110159",
      nombre: "Taragui Yerba OFF",
      marca: "Taragüi",
      descripcionCompleta: null,
      sector: "infusiones",
      contenidoNeto: "1 kg",
      controlaVencimiento: true,
      porPeso: false,
      fuente: "openfoodfacts",
    });

    expect(await buscarEnCatalogoMaestroPorTexto("a")).toEqual([]);
    const hits = await buscarEnCatalogoMaestroPorTexto("taragui yerba");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.fuente).toBe("curado");
  });
});
