import { createHash, randomUUID } from "node:crypto";
import type { APIRoute } from "astro";
import { z } from "zod";
import { BaseNoDisponible } from "../../lib/server-db.js";
import { resolverRolEfectivo, resolverSesion } from "../../lib/control.js";
import { actualizarTelemetriaRetencion } from "../../lib/admin-db.js";
import { tenantDeRequest } from "../../lib/tenant-context.js";
import { intentarExtenderTrialComercioSeguro } from "../../lib/trial-extension-comercio.js";
import { guardarProductMarkup, leerCostosReferenciaPorSkus, leerPriceSettings } from "../../lib/repos/precios.js";
import { fichaProducto, MARKUP_MAX_BP, MARKUP_MIN_BP } from "../../modules/pricing/precios.js";
import {
  actualizarProducto,
  altaProducto,
  buscarProductoPorCodigo,
  leerCodigosDetallePorSkus,
  leerStockActualPorSkus,
  listarProductos,
} from "../../lib/repos/catalogo.js";
import { buscarEnCatalogoMaestroPorCodigo } from "../../lib/repos/catalogo-maestro.js";
import { generarSkuInterno } from "../../modules/stock/alta-producto-panel.js";
import { validarCodigoProducto } from "../../lib/repos/codigo-producto.js";
import { sumarMovimientosPorSkus } from "../../lib/repos/stock.js";
import { sumarRestanteLotesPorSkus } from "../../lib/repos/lotes.js";
import { derivarStockCatalogoDesdeHistorial } from "../../modules/stock/stock-disponible.js";
import { puedeEditarUmbrales } from "../../modules/inventario/escaneo.js";
import {
  porPesoDesdeUnidadVenta,
  UNIDADES_VENTA,
  unidadVentaDesdePorPeso,
  type UnidadVenta,
} from "../../modules/sales/linea_peso.js";

export const prerender = false;

// P10-93 [tenant]: el HTTP expone snake_case (location_id de CAT-S5, min_stock,
// por_peso) porque el panel y el snapshot offline consumen ese contrato.
function conCamposHttp<
  T extends {
    locationId: string | null;
    minStock: number | null;
    reorderQty: number | null;
    porPeso?: boolean | undefined;
    unidadVenta?: UnidadVenta | undefined;
    controlaVencimiento?: boolean | undefined;
  },
>(ficha: T): T & {
  location_id: string | null;
  min_stock: number | null;
  reorder_qty: number | null;
  por_peso: boolean;
  unidad_venta: UnidadVenta;
  controla_vencimiento: boolean;
} {
  const unidad = ficha.unidadVenta ?? unidadVentaDesdePorPeso(ficha.porPeso);
  return {
    ...ficha,
    location_id: ficha.locationId,
    min_stock: ficha.minStock,
    reorder_qty: ficha.reorderQty,
    por_peso: porPesoDesdeUnidadVenta(unidad),
    unidad_venta: unidad,
    controla_vencimiento: ficha.controlaVencimiento ?? false,
  };
}

const MENSAJE_NOMBRE_REQUERIDO = "Too small: expected string to have >=1 characters";

function respuestaSiCodigoInvalido(codigo: string | undefined): Response | null {
  if (codigo === undefined) return null;
  const validacion = validarCodigoProducto(codigo);
  return validacion.ok ? null : Response.json({ error: validacion.error }, { status: 422 });
}

