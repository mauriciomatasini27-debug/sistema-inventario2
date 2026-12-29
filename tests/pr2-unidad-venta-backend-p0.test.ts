import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { resetStore, store } from "../src/lib/store.js";
import { POST as postProducts, PATCH as patchProducts, GET as getProducts } from "../src/pages/api/products.js";
import { salesLineSchema } from "../src/lib/validation.js";
import { registrar_venta } from "../src/modules/sales/registro_venta.js";
import { vender_mostrador } from "../src/modules/sales/vender_mostrador.js";
import { aplicar_descuentos, detectarLineasBajoCosto } from "../src/modules/sales/descuentos.js";
import { venta_a_cuenta, sinConfirmarExceso } from "../src/modules/credit/fiado.js";
import { resolverCredito } from "../src/modules/credit/limite.js";
import { calcular_rotacion } from "../src/modules/analytics/agregador.js";
import { fuente_memoria } from "../src/modules/analytics/fuente.js";
import type { SkuRot } from "../src/modules/analytics/tipos.js";
import type { LotId, Sku } from "../src/modules/inventario/inventario.js";
import { leerLote } from "../src/lib/repos/sync.js";
import { leerLineasTicket } from "../src/lib/repos/tickets.js";
import {
  agregarProvisorio,
  descargarCatalogo,
  esPorPesoLocal,
  leerCatalogoLocal,
  unidadVentaLocal,
  type StorageCatalogo,
} from "../src/offline/catalogo-local.js";
import { agregarLineaTicket } from "../src/lib/ticket-memoria.js";

