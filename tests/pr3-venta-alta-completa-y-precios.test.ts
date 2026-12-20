import { beforeEach, describe, expect, it, vi } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { adminStore, resetAdmin } from "../src/lib/admin-store.js";
import { control, productMarkupsEnMemoria, resetStore, store } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { registrar_venta } from "../src/modules/sales/registro_venta.js";
import { resolverLectura } from "../src/modules/stock/escaner.js";
import { descargarCatalogo, leerCatalogoLocal, type StorageCatalogo } from "../src/offline/catalogo-local.js";
import { GET as getPull } from "../src/pages/api/sync/pull.js";
import { GET as getRec } from "../src/pages/api/prices/recommendations.js";

function crearStorageMemoria(): StorageCatalogo {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, v);
    },
    removeItem: (k) => {
      m.delete(k);
    },
    keys: () => [...m.keys()],
  };
}

function sesionPara(sub: string, tenantId: string, rol: "dueno" | "empleado"): string {
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco PR3",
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
  const ahora = new Date();
  const s = crearSesion({ googleSub: sub, tenantId, ahora });
  control.sessions.set(s.registro.idHash, {
    idHash: s.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: s.registro.expiraAt,
    expiraAbsoluta: s.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
  });
  return s.idPlano;
}

describe("PR 3: alta completa en /venta, sync recomendacion solo dueño, preview ?costo_centavos y escaner sin ?q=", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
    resetAdmin();
  });

  it("alta_al_vender guarda codigo, sector, controla_vencimiento y respeta modo_precio explicito", async () => {
    const r = await registrar_venta({
      key: "pr3-alta-1",
      lineas: [
        {
          product_id: "7790895000997",
          qty: 1,
          precio_centavos: 180_000,
          alta: {
            nombre: "Coca Cola 1.5L",
            codigo: "7790895000997",
            sector: "bebidas",
            controla_vencimiento: true,
            modo_precio: "manual",
          },
        },
      ],
      medio: "Efectivo",
      deviceCode: "CAJA-1",
      seqLocal: 1,
      offline: false,
      clientOccurredAt: "2026-10-15T12:00:00.000Z",
    });
    expect(r.ok).toBe(true);
    const prod = store.productos.get("7790895000997");
    expect(prod?.sector).toBe("bebidas");
    expect(prod?.controlaVencimiento).toBe(true);
    expect(store.codigos.get("7790895000997")).toBe("7790895000997");
    expect(productMarkupsEnMemoria().get("7790895000997")?.modo).toBe("manual");
    expect(productMarkupsEnMemoria().get("7790895000997")?.precioManualCentavos).toBe(180_000n);
  });

  it("GET /api/sync/pull expone catalogo.recomendacion al dueño y lo omite al empleado (PRECIOS-01-T6)", async () => {
    const tenantId = "tenant-pr3-sync";
    const tokDueno = sesionPara("sub-dueno", tenantId, "dueno");
    const tokEmp = sesionPara("sub-emp", tenantId, "empleado");

    const resDueno = (await getPull(
      ctx("http://x/api/sync/pull?cursor=0&limite=1", { headers: { cookie: `__Host-sesion=${tokDueno}` } }),
    )) as Response;
    expect(resDueno.status).toBe(200);
    const bodyDueno = (await resDueno.json()) as { catalogo: { recomendacion?: unknown; config?: unknown } };
    expect(bodyDueno.catalogo.recomendacion).toBeDefined();
    expect(bodyDueno.catalogo.config).toEqual({ markup_defecto_bp: 3000, paso_centavos: 1000, direccion: "arriba" });

    const storage = crearStorageMemoria();
    const desc = await descargarCatalogo({
      tenantId,
      storage,
      fetch: async () => ({ ok: true, status: 200, json: async () => bodyDueno }),
    });
    expect(desc.ok).toBe(true);
    expect(leerCatalogoLocal(storage, tenantId)?.recomendacion).toBeDefined();

    const resEmp = (await getPull(
      ctx("http://x/api/sync/pull?cursor=0&limite=1", { headers: { cookie: `__Host-sesion=${tokEmp}` } }),
    )) as Response;
    expect(resEmp.status).toBe(200);
    const bodyEmp = (await resEmp.json()) as { catalogo: { recomendacion?: unknown } };
    expect(bodyEmp.catalogo.recomendacion).toBeUndefined();
  });

  it("GET /api/prices/recommendations?costo_centavos= devuelve preview con fallback para producto nuevo", async () => {
    const tenantId = "tenant-pr3-rec";
    const tokDueno = sesionPara("sub-dueno-rec", tenantId, "dueno");
    adminStore.overrides.set(`${tenantId}:beta_ia_precios`, {
      tenantId,
      flag: "beta_ia_precios",
      valor: true,
      motivo: "test",
      expiraEn: null,
      creadoEn: new Date().toISOString(),
    });

    const res = (await getRec(
      ctx("http://x/api/prices/recommendations?costo_centavos=10000", {
        headers: { cookie: `__Host-sesion=${tokDueno}` },
      }),
    )) as Response;
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      preview: { costo_centavos: number; uso_fallback_markup: boolean; sin_retiro: { precio_sugerido_centavos: number } };
    };
    expect(body.preview.costo_centavos).toBe(10000);
    expect(body.preview.uso_fallback_markup).toBe(true);
    expect(body.preview.sin_retiro.precio_sugerido_centavos).toBe(13000);
  });

  it("resolverLectura evita el segundo fetch ?q= cuando ?codigo= ya trajo sugerenciaMaestro", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        productos: [],
        alta_corta: {
          sugerencia_maestro: { ean: "7790895000997", nombre: "Coca Cola 1.5L", marca: "Coca-Cola", sector: "bebidas", fuente: "maestro" },
        },
      }),
    }));
    const r = await resolverLectura({
      tenantId: "t1",
      raw: "7790895000997",
      skusLocales: [],
      fetch: fetchMock,
    });
    expect(r.estado).toBe("desconocido");
    if (r.estado === "desconocido") {
      expect(r.sugerenciaMaestro?.nombre).toBe("Coca Cola 1.5L");
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