const crearSchema = z
  .object({
    sku: z.string().min(1).max(64).optional(),
    nombre: z.string().max(200).refine((n) => n.trim().length > 0, MENSAJE_NOMBRE_REQUERIDO),
    precio_centavos: z.number().int().min(0),
    por_peso: z.boolean().optional(),
    unidad_venta: z.enum(UNIDADES_VENTA).optional(),
    sector: z.string().max(64).default("general"),
    codigo: z.string().max(64).optional(),
    controla_vencimiento: z.boolean().default(false),
    location_id: z.string().uuid().optional(),
    min_stock: z.number().int().min(0).nullable().optional(),
    reorder_qty: z.number().int().min(1).nullable().optional(),
    costo_centavos: z.number().int().min(0).nullable().optional(),
    modo_precio: z.enum(["markup_fijo", "manual"]).optional(),
    markup_bp: z.number().int().min(MARKUP_MIN_BP).max(MARKUP_MAX_BP).optional(),
    foto: z.object({ url: z.string().url(), ancho: z.number().int().max(800).default(800), alto: z.number().int().max(800).default(800), bytes: z.number().int().max(200 * 1024).default(0) }).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.unidad_venta !== undefined && data.por_peso !== undefined) {
      if (porPesoDesdeUnidadVenta(data.unidad_venta) !== data.por_peso) {
        ctx.addIssue({
          code: "custom",
          path: ["unidad_venta"],
          message: "unidad_venta y por_peso son contradictorios.",
        });
      }
    }
  });