function modoSingleSinDb(): void {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

function crearStorageMemoria(): StorageCatalogo {
  const mapa = new Map<string, string>();
  return {
    getItem: (k) => mapa.get(k) ?? null,
    setItem: (k, v) => {
      mapa.set(k, v);
    },
    removeItem: (k) => {
      mapa.delete(k);
    },
    keys: () => [...mapa.keys()],
  };
}

describe("PR2 P10-135: validación salesLineSchema contra contradicciones", () => {
  it("rechaza contradicción por_peso vs unidad_venta en raíz y en alta", () => {
    const rRaiz = salesLineSchema.safeParse({
      product_id: "HUEVOS",
      qty: 6,
      precio_centavos: 240000,
      por_peso: true,
      unidad_venta: "docena",
    });
    expect(rRaiz.success).toBe(false);

    const rAlta = salesLineSchema.safeParse({
      product_id: "HUEVOS",
      qty: 6,
      precio_centavos: 240000,
      alta: { nombre: "Huevos", por_peso: true, unidad_venta: "docena" },
    });
    expect(rAlta.success).toBe(false);

    const rOk = salesLineSchema.safeParse({
      product_id: "QUESO",
      qty: 1500,
      precio_centavos: 400000,
      unidad_venta: "kg",
    });
    expect(rOk.success).toBe(true);
  });
});

describe("PR2 P10-135: fiado por peso y docena", () => {
  const resCredito = resolverCredito({
    customerId: "cust-1",
    topeAlmacenado: 0n,
    saldoCentavos: 0n,
    rol: "dueno",
  });
  if (!resCredito.ok) throw new Error("creditoBase inválido");
  const creditoBase = resCredito.valor;
  const moraOk = { estado: "al_dia" as const, diasMax: 0 };

  it("cobra gramos (> 999) y docenas correctamente en venta_a_cuenta", () => {
    const r = venta_a_cuenta({
      idempotencyKey: "fiado-kg-doc-1",
      lineas: [
        { sku: "QUESO" as Sku, cantidad: 1500, precioCentavos: 400000n, unidadVenta: "kg" },
        { sku: "HUEVOS" as Sku, cantidad: 6, precioCentavos: 240000n, unidadVenta: "docena" },
      ],
      deviceCode: "caja-1",
      seqLocal: 1,
      offline: false,
      lotes: [
        { id: "l1" as LotId, sku: "QUESO" as Sku, cantidad: 5000, venceEl: null, costoCentavos: 200000n },
        { id: "l2" as LotId, sku: "HUEVOS" as Sku, cantidad: 30, venceEl: null, costoCentavos: 150000n },
      ],
      vistos: new Map(),
      ultimoDefinitivo: null,
      credito: creditoBase,
      ahoraMs: Date.now(),
      mora: moraOk,
      confirmacion: sinConfirmarExceso(),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.efecto.ticket.totalCentavos).toBe(720000n);
    expect(r.efecto.lineasConDescuento[0]?.brutoCentavos).toBe(600000n);
    expect(r.efecto.lineasConDescuento[1]?.brutoCentavos).toBe(120000n);
  });

  it("rechaza docena > 999 y kg > 1_000_000 en venta_a_cuenta", () => {
    const rDoc = venta_a_cuenta({
      idempotencyKey: "fiado-doc-over",
      lineas: [{ sku: "HUEVOS" as Sku, cantidad: 1000, precioCentavos: 240000n, unidadVenta: "docena" }],
      deviceCode: "caja-1",
      seqLocal: 2,
      offline: false,
      lotes: [{ id: "l2" as LotId, sku: "HUEVOS" as Sku, cantidad: 2000, venceEl: null, costoCentavos: 100000n }],
      vistos: new Map(),
      ultimoDefinitivo: null,
      credito: creditoBase,
      ahoraMs: Date.now(),
      mora: moraOk,
      confirmacion: sinConfirmarExceso(),
    });
    expect(rDoc).toMatchObject({ ok: false, codigo: "LINEA_INVALIDA", status: 422 });

    const rKg = venta_a_cuenta({
      idempotencyKey: "fiado-kg-over",
      lineas: [{ sku: "QUESO" as Sku, cantidad: 1_000_001, precioCentavos: 400000n, unidadVenta: "kg" }],
      deviceCode: "caja-1",
      seqLocal: 3,
      offline: false,
      lotes: [{ id: "l1" as LotId, sku: "QUESO" as Sku, cantidad: 2_000_000, venceEl: null, costoCentavos: 200000n }],
      vistos: new Map(),
      ultimoDefinitivo: null,
      credito: creditoBase,
      ahoraMs: Date.now(),
      mora: moraOk,
      confirmacion: sinConfirmarExceso(),
    });
    expect(rKg).toMatchObject({ ok: false, codigo: "LINEA_INVALIDA", status: 422 });
  });
});

describe("PR2 P10-135: descuentos, bajo costo y vender_mostrador por unidadVenta", () => {
  it("calcula subtotales y alerta de bajo costo para docena y kg", () => {
    const calc = aplicar_descuentos({
      lineas: [
        { sku: "HUEVOS", cantidad: 6, precioCentavos: 200000n, unidadVenta: "docena" },
        { sku: "QUESO", cantidad: 250, precioCentavos: 800000n, unidadVenta: "kg" },
      ],
    });
    expect(calc.ok).toBe(true);
    if (!calc.ok) return;
    expect(calc.calculo.totalBrutoCentavos).toBe(300000n);
    const bajos = detectarLineasBajoCosto(
      calc.calculo.lineas,
      new Map([
        ["HUEVOS", 240000n],
        ["QUESO", 600000n],
      ]),
      new Map([
        ["HUEVOS", "docena"],
        ["QUESO", "kg"],
      ]),
    );
    expect(bajos).toEqual(["HUEVOS"]);
  });

  it("vender_mostrador cobra maple de 30 huevos a precio por docena", () => {
    const r = vender_mostrador({
      idempotencyKey: "v-doc-1",
      lineas: [{ sku: "HUEVOS" as Sku, cantidad: 30, precioCentavos: 240000n, unidadVenta: "docena" }],
      medio: "Efectivo",
      deviceCode: "caja-1",
      seqLocal: 1,
      offline: false,
      lotes: [{ id: "l1" as LotId, sku: "HUEVOS" as Sku, cantidad: 60, venceEl: null, costoCentavos: 180000n }],
      vistos: new Map(),
      ultimoDefinitivo: null,
      grant: { rol: "dueno" },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.efecto.ticket.totalCentavos).toBe(600000n);
  });
});

describe("PR2 P10-135: registro_venta viaMemoria orden de alta y snapshot unidad_venta", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("primera venta con alta por peso o docena cobra según la unidad y guarda snapshot", async () => {
    const r = await registrar_venta({
      key: "v-alta-unidad-1",
      lineas: [
        {
          product_id: "SALAME-ALTA",
          qty: 250,
          precio_centavos: 1200000,
          alta: { nombre: "Salame", por_peso: true },
        },
        {
          product_id: "HUEVO-ALTA",
          qty: 6,
          precio_centavos: 300000,
          alta: { nombre: "Huevos", unidad_venta: "docena" },
        },
      ],
      medio: "Efectivo",
      deviceCode: "caja-1",
      seqLocal: 1,
      offline: false,
      clientOccurredAt: "2026-12-29T12:00:00.000Z",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.venta.efecto.ticket.totalCentavos).toBe(450000n);
    expect(store.productos.get("SALAME-ALTA")?.unidadVenta).toBe("kg");
    expect(store.productos.get("SALAME-ALTA")?.porPeso).toBe(true);
    expect(store.productos.get("HUEVO-ALTA")?.unidadVenta).toBe("docena");
    expect(store.productos.get("HUEVO-ALTA")?.porPeso).toBe(false);
    expect(store.ticketLineas.find((l) => l.product_id === "SALAME-ALTA")?.unidad_venta).toBe("kg");
    expect(store.ticketLineas.find((l) => l.product_id === "HUEVO-ALTA")?.unidad_venta).toBe("docena");
  });

  it("dos líneas con el mismo SKU nuevo donde solo la primera trae alta no pisan la unidad a unidad", async () => {
    const r = await registrar_venta({
      key: "v-alta-dup-1",
      lineas: [
        {
          product_id: "QUESO-DUP",
          qty: 500,
          precio_centavos: 400000,
          alta: { nombre: "Queso Dup", unidad_venta: "kg" },
        },
        {
          product_id: "QUESO-DUP",
          qty: 250,
          precio_centavos: 400000,
        },
      ],
      medio: "Efectivo",
      deviceCode: "caja-1",
      seqLocal: 3,
      offline: false,
      clientOccurredAt: "2026-12-29T12:00:00.000Z",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.venta.efecto.ticket.totalCentavos).toBe(300000n);
    expect(store.ticketLineas.every((l) => l.unidad_venta === "kg")).toBe(true);
  });

  it("si falla la venta con alta, no deja el producto contaminando el store", async () => {
    const r = await registrar_venta({
      key: "v-alta-falla-1",
      lineas: [
        {
          product_id: "QUESO-ROLLBACK",
          qty: 500,
          precio_centavos: 400000,
          alta: { nombre: "Queso Rollback", unidad_venta: "kg" },
        },
      ],
      medio: "Efectivo",
      pagos: [{ medio: "Efectivo", monto_centavos: 1 }],
      deviceCode: "caja-1",
      seqLocal: 2,
      offline: false,
      clientOccurredAt: "2026-12-29T12:00:00.000Z",
    });
    expect(r).toMatchObject({ ok: false, codigo: "PAGOS_NO_SUMAN", status: 422 });
    expect(store.productos.has("QUESO-ROLLBACK")).toBe(false);
    expect(store.ticketLineas).toHaveLength(0);
  });

  it("leerLineasTicket sin ticketDiscounts calcula bruto con subtotalPorUnidad para kg y docena", async () => {
    agregarLineaTicket({
      sale_id: "sale-fallback-1",
      product_id: "QUESO-FB",
      qty: 500,
      precio_centavos: "400000",
      unidad_venta: "kg",
    });
    agregarLineaTicket({
      sale_id: "sale-fallback-1",
      product_id: "HUEVOS-FB",
      qty: 6,
      precio_centavos: "240000",
      unidad_venta: "docena",
    });
    const lineas = await leerLineasTicket("sale-fallback-1");
    expect(lineas[0]?.bruto_centavos).toBe("200000");
    expect(lineas[1]?.bruto_centavos).toBe("120000");
  });
});

describe("PR2 P10-135: analytics valorizadoCentavos sin inflación 1000x ni 12x", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("valoriza kg por gramos/1000, docena por unidades/12 y unidad directo", () => {
    const res = calcular_rotacion({
      movimientos: [],
      stockInicial: new Map([
        ["QUESO" as SkuRot, 2500],
        ["HUEVOS" as SkuRot, 18],
        ["GASEOSA" as SkuRot, 10],
      ]),
      catalogo: [
        {
          sku: "QUESO" as SkuRot,
          nombre: "Queso",
          categoria: null,
          ubicacion: null,
          costoCentavos: 400000n,
          precioCentavos: 600000n,
          excluidoDormidos: false,
          stockActual: 2500,
          unidadVenta: "kg",
        },
        {
          sku: "HUEVOS" as SkuRot,
          nombre: "Huevos",
          categoria: null,
          ubicacion: null,
          costoCentavos: 240000n,
          precioCentavos: 360000n,
          excluidoDormidos: false,
          stockActual: 18,
          unidadVenta: "docena",
        },
        {
          sku: "GASEOSA" as SkuRot,
          nombre: "Gaseosa",
          categoria: null,
          ubicacion: null,
          costoCentavos: 100000n,
          precioCentavos: 150000n,
          excluidoDormidos: false,
          stockActual: 10,
          unidadVenta: "unidad",
        },
      ],
      params: { desde: "2026-12-01", hasta: "2026-12-28", hoy: "2026-12-28", ventanaCoberturaDias: 28 },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const porSku = new Map(res.valor.map((f) => [f.sku as string, f.valorizadoCentavos]));
    expect(porSku.get("QUESO")).toBe(1000000n);
    expect(porSku.get("HUEVOS")).toBe(360000n);
    expect(porSku.get("GASEOSA")).toBe(1000000n);
  });

  it("fuente_memoria propaga unidadVenta y porPeso desde store.productos", () => {
    store.stock.set("HUEVOS", 24);
    store.productos.set("HUEVOS", {
      sku: "HUEVOS",
      nombre: "Huevos",
      precioCentavos: 300000,
      porPeso: false,
      unidadVenta: "docena",
      sector: "frescos",
      locationId: null,
      archivado: false,
      controlaVencimiento: false,
      estado: "activo",
      minStock: null,
      reorderQty: null,
    });
    const { catalogo } = fuente_memoria();
    const foto = catalogo.find((c) => c.sku === "HUEVOS");
    expect(foto?.unidadVenta).toBe("docena");
    expect(foto?.porPeso).toBe(false);
  });
});

describe("PR2 P10-135: API /api/products sincroniza unidad_venta y por_peso", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("acepta unidad_venta en POST/PATCH, preserva docena ante por_peso:false legado y rechaza contradicciones", async () => {
    const rDoc = (await postProducts(
      ctx("http://x/api/products", {
        body: { sku: "HUE-1", nombre: "Huevos campo", precio_centavos: 360000, unidad_venta: "docena" },
      }),
    )) as Response;
    expect(rDoc.status).toBe(201);
    const jDoc = (await rDoc.json()) as { unidad_venta: string; por_peso: boolean };
    expect(jDoc.unidad_venta).toBe("docena");
    expect(jDoc.por_peso).toBe(false);

    const rLegacy = (await patchProducts(
      ctx("http://x/api/products?sku=HUE-1", { method: "PATCH", body: { nombre: "Huevos frescos", por_peso: false } }),
    )) as Response;
    expect(rLegacy.status).toBe(200);
    const jLegacy = (await rLegacy.json()) as { unidad_venta: string; por_peso: boolean };
    expect(jLegacy.unidad_venta).toBe("docena");
    expect(jLegacy.por_peso).toBe(false);

    const rContra = (await postProducts(
      ctx("http://x/api/products", {
        body: { sku: "BAD-1", nombre: "Bad", precio_centavos: 1000, unidad_venta: "docena", por_peso: true },
      }),
    )) as Response;
    expect(rContra.status).toBe(422);

    const rPatchOk = (await patchProducts(
      ctx("http://x/api/products?sku=HUE-1", { method: "PATCH", body: { unidad_venta: "kg" } }),
    )) as Response;
    expect(rPatchOk.status).toBe(200);
    const jPatchOk = (await rPatchOk.json()) as { unidad_venta: string; por_peso: boolean };
    expect(jPatchOk.unidad_venta).toBe("kg");
    expect(jPatchOk.por_peso).toBe(true);

    const rPatchContra = (await patchProducts(
      ctx("http://x/api/products?sku=HUE-1", { method: "PATCH", body: { unidad_venta: "kg", por_peso: false } }),
    )) as Response;
    expect(rPatchContra.status).toBe(422);

    agregarLineaTicket({ sale_id: "s-1", product_id: "HUE-1", qty: 500, precio_centavos: "180000", unidad_venta: "kg" });
    const rBloq = (await patchProducts(
      ctx("http://x/api/products?sku=HUE-1", { method: "PATCH", body: { unidad_venta: "docena" } }),
    )) as Response;
    expect(rBloq.status).toBe(422);

    const rGet = (await getProducts(ctx("http://x/api/products?q=HUE-1"))) as Response;
    const jGet = (await rGet.json()) as { productos: Array<{ sku: string; unidad_venta: string; por_peso: boolean }> };
    expect(jGet.productos[0]).toMatchObject({ sku: "HUE-1", unidad_venta: "kg", por_peso: true });
  });
});

describe("PR2 P10-135: sync pull y catalogo-local propagan unidad_venta", () => {
  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
  });

  it("leerLote incluye unidad_venta y catalogo-local resuelve unidadVentaLocal y esPorPesoLocal", async () => {
    await postProducts(
      ctx("http://x/api/products", {
        body: { sku: "SYNC-DOC", nombre: "Huevos", precio_centavos: 300000, unidad_venta: "docena" },
      }),
    );
    await postProducts(
      ctx("http://x/api/products", {
        body: { sku: "SYNC-KG", nombre: "Queso", precio_centavos: 500000, unidad_venta: "kg" },
      }),
    );
    const lote = await leerLote(0, 10);
    expect(lote.catalogo.unidad_venta["SYNC-DOC"]).toBe("docena");
    expect(lote.catalogo.por_peso["SYNC-DOC"]).toBe(false);
    expect(lote.catalogo.unidad_venta["SYNC-KG"]).toBe("kg");
    expect(lote.catalogo.por_peso["SYNC-KG"]).toBe(true);

    const storage = crearStorageMemoria();
    const res = await descargarCatalogo({
      tenantId: "t-sync",
      storage,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ catalogo: lote.catalogo }) }),
    });
    expect(res.ok).toBe(true);
    const snap = leerCatalogoLocal(storage, "t-sync");
    expect(unidadVentaLocal(snap, "SYNC-DOC")).toBe("docena");
    expect(esPorPesoLocal(snap, "SYNC-DOC")).toBe(false);
    expect(unidadVentaLocal(snap, "SYNC-KG")).toBe("kg");
    expect(esPorPesoLocal(snap, "SYNC-KG")).toBe(true);

    const snapProv = agregarProvisorio(storage, "t-sync", "PROV-DOC", 240000, false, "docena");
    expect(unidadVentaLocal(snapProv, "PROV-DOC")).toBe("docena");
    expect(esPorPesoLocal(snapProv, "PROV-DOC")).toBe(false);
  });
});
