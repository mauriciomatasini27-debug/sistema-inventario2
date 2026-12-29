import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CHIPS_DOCENA,
  CHIPS_PESO_GRAMOS,
  MODO_PESO_DEFECTO,
  PASO_GRAMOS_VENTA,
  UMBRAL_AVISO_KG_GRAMOS,
  parsearEntradaPesoVenta,
  pasoCantidadCarrito,
  textoEtiquetaCantidad,
  textoEtiquetaPrecio,
  textoPlaceholderCantidad,
} from "../src/modules/sales/entrada_cantidad_venta.js";
import { calcularDigitoVerificadorEan13 } from "../src/modules/stock/balanza.js";
import { resolverLectura } from "../src/modules/stock/escaner.js";
import {
  armarCobroDesdeCarrito,
  calcularDescuentoCarrito,
  fusionarLinea,
} from "../src/modules/sales/carrito_armar_cobro.js";
import { totalCentavosCarrito } from "../src/modules/sales/vuelto_efectivo.js";
import { hitsCatalogoLocal, unirHits } from "../src/modules/sales/buscar_venta_ticket.js";
import { construir_resumen_ticket } from "../src/modules/sales/ticket_share.js";
import { render_ticket_thermal } from "../src/modules/sales/ticket_thermal.js";
import { buildTicketRender, LEYENDA_NO_FISCAL } from "../src/modules/sales/ticket_render.js";
import { etiquetaPrecioCatalogo } from "../src/lib/catalogo-panel.js";
import { armarAltaProducto, avisoPorPeso, avisoUnidadVenta } from "../src/modules/stock/alta-producto-panel.js";

function ean13Balanza(prefijo: string, plu5: string, valor5: string): string {
  const base12 = `${prefijo}${plu5}${valor5}`;
  return `${base12}${calcularDigitoVerificadorEan13(base12)}`;
}

describe("PR3 P10-136: entrada de cantidad en /venta (g | kg | $, chips peso y docena)", () => {
  it("expone default g, paso 50g, chips de peso y docena y etiquetas correctas", () => {
    expect(MODO_PESO_DEFECTO).toBe("g");
    expect(PASO_GRAMOS_VENTA).toBe(50);
    expect(UMBRAL_AVISO_KG_GRAMOS).toBe(25_000);
    expect(CHIPS_PESO_GRAMOS.map((c) => c.gramos)).toEqual([100, 150, 250, 500, 1000]);
    expect(CHIPS_DOCENA.map((c) => c.unidades)).toEqual([3, 6, 12, 30]);
    expect(pasoCantidadCarrito("kg")).toBe(50);
    expect(pasoCantidadCarrito("docena")).toBe(1);
    expect(pasoCantidadCarrito("unidad")).toBe(1);
    expect(textoEtiquetaCantidad("kg", "g")).toBe("Peso (g)");
    expect(textoEtiquetaCantidad("kg", "kg")).toBe("Peso (kg)");
    expect(textoEtiquetaCantidad("kg", "importe")).toBe("Importe ($)");
    expect(textoEtiquetaCantidad("docena", "g")).toBe("Unidades (docena)");
    expect(textoEtiquetaPrecio("kg")).toBe("Precio ($/kg)");
    expect(textoEtiquetaPrecio("docena")).toBe("Precio ($/doc)");
    expect(textoPlaceholderCantidad("kg", "g")).toBe("Ej. 250");
    expect(textoPlaceholderCantidad("kg", "kg")).toBe("Ej. 1,250");
    expect(textoPlaceholderCantidad("docena", "g")).toBe("Ej. 6");
  });

  it("parsea gramos directos en modo g y rechaza decimales", () => {
    expect(parsearEntradaPesoVenta({ modo: "g", texto: "350", precioPorKgCentavos: 600000 })).toEqual({
      ok: true,
      gramos: 350,
      avisoPesoAlto: null,
    });
    const bad = parsearEntradaPesoVenta({ modo: "g", texto: "0,5", precioPorKgCentavos: 600000 });
    expect(bad.ok).toBe(false);
  });

  it("en modo kg emite aviso suave por encima de 25 kg sin bloquear", () => {
    const ok25 = parsearEntradaPesoVenta({ modo: "kg", texto: "25", precioPorKgCentavos: 400000 });
    expect(ok25).toEqual({ ok: true, gramos: 25_000, avisoPesoAlto: null });

    const alto = parsearEntradaPesoVenta({ modo: "kg", texto: "30", precioPorKgCentavos: 400000 });
    expect(alto.ok).toBe(true);
    if (alto.ok) {
      expect(alto.gramos).toBe(30_000);
      expect(alto.avisoPesoAlto).toContain("30,000 kg");
    }
  });

  it("en modo importe ($) calcula gramos desde pesos y exige precio por kg > 0", () => {
    const r = parsearEntradaPesoVenta({ modo: "importe", texto: "1500", precioPorKgCentavos: 600000 });
    expect(r).toEqual({ ok: true, gramos: 250, avisoPesoAlto: null });

    const sinPrecio = parsearEntradaPesoVenta({ modo: "importe", texto: "1500", precioPorKgCentavos: 0 });
    expect(sinPrecio.ok).toBe(false);
  });
});