// GET /api/products?q=&codigo= — CAT-S1/S2 búsqueda difusa + código.
// PERS2-S23: lee por el repo de catálogo (DB primero, memoria solo en single
// sin base). En multi sin base el repo propaga BaseNoDisponible (503).
export const GET: APIRoute = async ({ request, url }) => {
  const q = (url.searchParams.get("q") ?? "").trim().toUpperCase();
  const codigo = (url.searchParams.get("codigo") ?? "").trim().toUpperCase();
  try {
    if (codigo) {
      const r = await buscarProductoPorCodigo(codigo);
      if (r) return Response.json({ productos: [conCamposHttp(r.ficha)], codigo_match: r.codigoMatch, fuente: r.fuente });
      const sug = await buscarEnCatalogoMaestroPorCodigo(codigo);
      if (sug) {
        return Response.json({
          productos: [],
          alta_corta: {
            codigo,
            sugerencia_maestro: {
              ean: sug.ean,
              nombre: sug.nombre,
              marca: sug.marca,
              descripcion_completa: sug.descripcionCompleta,
              sector: sug.sector,
              contenido_neto: sug.contenidoNeto,
              controla_vencimiento: sug.controlaVencimiento,
              por_peso: sug.porPeso,
              fuente: sug.fuente,
            },
          },
        });
      }
      return Response.json({ productos: [], alta_corta: { codigo } });
    }
    const { fichas, fuente } = await listarProductos(q);
    const productos = fichas.map(conCamposHttp);
    if (url.searchParams.get("panel") !== "1") return Response.json({ productos, fuente });

    const rolEfectivo = resolverRolEfectivo(request);
    const ocultaCosto =
      rolEfectivo.estado === "sin_permiso" ||
      (rolEfectivo.estado === "sesion" && rolEfectivo.rol === "empleado");
    const skus = fichas.map((f) => f.sku);
    const [stocks, historialPorSku, restantePorSku, costosRef, codigosDetallePorSku, settingsPrecios] = await Promise.all([
      leerStockActualPorSkus(skus),
      sumarMovimientosPorSkus(skus),
      sumarRestanteLotesPorSkus(skus),
      ocultaCosto ? Promise.resolve(new Map<string, bigint>()) : leerCostosReferenciaPorSkus(skus),
      leerCodigosDetallePorSkus(skus),
      ocultaCosto ? Promise.resolve(null) : leerPriceSettings(),
    ]);
    const derivado = derivarStockCatalogoDesdeHistorial(
      fichas.map((f) => {
        const stockActual = stocks.get(f.sku.toUpperCase()) ?? stocks.get(f.sku) ?? 0;
        const restanteLotes = restantePorSku.get(f.sku.toUpperCase());
        return {
          sku: f.sku,
          minStock: f.minStock,
          stockActual,
          ...(restanteLotes === undefined ? {} : { restanteLotes }),
        };
      }),
      historialPorSku,
    );
    return Response.json({
      // PRECIOS-01-T6 [rol]: el Empleado recibe Precio pero nunca Costo, Recargo ni Ganancia porque con dos de ellos reconstruiría el costo.
      productos: productos.map((p) => {
        const costo = BigInt(costosRef.get(p.sku.toUpperCase()) ?? 0n);
        const ficha = fichaProducto({
          costoCentavos: costo,
          precioCentavos: BigInt(p.precioCentavos),
          ...(settingsPrecios
            ? {
                impuestosBp: settingsPrecios.settings.impuestosBp,
                comisionesBp: settingsPrecios.settings.comisionesBp,
              }
            : {}),
        });
        return {
          ...p,
          codigo:
            codigosDetallePorSku.get(p.sku.toUpperCase())?.find((c) => c.tipo !== "caja")?.codigo ??
            codigosDetallePorSku.get(p.sku.toUpperCase())?.[0]?.codigo ??
            null,
          codigos: codigosDetallePorSku.get(p.sku.toUpperCase()) ?? [],
          stock_disponible: derivado.celdas.get(p.sku) ?? null,
          costo_referencia_centavos: ocultaCosto ? null : Number(costo),
          recargo_bp: ocultaCosto ? null : ficha.markupBp,
          ganancia_centavos: ocultaCosto ? null : Number(ficha.gananciaCentavos),
          margen_neto_bp: ocultaCosto ? null : ficha.margenNetoBp,
          ganancia_neta_centavos: ocultaCosto ? null : Number(ficha.gananciaNetaCentavos),
          alerta_margen_neto: ocultaCosto ? false : ficha.alertaMargenNeto,
        };
      }),
      kpis: {
        bajo_minimo: derivado.bajoMinimo,
        sin_verificar: derivado.sinVerificar,
        total: derivado.total,
        con_minimo: derivado.conMinimo,
      },
      fuente,
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};

// POST /api/products — CAT-S1 alta. 409 sku o código duplicado.
// P9-13 [rol]: la sesión + membership siguen delimitando el comercio (ADR-0066).
export const POST: APIRoute = async ({ request }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = crearSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  const b = parsed.data;
  const errorCodigo = respuestaSiCodigoInvalido(b.codigo);
  if (errorCodigo) return errorCodigo;
  const rolEfectivo = resolverRolEfectivo(request);
  if (rolEfectivo.estado === "sin_permiso") {
    return Response.json({ error: "No tenés permiso en este comercio." }, { status: 403 });
  }
  if (
    rolEfectivo.estado === "sesion" &&
    rolEfectivo.rol === "empleado" &&
    (b.costo_centavos !== undefined || b.markup_bp !== undefined || b.modo_precio !== undefined)
  ) {
    return Response.json({ error: "Solo el dueño puede cargar costo o recargo." }, { status: 403 });
  }
  const ses = resolverSesion(request);
  const idemKey = request.headers.get("Idempotency-Key")?.trim() || null;
  const skuDerivadoPorIdem = Boolean(!b.sku?.trim() && !b.codigo?.trim() && idemKey);
  let r: Awaited<ReturnType<typeof altaProducto>>;
  const skuEfectivo =
    b.sku?.trim() ||
    (b.codigo?.trim()
      ? b.codigo.trim().toUpperCase()
      : generarSkuInterno(
          idemKey ? createHash("sha256").update(`product-idem:${idemKey}`).digest("hex") : randomUUID(),
        ));
  try {
    const unidadVenta = b.unidad_venta ?? unidadVentaDesdePorPeso(b.por_peso);
    r = await altaProducto({
      sku: skuEfectivo,
      nombre: b.nombre,
      precioCentavos: b.precio_centavos,
      porPeso: porPesoDesdeUnidadVenta(unidadVenta),
      unidadVenta,
      sector: b.sector,
      ...(b.codigo !== undefined ? { codigo: b.codigo } : {}),
      controlaVencimiento: b.controla_vencimiento,
      ...(b.location_id !== undefined ? { locationId: b.location_id } : {}),
      ...(b.min_stock !== undefined ? { minStock: b.min_stock } : {}),
      ...(b.reorder_qty !== undefined ? { reorderQty: b.reorder_qty } : {}),
      ...(b.costo_centavos !== undefined ? { costoCentavos: b.costo_centavos } : {}),
      ...(b.modo_precio !== undefined ? { modoPrecio: b.modo_precio } : {}),
      ...(b.markup_bp !== undefined ? { markupBp: b.markup_bp } : {}),
      creadoPor: ses?.googleSub ?? "dueno",
      ...(b.foto !== undefined ? { foto: b.foto } : {}),
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  if (!r.ok) {
    if (r.codigo === "SKU_DUPLICADO" && skuDerivadoPorIdem) {
      const { fichas } = await listarProductos(skuEfectivo);
      const existente = fichas.find((f) => f.sku === skuEfectivo);
      if (existente) {
        const cods = await leerCodigosDetallePorSkus([skuEfectivo]);
        const codExistente = cods.get(skuEfectivo)?.[0]?.codigo ?? null;
        return Response.json({ ...conCamposHttp(existente), codigo: codExistente }, { status: 200 });
      }
    }
    if (r.codigo === "UBICACION_DESCONOCIDA") return Response.json({ error: "ubicacion desconocida" }, { status: 422 });
    if (r.codigo === "UMBRAL_INVALIDO") return Response.json({ error: r.error }, { status: 422 });
    return Response.json({ error: r.codigo === "SKU_DUPLICADO" ? "sku duplicado" : "codigo duplicado" }, { status: 409 });
  }
  const tenantRes = tenantDeRequest(request);
  const headerTenant = request.headers.get("X-Tenant-Id")?.trim() || null;
  const tenantId =
    headerTenant && tenantRes.ok
      ? tenantRes.tenantId
      : (ses?.tenantId ?? (tenantRes.ok ? tenantRes.tenantId : null));
  if (tenantId) {
    void actualizarTelemetriaRetencion(tenantId, {
      incrementarProductos: 1,
      ultimaActividadAt: new Date().toISOString(),
    });
    if (rolEfectivo.estado === "sesion" && rolEfectivo.rol === "dueno") {
      await intentarExtenderTrialComercioSeguro(tenantId);
    }
  }
  return Response.json({ ...conCamposHttp(r.ficha), codigo: r.codigo }, { status: 201 });
};

// PATCH /api/products?sku= — actualiza nombre/precio/sector/archivado.
// ALR-S1 suma min_stock (entero >= 0, null limpia) y reorder_qty (entero >
// 0, null limpia): solo Dueño y encargado (403 al empleado); el resto de
// los campos sigue sin exigir rol, como hasta ahora.
// P9-13: el rol sale de sesión + membership; el body `rol` se ignora.
export const PATCH: APIRoute = async ({ request, url }) => {
  const sku = (url.searchParams.get("sku") ?? "").trim().toUpperCase();
  if (!sku) return Response.json({ error: "falta sku" }, { status: 422 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = z
    .object({
      nombre: z.string().min(1).max(200).optional(),
      precio_centavos: z.number().int().min(0).optional(),
      por_peso: z.boolean().optional(),
      unidad_venta: z.enum(UNIDADES_VENTA).optional(),
      sector: z.string().max(64).optional(),
      location_id: z.string().uuid().nullable().optional(),
      archivado: z.boolean().optional(),
      min_stock: z.number().int().min(0).nullable().optional(),
      reorder_qty: z.number().int().min(1).nullable().optional(),
      codigo: z.string().max(64).optional(),
      modo_precio: z.enum(["markup_fijo", "manual"]).optional(),
      markup_bp: z.number().int().min(MARKUP_MIN_BP).max(MARKUP_MAX_BP).optional(),
    })
    .superRefine((data, ctx) => {
      if (data.unidad_venta !== undefined && data.por_peso !== undefined) {
        if (porPesoDesdeUnidadVenta(data.unidad_venta) !== data.por_peso) {
          ctx.addIssue({
            code: "custom",
            path: ["unidad_venta"],
            message: "unidad_venta y por_peso son contradictorios.",
          });
        }
      }
    })
    .safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  if (parsed.data.modo_precio === "markup_fijo" && parsed.data.markup_bp === undefined) {
    return Response.json({ error: "markup_fijo requiere markup_bp" }, { status: 422 });
  }
  const errorCodigo = respuestaSiCodigoInvalido(parsed.data.codigo);
  if (errorCodigo) return errorCodigo;
  const rolEfectivo = resolverRolEfectivo(request);
  if (rolEfectivo.estado === "sin_permiso") {
    return Response.json({ error: "No tenés permiso en este comercio." }, { status: 403 });
  }
  const rol = rolEfectivo.estado === "sesion" ? rolEfectivo.rol : "dueno";
  const tocaUmbrales = parsed.data.min_stock !== undefined || parsed.data.reorder_qty !== undefined;
  if (tocaUmbrales && !puedeEditarUmbrales(rol)) {
    return Response.json({ error: "solo dueno o encargado editan umbrales" }, { status: 403 });
  }
  const tocaPrecio = parsed.data.precio_centavos !== undefined || parsed.data.modo_precio !== undefined || parsed.data.markup_bp !== undefined;
  if (tocaPrecio && rol !== "dueno") {
    return Response.json({ error: "solo el dueño puede cambiar precios" }, { status: 403 });
  }
  const ses = resolverSesion(request);
  let r: Awaited<ReturnType<typeof actualizarProducto>>;
  try {
    const parche: Record<string, any> = {
      ...(parsed.data.nombre !== undefined ? { nombre: parsed.data.nombre } : {}),
      ...(parsed.data.precio_centavos !== undefined ? { precioCentavos: parsed.data.precio_centavos } : {}),
      ...(parsed.data.por_peso !== undefined ? { porPeso: parsed.data.por_peso } : {}),
      ...(parsed.data.unidad_venta !== undefined ? { unidadVenta: parsed.data.unidad_venta } : {}),
      ...(parsed.data.sector !== undefined ? { sector: parsed.data.sector } : {}),
      ...(parsed.data.location_id !== undefined ? { locationId: parsed.data.location_id } : {}),
      ...(parsed.data.archivado !== undefined ? { archivado: parsed.data.archivado } : {}),
      ...(parsed.data.min_stock !== undefined ? { minStock: parsed.data.min_stock } : {}),
      ...(parsed.data.reorder_qty !== undefined ? { reorderQty: parsed.data.reorder_qty } : {}),
      actor: ses?.googleSub ?? "dueno",
    };
    if (parsed.data.codigo !== undefined) parche.codigo = parsed.data.codigo;
    r = await actualizarProducto(sku, parche);
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  if (!r.ok) {
    if (r.codigo === "UBICACION_DESCONOCIDA") return Response.json({ error: "ubicacion desconocida" }, { status: 422 });
    if (r.codigo === "UMBRAL_INVALIDO") return Response.json({ error: r.error }, { status: 422 });
    if (r.codigo === "FLAG_IRREVERSIBLE") return Response.json({ error: r.error }, { status: 422 });
    if (r.codigo === "CODIGO_DUPLICADO") return Response.json({ error: "codigo duplicado" }, { status: 409 });
    return Response.json({ error: "desconocido" }, { status: 404 });
  }
  if (parsed.data.modo_precio !== undefined || parsed.data.markup_bp !== undefined) {
    const modo = parsed.data.modo_precio ?? "markup_fijo";
    try {
      await guardarProductMarkup({
        sku,
        modo,
        markupBp: modo === "markup_fijo" ? (parsed.data.markup_bp ?? null) : null,
        precioManualCentavos: modo === "manual" ? BigInt(r.ficha.precioCentavos) : null,
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
      throw e;
    }
    return Response.json({ ...conCamposHttp(r.ficha), modo_precio: modo });
  }
  return Response.json(conCamposHttp(r.ficha));
};
