import { beforeEach, describe, expect, it } from "vitest";
import { POST as completarPrecio } from "../src/pages/api/stock/precio.js";
import { crearAlmacenProductMarkups, crearAlmacenProductos, crearListaCostHistory, crearListaPricingAuditLog } from "../src/lib/repos/_almacen.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { control, resetStore } from "../src/lib/store.js";

function sesion(sub: string, tenantId: string): string {
  const ahora = new Date();
  const c = crearSesion({ googleSub: sub, tenantId, ahora });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
  });
  return c.idPlano;
}

function registrar(tenantId: string, sub: string, rol: "dueno" | "empleado") {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      slug: tenantId,
      nombreComercio: `Comercio ${tenantId}`,
      estado: "activo",
      plan: "base",
      moneda: "ARS",
      ownerGoogleSub: rol === "dueno" ? sub : "otro-dueno",
      esDemo: false,
    });
  }
  control.memberships.set(`${tenantId}:${sub}`, {
    id: `m-${tenantId}-${sub}`,
    tenantId,
    googleSub: sub,
    rol,
    permisos: [],
    estado: "activo",
  });
}

function ctx(url: string, body: unknown, sub: string, tenantId: string): any {
  const tok = sesion(sub, tenantId);
  return {
    request: new Request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `__Host-sesion=${tok}`,
      },
      body: JSON.stringify(body),
    }),
    url: new URL(url),
  };
}

describe("PRECIOS-01-T3 POST /api/stock/precio (Completá el precio)", () => {
  beforeEach(() => {
    resetStore();
    registrar("t-p8", "dueno-1", "dueno");
    registrar("t-p8", "emp-1", "empleado");
    crearAlmacenProductos().guardar("PEND-CON-COSTO", {
      sku: "PEND-CON-COSTO",
      nombre: "Producto Plantilla 1",
      precioCentavos: 0,
      sector: "general",
      archivado: false,
      codigo: null,
      locationId: null,
      minStock: null,
      reorderQty: null,
      porPeso: false,
      controlaVencimiento: false,
      origen: "plantilla_rubro",
    } as any);
    crearAlmacenProductos().guardar("PEND-SIN-COSTO", {
      sku: "PEND-SIN-COSTO",
      nombre: "Producto Plantilla 2",
      precioCentavos: 0,
      sector: "general",
      archivado: false,
      codigo: null,
      locationId: null,
      minStock: null,
      reorderQty: null,
      porPeso: false,
      controlaVencimiento: false,
      origen: "plantilla_rubro",
    } as any);
  });

  it("empleado recibe 403 en POST /api/stock/precio", async () => {
    const res = await completarPrecio(
      ctx(
        "http://localhost/api/stock/precio",
        { sku: "PEND-CON-COSTO", precio_centavos: 130_00 },
        "emp-1",
        "t-p8",
      ),
    );
    expect(res.status).toBe(403);
  });

  it("dueño con costo escribe cost_history, product_markups y pricing_audit_log", async () => {
    const res = await completarPrecio(
      ctx(
        "http://localhost/api/stock/precio",
        {
          sku: "PEND-CON-COSTO",
          precio_centavos: 130_00,
          costo_centavos: 100_00,
          modo_precio: "markup_fijo",
          markup_bp: 3000,
        },
        "dueno-1",
        "t-p8",
      ),
    );
    expect(res.status).toBe(200);

    const prod = crearAlmacenProductos().obtener("PEND-CON-COSTO");
    expect(prod?.precioCentavos).toBe(130_00);

    const costos = crearListaCostHistory().listar().filter((c) => c.sku === "PEND-CON-COSTO");
    expect(costos.length).toBe(1);
    expect(costos[0]!.costoCentavos).toBe(100_00n);

    const markup = crearAlmacenProductMarkups().obtener("PEND-CON-COSTO");
    expect(markup?.modo).toBe("markup_fijo");
    expect(markup?.markupBp).toBe(3000);

    const audits = crearListaPricingAuditLog().listar().filter((a) => a.sku === "PEND-CON-COSTO");
    expect(audits.length).toBe(1);
    expect(audits[0]!.despues.texto).toBe("13000");
  });

  it("dueño sin costo no escribe cost_history pero siempre deja pricing_audit_log", async () => {
    const res = await completarPrecio(
      ctx(
        "http://localhost/api/stock/precio",
        { sku: "PEND-SIN-COSTO", precio_centavos: 200_00 },
        "dueno-1",
        "t-p8",
      ),
    );
    expect(res.status).toBe(200);

    const costos = crearListaCostHistory().listar().filter((c) => c.sku === "PEND-SIN-COSTO");
    expect(costos.length).toBe(0);

    const audits = crearListaPricingAuditLog().listar().filter((a) => a.sku === "PEND-SIN-COSTO");
    expect(audits.length).toBe(1);
    expect(audits[0]!.despues.texto).toBe("20000");
  });
});