describe("PR3 P10-136: balanza EAN-13 en resolverLectura", () => {
  it("resuelve etiqueta de peso (prefijo 20) desde catálogo local por PLU 5 dígitos o normalizado", async () => {
    const eanPeso = ean13Balanza("20", "00123", "00350");
    const res = await resolverLectura({
      raw: eanPeso,
      tenantId: "t-balanza",
      skusLocales: ["QUESO-CREMOSO"],
      codigosLocales: { "123": "QUESO-CREMOSO" },
      fetch: async () => {
        throw new Error("no debería llamar red si resuelve local");
      },
    });
    expect(res.estado).toBe("encontrado");
    if (res.estado === "encontrado") {
      expect(res.sku).toBe("QUESO-CREMOSO");
      expect(res.balanza).toMatchObject({ tipo: "peso", plu: "00123", pluNormalizado: "123", gramos: 350 });
    }
  });

  it("resuelve etiqueta de importe (prefijo 23) por red y propaga unidadVenta", async () => {
    const eanImporte = ean13Balanza("23", "00456", "02500");
    const res = await resolverLectura({
      raw: eanImporte,
      tenantId: "t-balanza",
      skusLocales: [],
      codigosLocales: {},
      fetch: async (url) => ({
        ok: true,
        json: async () =>
          new URL(url, "http://local").searchParams.get("codigo") === "00456"
            ? { productos: [{ sku: "JAMON", nombre: "Jamón cocido", precioCentavos: 1000000, por_peso: true, unidad_venta: "kg" }] }
            : { productos: [] },
      }),
    });
    expect(res.estado).toBe("encontrado");
    if (res.estado === "encontrado") {
      expect(res.sku).toBe("JAMON");
      expect(res.unidadVenta).toBe("kg");
      expect(res.balanza).toMatchObject({ tipo: "importe", importeCentavos: 250000n });
    }
  });
});

