import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { cashMovements, products, sales } from "../src/db/schema.js";
import { costHistory, priceSettings } from "../src/db/schema-precios.js";
import { saleReturns } from "../src/db/schema-tickets.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { getTenantDb } from "../src/lib/db.js";
import { altaProducto } from "../src/lib/repos/catalogo.js";
import { registrarEgresoRetiro } from "../src/lib/repos/caja.js";
import { guardarPriceSettings } from "../src/lib/repos/precios.js";
import { obtenerResumenVentana90d } from "../src/lib/repos/precios-recomendacion.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { agregarVentana90d } from "../src/modules/pricing/agregacion-90d.js";
import { recomendarPrecio } from "../src/modules/pricing/recomendacion.js";
import { GET } from "../src/pages/api/prices/recommendations.js";

const AHORA = new Date("2026-10-17T15:00:00.000Z");

function sesionPara(sub: string, tenantId: string, rol: "dueno" | "empleado"): string {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: `Comercio ${tenantId}`,
      slug: `slug-${tenantId}`,
      estado: "activo",
      plan: "base",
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

function activarFlag(tenantId: string, valor: boolean): void {
  adminStore.overrides.set(`${tenantId}:beta_ia_precios`, {
    tenantId,
    flag: "beta_ia_precios",
    valor,
    motivo: "test",
    expiraEn: null,
    creadoEn: AHORA.toISOString(),
  });
}

describe("ADR-0142 T11 (#691): agregación móvil 90d y endpoint GET /api/prices/recommendations", () => {
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
    resetAdmin();
  });

  afterEach(() => {
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
  });

  it("agrega gastos fijos y retiros en 90d, excluye mercadería/iibb/sin_grupo y degrada confianza con historia pre-despliegue", () => {
    const hace10d = new Date(AHORA.getTime() - 10 * 86_400_000);
    const hace100d = new Date(AHORA.getTime() - 100 * 86_400_000);

    const resumen = agregarVentana90d({
      ahora: AHORA,
      ventas: [
        { totalCentavos: 1_200_000n, ocurridoEn: hace10d },
        { totalCentavos: 500_000n, ocurridoEn: hace100d },
      ],
      devoluciones: [{ montoCentavos: 200_000n, ocurridoEn: hace10d }],
      movimientos: [
        { tipo: "egreso", categoriaId: "alquiler", montoCentavos: 100_000n, ocurridoEn: hace10d },
        { tipo: "egreso", categoriaId: "servicios", montoCentavos: 50_000n, ocurridoEn: hace10d },
        { tipo: "egreso", categoriaId: "retiro_dueno", montoCentavos: 80_000n, ocurridoEn: hace10d },
        { tipo: "egreso", categoriaId: "pago_proveedor", montoCentavos: 400_000n, ocurridoEn: hace10d },
        { tipo: "egreso", categoriaId: "sin_factura", montoCentavos: 90_000n, ocurridoEn: hace10d },
        { tipo: "egreso", categoriaId: "iibb", montoCentavos: 35_000n, ocurridoEn: hace10d },
        { tipo: "egreso", categoriaId: "desconocida", montoCentavos: 25_000n, ocurridoEn: hace10d },
        { tipo: "egreso", categoriaId: "alquiler", montoCentavos: 999_000n, ocurridoEn: hace100d },
        { tipo: "ingreso", categoriaId: "alquiler", montoCentavos: 50_000n, ocurridoEn: hace10d },
      ],
      fechaDespliegueEgresos: hace10d,
    });

    expect(resumen.ventasNetasCentavos).toBe(1_000_000n);
    expect(resumen.tickets).toBe(1);
    expect(resumen.gastosFijosCentavos).toBe(150_000n);
    expect(resumen.retiroDuenoCentavos).toBe(80_000n);
    expect(resumen.incluyePreDespliegue).toBe(true);
    expect(resumen.diasHistoriaLimpia).toBe(10);

    const rec = recomendarPrecio({
      costoCentavos: 10_000n,
      ventasNetasCentavos: resumen.ventasNetasCentavos,
      gastosFijosCentavos: resumen.gastosFijosCentavos,
      retiroDuenoCentavos: resumen.retiroDuenoCentavos,
      incluirRetiro: false,
      margenNetoObjetivoBp: 2_000,
      diasHistoriaLimpia: resumen.diasHistoriaLimpia,
      incluyePreDespliegue: resumen.incluyePreDespliegue,
    });
    expect(rec.estado).toBe("ok");
    expect(rec.confianza).toBe("baja");
    expect(rec.advertencias.some((a) => a.includes("previos"))).toBe(true);
  });

  it("endpoint exige Dueño y flag beta_ia_precios activo; devuelve variantes sin_retiro y con_retiro", async () => {
    const tId = "tenant-rec-1";
    const duenoTok = sesionPara("g-dueno", tId, "dueno");
    const empTok = sesionPara("g-emp", tId, "empleado");

    const sinFlag = await GET(
      ctx("http://x/api/prices/recommendations", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${duenoTok}` },
      }),
    );
    expect(sinFlag.status).toBe(403);

    activarFlag(tId, true);

    const empleadoRes = await GET(
      ctx("http://x/api/prices/recommendations", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${empTok}` },
      }),
    );
    expect(empleadoRes.status).toBe(403);

    await conTenant(tId, async () => {
      await altaProducto({
        sku: "YERBA-1",
        nombre: "Yerba 1kg",
        precioCentavos: 20_000,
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
        id: "m-venta-1",
        tipo: "egreso",
        metodo: "Efectivo",
        monto_centavos: "1000000",
        origen: "venta",
        categoria_id: "venta",
        sale_id: "s-1",
        idempotency_key: "k-venta-1",
        ocurrido_en: new Date().toISOString(),
      });
      await registrarEgresoRetiro({
        key: "eg-alq-1",
        montoCentavos: 100_000n,
        metodo: "Efectivo",
        categoriaId: "alquiler",
      });
      await registrarEgresoRetiro({
        key: "eg-ret-1",
        montoCentavos: 100_000n,
        metodo: "Efectivo",
        categoriaId: "retiro_dueno",
      });
      await registrarEgresoRetiro({
        key: "eg-prov-1",
        montoCentavos: 500_000n,
        metodo: "Transferencia",
        categoriaId: "pago_proveedor",
      });
    });

    const invalido = await GET(
      ctx("http://x/api/prices/recommendations?margen_neto_objetivo_bp=9000", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${duenoTok}` },
      }),
    );
    expect(invalido.status).toBe(422);

    const okRes = await GET(
      ctx("http://x/api/prices/recommendations?sku=YERBA-1&margen_neto_objetivo_bp=1500", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${duenoTok}` },
      }),
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      ventana: { gastos_fijos_centavos: number; retiro_dueno_centavos: number; ventas_netas_centavos: number };
      productos: Array<{
        sku: string;
        sin_retiro: { estado: string; precio_sugerido_centavos: number; carga_fija_bp: number; con_retiro: boolean };
        con_retiro: { estado: string; precio_sugerido_centavos: number; carga_fija_bp: number; con_retiro: boolean };
      }>;
    };
    expect(body.ventana.gastos_fijos_centavos).toBe(100_000);
    expect(body.ventana.retiro_dueno_centavos).toBe(100_000);
    expect(body.ventana.ventas_netas_centavos).toBe(1_000_000);
    expect(body.productos).toHaveLength(1);
    const p = body.productos[0]!;
    expect(p.sku).toBe("YERBA-1");
    expect(p.sin_retiro.estado).toBe("ok");
    expect(p.sin_retiro.con_retiro).toBe(false);
    expect(p.sin_retiro.carga_fija_bp).toBe(1_000);
    expect(p.con_retiro.estado).toBe("ok");
    expect(p.con_retiro.con_retiro).toBe(true);
    expect(p.con_retiro.carga_fija_bp).toBe(2_000);
    expect(p.con_retiro.precio_sugerido_centavos).toBeGreaterThan(p.sin_retiro.precio_sugerido_centavos);
  });
});

