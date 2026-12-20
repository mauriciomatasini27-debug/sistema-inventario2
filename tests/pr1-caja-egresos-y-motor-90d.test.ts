import { beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { resetStore, store } from "../src/lib/store.js";
import { GET as getDue, PATCH as patchDue, POST as postDue } from "../src/pages/api/cash/due-items.js";
import { registrarEgresoRetiro, revertirCaja } from "../src/lib/repos/caja.js";
import { obtenerResumenVentana90d } from "../src/lib/repos/precios-recomendacion.js";
import { CATEGORIAS_ORDEN, categoria_caja_de_orden } from "../src/modules/payments/ordenes.js";
import { recomendarPrecio, recomendarPrecioConFallback } from "../src/modules/pricing/recomendacion.js";

describe("PR 1: vencimientos categorizados, exclusión de reversiones en 90d, órdenes de pago y fallback", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
  });

  it("persiste categoria_id en vencimientos, la propaga a precarga/egreso y suma en gastosFijosCentavos 90d", async () => {
    const vence = new Date(Date.now() + 86_400_000).toISOString();
    const alta = (await postDue(
      ctx("http://x/api/cash/due-items", {
        body: { concepto: "Alquiler local", vence_el: vence, monto_centavos: 120_000, categoria_id: "alquiler" },
      }),
    )) as Response;
    expect(alta.status).toBe(201);
    const creado = (await alta.json()) as { id: string; categoriaId: string };
    expect(creado.categoriaId).toBe("alquiler");

    const pre = (await getDue(ctx(`http://x/api/cash/due-items?id=${creado.id}`))) as Response;
    expect(pre.status).toBe(200);
    const prej = (await pre.json()) as { precarga: { categoria_id: string } };
    expect(prej.precarga.categoria_id).toBe("alquiler");

    const pago = (await patchDue(
      ctx(`http://x/api/cash/due-items?id=${creado.id}`, {
        method: "PATCH",
        body: { metodo: "Transferencia" },
        headers: { "Idempotency-Key": "pr1-venc-alquiler-1" },
      }),
    )) as Response;
    expect(pago.status).toBe(200);

    const mov = store.movements.find((m) => m.origen === `vencimiento:${creado.id}`);
    expect(mov?.categoria_id).toBe("alquiler");

    const { resumen } = await obtenerResumenVentana90d({ ahora: new Date() });
    expect(resumen.gastosFijosCentavos).toBe(120_000n);
  });

  it("rechaza categoria_id inválida en POST /api/cash/due-items con 422", async () => {
    const vence = new Date(Date.now() + 86_400_000).toISOString();
    const bad = (await postDue(
      ctx("http://x/api/cash/due-items", {
        body: { concepto: "Raro", vence_el: vence, monto_centavos: 1000, categoria_id: "inventada" },
      }),
    )) as Response;
    expect(bad.status).toBe(422);
  });

  it("excluye egresos revertidos del resumen 90d en memoria", async () => {
    const movAlquiler = await registrarEgresoRetiro({
      key: "pr1-rev-1",
      montoCentavos: 200_000n,
      metodo: "Efectivo",
      categoriaId: "alquiler",
    });
    await registrarEgresoRetiro({
      key: "pr1-rev-2",
      montoCentavos: 50_000n,
      metodo: "Efectivo",
      categoriaId: "luz",
    });

    const rev = await revertirCaja({
      key: "pr1-rev-op-1",
      revierteA: movAlquiler.id,
      motivo: "cargado por error",
      actor: "dueno",
    });
    expect(rev.status).toBe(201);

    const { resumen } = await obtenerResumenVentana90d({ ahora: new Date() });
    expect(resumen.gastosFijosCentavos).toBe(50_000n);
  });

  it("amplía CATEGORIAS_ORDEN con categorías de gasto fijo faltantes y las mapea a caja", () => {
    for (const cat of ["agua", "internet", "telefono", "tasas_municipales", "sueldos", "gasto_operativo"] as const) {
      expect(CATEGORIAS_ORDEN).toContain(cat);
      expect(categoria_caja_de_orden(cat)).toBe(cat);
    }
    expect(categoria_caja_de_orden("pago_proveedores")).toBe("pago_proveedor");
  });

  it("recomendarPrecioConFallback estima con markup cuando no hay ventas 90d sin alterar recomendarPrecio", () => {
    const insumos = {
      costoCentavos: 10_000n,
      ventasNetasCentavos: 0n,
      gastosFijosCentavos: 0n,
      margenNetoObjetivoBp: 2_000,
      pasoCentavos: 1000n,
    };
    const estricto = recomendarPrecio(insumos);
    expect(estricto.estado).toBe("datos_insuficientes");
    expect(estricto.precioSugeridoCentavos).toBeNull();

    const conFallback = recomendarPrecioConFallback({ ...insumos, markupDefectoBp: 3_000 });
    expect(conFallback.usoFallbackMarkup).toBe(true);
    expect(conFallback.recomendacion.estado).toBe("datos_insuficientes");
    expect(conFallback.recomendacion.precioBrutoCentavos).toBe(13_000n);
    expect(conFallback.recomendacion.precioSugeridoCentavos).toBe(13_000n);
  });
});