describe("PR3 P10-136: carrito, vuelto, búsqueda y tickets con docenas y kg", () => {
  it("fusiona, calcula descuentos y arma cobro correctamente para unidad, kg y docena", () => {
    const f1 = fusionarLinea([], { product_id: "HUEVOS", qty: 6, precio_centavos: 360000, unidadVenta: "docena" });
    expect(f1.ok).toBe(true);
    if (!f1.ok) return;

    const f2 = fusionarLinea(f1.carrito, { product_id: "HUEVOS", qty: 6, precio_centavos: 360000, unidadVenta: "docena" });
    expect(f2.ok).toBe(true);
    if (!f2.ok) return;
    expect(f2.carrito[0]?.qty).toBe(12);
    expect(f2.carrito[0]?.unidadVenta).toBe("docena");

    const choque = fusionarLinea(f2.carrito, { product_id: "HUEVOS", qty: 1, precio_centavos: 360000 });
    expect(choque).toEqual({ ok: false, codigo: "qty_invalida" });

    const f3 = fusionarLinea(f2.carrito, { product_id: "QUESO", qty: 250, precio_centavos: 800000, unidadVenta: "kg" });
    expect(f3.ok).toBe(true);
    if (!f3.ok) return;

    expect(totalCentavosCarrito(f3.carrito)).toBe(360000 + 200000);
    const desc = calcularDescuentoCarrito(f3.carrito, { tipo: "porcentaje", porcentajeBp: 1000 });
    expect(desc.ok).toBe(true);
    if (desc.ok) expect(desc.calculo.totalNetoCentavos).toBe(504000n);

    const cobro = armarCobroDesdeCarrito({
      carrito: f3.carrito,
      medio: "Efectivo",
      device_code: "c1",
      seq_local: 1,
      offline: false,
      occurredAtIso: "2026-12-29T15:00:00.000Z",
    });
    expect(cobro.ok).toBe(true);
    if (!cobro.ok) return;
    expect(cobro.payload.lineas[0]?.unidad_venta).toBe("docena");
    expect(cobro.payload.lineas[1]?.unidad_venta).toBe("kg");
    expect(cobro.payload.lineas[1]?.por_peso).toBe(true);
    expect(cobro.ticketBase.total).toBe("560000");
    expect(cobro.ticketBase.lineas[0]?.descripcion).toContain("1 doc (12 u)");
  });

  it("propaga unidadVenta en hitsCatalogoLocal y unirHits", () => {
    const snap = {
      productos: {
        HUEVOS: { stock: 60, precioCentavos: 360000, porPeso: false, unidadVenta: "docena" as const },
      },
      codigos: {},
    };
    const locales = hitsCatalogoLocal(snap, "huevos");
    expect(locales[0]?.unidadVenta).toBe("docena");
    const unidos = unirHits("huevos", locales, [
      { sku: "HUEVOS", nombre: "Huevos blancos", precioCentavos: 360000, unidad_venta: "docena" },
    ]);
    expect(unidos[0]?.unidadVenta).toBe("docena");
  });

  it("formatea docenas en ticket_share, ticket_thermal y ticket_render", () => {
    const wa = construir_resumen_ticket({
      definitivo: "T-000001",
      provisorio: "c1-1",
      totalCentavos: 180000n,
      medio: "Efectivo",
      comercio: "Almacén",
      lineas: [{ sku: "HUEVOS", cantidad: 6, precioCentavos: 360000n, unidadVenta: "docena" }],
    });
    expect(wa).toContain("1/2 doc (6 u)");
    expect(wa).toContain("/doc");

    const thermal = render_ticket_thermal({
      comercio: "Almacén",
      ticketDefinitivo: "T-000001",
      provisorio: "c1-1",
      fechaIso: "2026-12-29T15:00:00-03:00",
      medio: "Efectivo",
      lineas: [{ sku: "HUEVOS", cantidad: 6, precioCentavos: 360000n, unidadVenta: "docena" }],
      totalBrutoCentavos: 180000n,
      totalDescuentoCentavos: 0n,
      totalNetoCentavos: 180000n,
    });
    expect(thermal.ok).toBe(true);
    if (thermal.ok) {
      expect(thermal.cols48).toContain("1/2 doc (6 u)");
      expect(thermal.cols48).toContain("/doc");
    }

    const rendered = buildTicketRender({
      comercio: "Almacén",
      ticket: {
        kind: "online",
        definitivo: "T-000001",
        provisorio: "c1-1",
        totalCentavos: 180000n,
        medio: "Efectivo",
        leyenda: LEYENDA_NO_FISCAL,
      },
      lineas: [
        {
          sku: "HUEVOS",
          cantidad: 6,
          brutoCentavos: 180000n,
          descLineaCentavos: 0n,
          descTicketCentavos: 0n,
          netoCentavos: 180000n,
          unidadVenta: "docena",
          precioCentavos: 360000n,
        },
      ],
      linkPublico: "https://ejemplo.ar/t/abc",
      fechaIso: "2026-12-29T15:00:00-03:00",
    });
    expect(rendered.text).toContain("1/2 doc (6 u)");
    expect(rendered.html).toContain("/doc");
  });
});