const PG_URL = process.env.PG_TEST_URL ?? process.env.PG_TEST_URL_A ?? "";
const hayPG = Boolean(PG_URL);

describe.skipIf(!hayPG)("ADR-0142 T11 (#691) PostgreSQL real: agregación 90d, exclusiones y aislamiento multi-tenant", () => {
  const tidA = randomUUID();
  const tidB = randomUUID();
  const prevMode = process.env.TENANT_MODE;
  const prevUrl = process.env.TENANT_DATABASE_URL;

  beforeEach(() => {
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = PG_URL;
    resetAdmin();
  });

  afterEach(async () => {
    for (const tid of [tidA, tidB]) {
      const db = getTenantDb(tid);
      await db.delete(saleReturns).where(eq(saleReturns.tenantId, tid));
      await db.delete(sales).where(eq(sales.tenantId, tid));
      await db.delete(cashMovements).where(eq(cashMovements.tenantId, tid));
      await db.delete(costHistory).where(eq(costHistory.tenantId, tid));
      await db.delete(priceSettings).where(eq(priceSettings.tenantId, tid));
      await db.delete(products).where(eq(products.tenantId, tid));
    }
    if (prevMode === undefined) delete process.env.TENANT_MODE;
    else process.env.TENANT_MODE = prevMode;
    if (prevUrl === undefined) delete process.env.TENANT_DATABASE_URL;
    else process.env.TENANT_DATABASE_URL = prevUrl;
  });

  it("agrega en Postgres por tenant, excluye mercadería/iibb y aisla entre tenant A y B", async () => {
    const ahora = new Date();
    const saleA = randomUUID();
    const saleB = randomUUID();

    const dbA = getTenantDb(tidA);
    await dbA.insert(sales).values({
      tenantId: tidA,
      id: saleA,
      idempotencyKey: `s-${saleA}`,
      medio: "Efectivo",
      totalCentavos: 1_000_000n,
      clientOccurredAt: ahora,
    });
    await dbA.insert(cashMovements).values([
      {
        tenantId: tidA,
        idempotencyKey: `m-alq-${tidA}`,
        tipo: "egreso",
        metodo: "Efectivo",
        categoriaId: "alquiler",
        origen: "gasto",
        montoCentavos: 120_000n,
        createdAt: ahora,
      },
      {
        tenantId: tidA,
        idempotencyKey: `m-ret-${tidA}`,
        tipo: "egreso",
        metodo: "Efectivo",
        categoriaId: "retiro_dueno",
        origen: "retiro",
        montoCentavos: 80_000n,
        createdAt: ahora,
      },
      {
        tenantId: tidA,
        idempotencyKey: `m-prov-${tidA}`,
        tipo: "egreso",
        metodo: "Transferencia",
        categoriaId: "pago_proveedor",
        origen: "gasto",
        montoCentavos: 600_000n,
        createdAt: ahora,
      },
      {
        tenantId: tidA,
        idempotencyKey: `m-iibb-${tidA}`,
        tipo: "egreso",
        metodo: "Transferencia",
        categoriaId: "iibb",
        origen: "gasto",
        montoCentavos: 40_000n,
        createdAt: ahora,
      },
    ]);

    const dbB = getTenantDb(tidB);
    await dbB.insert(sales).values({
      tenantId: tidB,
      id: saleB,
      idempotencyKey: `s-${saleB}`,
      medio: "Efectivo",
      totalCentavos: 5_000_000n,
      clientOccurredAt: ahora,
    });
    await dbB.insert(cashMovements).values({
      tenantId: tidB,
      idempotencyKey: `m-alq-${tidB}`,
      tipo: "egreso",
      metodo: "Efectivo",
      categoriaId: "alquiler",
      origen: "gasto",
      montoCentavos: 900_000n,
      createdAt: ahora,
    });

    const resA = await conTenant(tidA, () => obtenerResumenVentana90d({ ahora }));
    const resB = await conTenant(tidB, () => obtenerResumenVentana90d({ ahora }));

    expect(resA.fuente).toBe("db");
    expect(resA.resumen.ventasNetasCentavos).toBe(1_000_000n);
    expect(resA.resumen.gastosFijosCentavos).toBe(120_000n);
    expect(resA.resumen.retiroDuenoCentavos).toBe(80_000n);

    expect(resB.fuente).toBe("db");
    expect(resB.resumen.ventasNetasCentavos).toBe(5_000_000n);
    expect(resB.resumen.gastosFijosCentavos).toBe(900_000n);
    expect(resB.resumen.retiroDuenoCentavos).toBe(0n);
  });
});
