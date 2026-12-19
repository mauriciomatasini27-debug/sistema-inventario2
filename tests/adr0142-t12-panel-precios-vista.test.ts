import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { estaActivoBetaIaPrecios } from "../src/lib/flags-tenant.js";
import { altaProducto } from "../src/lib/repos/catalogo.js";
import { guardarPriceSettings } from "../src/lib/repos/precios.js";
import { control, resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { GET as getProducts } from "../src/pages/api/products.js";

const AHORA = new Date("2026-10-17T15:00:00.000Z");

function sesionPara(sub: string, tenantId: string, rol: "dueno" | "empleado"): string {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Panel",
      slug: "kiosco-panel",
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

describe("ADR-0142 T12 (#692): vista de precios recomendados y alertas de margen neto en /panel/precios", () => {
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

  it("GET /api/products?panel=1 expone margen_neto_bp, ganancia_neta_centavos y alerta_margen_neto solo al Dueño", async () => {
    const tId = "tenant-panel-1";
    const duenoTok = sesionPara("g-dueno", tId, "dueno");
    const empTok = sesionPara("g-emp", tId, "empleado");

    await conTenant(tId, async () => {
      await guardarPriceSettings({
        rol: "dueno",
        online: true,
        parche: { impuestosBp: 1_000, comisionesBp: 500 },
        quien: "g-dueno",
        ahoraIso: AHORA.toISOString(),
      });
      await altaProducto({
        sku: "NEG-1",
        nombre: "Producto a pérdida",
        precioCentavos: 10_000,
        costoCentavos: 9_000,
        sector: "almacen",
        controlaVencimiento: false,
      });
      await altaProducto({
        sku: "OK-1",
        nombre: "Producto sano",
        precioCentavos: 20_000,
        costoCentavos: 10_000,
        sector: "almacen",
        controlaVencimiento: false,
      });
    });

    const resDueno = await getProducts(
      ctx("http://x/api/products?panel=1", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${duenoTok}` },
      }),
    );
    expect(resDueno.status).toBe(200);
    const dataDueno = (await resDueno.json()) as {
      productos: Array<{
        sku: string;
        margen_neto_bp: number | null;
        ganancia_neta_centavos: number | null;
        alerta_margen_neto: boolean;
      }>;
    };
    const neg = dataDueno.productos.find((p) => p.sku === "NEG-1")!;
    const ok = dataDueno.productos.find((p) => p.sku === "OK-1")!;

    expect(neg.ganancia_neta_centavos).toBe(-500);
    expect(neg.margen_neto_bp).toBe(-500);
    expect(neg.alerta_margen_neto).toBe(true);

    expect(ok.ganancia_neta_centavos).toBe(7_000);
    expect(ok.margen_neto_bp).toBe(3_500);
    expect(ok.alerta_margen_neto).toBe(false);

    const resEmp = await getProducts(
      ctx("http://x/api/products?panel=1", {
        method: "GET",
        headers: { cookie: `__Host-sesion=${empTok}` },
      }),
    );
    expect(resEmp.status).toBe(200);
    const dataEmp = (await resEmp.json()) as {
      productos: Array<{
        margen_neto_bp: number | null;
        ganancia_neta_centavos: number | null;
        alerta_margen_neto: boolean;
      }>;
    };
    for (const p of dataEmp.productos) {
      expect(p.margen_neto_bp).toBeNull();
      expect(p.ganancia_neta_centavos).toBeNull();
      expect(p.alerta_margen_neto).toBe(false);
    }
  });

  it("ProductosPrecios.astro condiciona la vista dual al flag beta_ia_precios + Dueño, muestra alerta de margen neto y no aplica precios automáticamente", () => {
    const astro = readFileSync(resolve("src/pages/panel/_secciones/ProductosPrecios.astro"), "utf8");
    const tabla = readFileSync(resolve("src/components/panel/TablaCatalogo.tsx"), "utf8");

    expect(astro).toContain('const betaIaPrecios = nav.rol === "dueno" && (await estaActivoBetaIaPreciosAsync(tenantId));');
    expect(astro).toContain("{betaIaPrecios && (");
    expect(astro).toContain('id="precios-recomendados-beta"');
    expect(astro).toContain("Sugerido sin retiro");
    expect(astro).toContain("Sugerido con retiro");
    expect(astro).toContain("Carga sobre precio");
    expect(astro).toContain("Confianza");
    expect(astro).toContain('id="rec-advertencias"');
    expect(astro).toContain("sigue siendo manual y confirmado por el dueño");
    expect(astro).toContain('id="alerta-margen-neto"');

    expect(tabla).toContain("Margen neto:");
    expect(tabla).toContain("Margen neto ≤ 0");

    expect(estaActivoBetaIaPrecios("tenant-panel-1", AHORA)).toBe(false);
    adminStore.overrides.set("tenant-panel-1:beta_ia_precios", {
      tenantId: "tenant-panel-1",
      flag: "beta_ia_precios",
      valor: true,
      motivo: "piloto",
      expiraEn: null,
      creadoEn: AHORA.toISOString(),
    });
    expect(estaActivoBetaIaPrecios("tenant-panel-1", AHORA)).toBe(true);
  });
});