describe("PR3 P10-136: panel catálogo y cableado UI", () => {
  it("etiquetaPrecioCatalogo, avisoUnidadVenta y armarAltaProducto cubren unidad, kg y docena", () => {
    expect(etiquetaPrecioCatalogo({ precioCentavos: 360000, unidadVenta: "docena" })).toBe("$ 3.600,00 / doc");
    expect(avisoUnidadVenta("kg")).toBe(avisoPorPeso(true));
    expect(avisoUnidadVenta("docena")).toContain("12 unidades");
    expect(avisoUnidadVenta("unidad")).toBe("");
    const cuerpo = armarAltaProducto({
      nombre: "Huevos",
      precioCentavos: 360000,
      unidadVenta: "docena",
      entropiaSku: "pr3-doc",
    });
    expect(cuerpo).toMatchObject({ por_peso: false, unidad_venta: "docena" });
  });

  it("cablea controles de peso, docena, balanza y selector de panel en las páginas Astro/TSX", () => {
    const venta = readFileSync("src/pages/venta.astro", "utf8");
    expect(venta).toContain('id="peso-controles"');
    expect(venta).toContain('id="docena-controles"');
    expect(venta).toContain('id="peso-aviso-alto"');
    expect(venta).toContain('data-modo-peso="g"');
    expect(venta).toContain('data-chip-gramos="250"');
    expect(venta).toContain('data-chip-docena="30"');
    expect(venta).toContain("resolverPesoEtiquetaBalanza");

    const panel = readFileSync("src/pages/panel/_secciones/ProductosCatalogo.astro", "utf8");
    expect(panel).toContain('id="alta-unidad-venta"');
    expect(panel).toContain('value="docena"');

    const tabla = readFileSync("src/components/panel/TablaCatalogo.tsx", "utf8");
    expect(tabla).toContain("Por docena");
    expect(tabla).toContain("/ doc");
  });

  it("prioriza match exacto remoto sobre etiqueta balanza y preserva docena en unirHits", async () => {
    const eanExacto = ean13Balanza("20", "00123", "00350");
    const res = await resolverLectura({
      raw: eanExacto,
      tenantId: "t1",
      skusLocales: [],
      codigosLocales: { "00123": "QUESO-PLU" },
      fetch: async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes(eanExacto)
            ? { productos: [{ sku: "EXACTO-20", nombre: "Exacto", precioCentavos: 1000, unidad_venta: "unidad" }] }
            : { productos: [] },
      }),
    });
    expect(res.estado).toBe("encontrado");
    if (res.estado === "encontrado") {
      expect(res.sku).toBe("EXACTO-20");
      expect(res.balanza).toBeUndefined();
    }

    const unidos = unirHits(
      "huevos",
      [{ sku: "HUEVOS", nombre: "Huevos", precioCentavos: 360000, stock: 24, porPeso: false, unidadVenta: "docena" }],
      [{ sku: "HUEVOS", nombre: "Huevos", precioCentavos: 360000, por_peso: false }],
    );
    expect(unidos[0]?.unidadVenta).toBe("docena");
  });

  it("rechaza contradicciones porPeso/unidadVenta, avisa >25 kg y protege SKU en térmica 32 cols", () => {
    const contradiccion = fusionarLinea([], {
      product_id: "HUEVOS",
      qty: 6,
      precio_centavos: 360000,
      porPeso: true,
      unidadVenta: "docena",
    });
    expect(contradiccion.ok).toBe(false);

    const limite = parsearEntradaPesoVenta({ modo: "kg", texto: "25,001", precioPorKgCentavos: 100000 });
    expect(limite.ok).toBe(true);
    if (limite.ok) expect(limite.avisoPesoAlto).toContain("25 kg");

    const thermal32 = render_ticket_thermal({
      comercio: "Almacen",
      ticketDefinitivo: "T-32",
      provisorio: "P-32",
      fechaIso: "2026-12-29T12:00:00Z",
      medio: "Efectivo",
      lineas: [
        {
          sku: "HUEVOS-CAMPO",
          cantidad: 18,
          precioCentavos: 360000n,
          unidadVenta: "docena",
        },
      ],
      totalBrutoCentavos: 540000n,
      totalDescuentoCentavos: 0n,
      totalNetoCentavos: 540000n,
    });
    expect(thermal32.ok).toBe(true);
    if (thermal32.ok) {
      expect(thermal32.cols32).toContain("HUEVOS-CAMPO");
      expect(thermal32.cols32).toContain("1 1/2 doc (18 u)");
    }
  });
});
