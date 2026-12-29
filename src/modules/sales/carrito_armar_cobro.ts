// P1-56: el primer precio y el alta ya cargado no se pisan. Si el re-scan
// ganara, el lector cambiaría el precio que el cajero dejó en la fila.

import {
  descripcionLineaDocena,
  descripcionLineaPeso,
  esCantidadValidaParaUnidad,
  esUnidadVenta,
  porPesoDesdeUnidadVenta,
  subtotalPorUnidad,
  unidadVentaDesdePorPeso,
  type UnidadVenta,
} from "./linea_peso.js";
import { aplicar_descuentos, type DescuentoSpec, type DescuentoSpecPayload } from "./descuentos.js";

export type AltaLineaCarrito = {
  readonly nombre: string;
  readonly codigo?: string | undefined;
  readonly sector?: string | undefined;
  readonly controla_vencimiento?: boolean | undefined;
  readonly por_peso?: boolean | undefined;
  readonly unidad_venta?: UnidadVenta | undefined;
  readonly modo_precio?: "markup_fijo" | "manual" | undefined;
  readonly costo_centavos?: number | undefined;
  readonly markup_bp?: number | undefined;
};

export type LineaCarrito = {
  readonly product_id: string;
  readonly qty: number;
  readonly precio_centavos: number;
  readonly porPeso?: boolean | undefined;
  readonly unidadVenta?: UnidadVenta | undefined;
  readonly alta?: AltaLineaCarrito;
};

export type CodigoCarrito =
  | "sin_lineas"
  | "demasiadas_lineas"
  | "qty_invalida"
  | "precio_invalido"
  | "sku_invalido"
  | "nombre_invalido"
  | "descuento_invalido";

export type LineaPayloadVenta = {
  readonly product_id: string;
  readonly qty: number;
  readonly precio_centavos: number;
  readonly por_peso?: true | undefined;
  readonly unidad_venta?: UnidadVenta | undefined;
  readonly alta?: AltaLineaCarrito;
};

export type PayloadVentaMostrador = {
  readonly lineas: readonly LineaPayloadVenta[];
  readonly medio: string;
  readonly device_code: string;
  readonly seq_local: number;
  readonly client_occurred_at: string;
  readonly offline: boolean;
  readonly descuento_ticket?: DescuentoSpecPayload | undefined;
};

export type TicketBase = {
  readonly total: string;
  readonly medio: string;
  readonly lineas: readonly {
    readonly sku: string;
    readonly cantidad: number;
    readonly precio: string;
    readonly porPeso?: boolean | undefined;
    readonly unidadVenta?: UnidadVenta | undefined;
    readonly subtotal?: string | undefined;
    readonly descripcion?: string | undefined;
  }[];
  readonly provisorio: string;
};

export type ResultadoFusion =
  | { readonly ok: true; readonly carrito: readonly LineaCarrito[] }
  | { readonly ok: false; readonly codigo: CodigoCarrito };

export type ResultadoCobro =
  | { readonly ok: true; readonly payload: PayloadVentaMostrador; readonly ticketBase: TicketBase }
  | { readonly ok: false; readonly codigo: CodigoCarrito };

const MAX_LINEAS = 50;
const MAX_PRECIO = 999_999_999;
const MAX_SKU = 64;
const MAX_NOMBRE = 120;

function unidadDeLinea(linea: Pick<LineaCarrito, "porPeso" | "unidadVenta">): UnidadVenta {
  return linea.unidadVenta ?? unidadVentaDesdePorPeso(linea.porPeso);
}

function codigoLinea(linea: LineaCarrito): CodigoCarrito | null {
  if (typeof linea.product_id !== "string" || linea.product_id.length < 1 || linea.product_id.length > MAX_SKU) {
    return "sku_invalido";
  }
  if (linea.porPeso !== undefined && typeof linea.porPeso !== "boolean") return "qty_invalida";
  if (linea.unidadVenta !== undefined && !esUnidadVenta(linea.unidadVenta)) return "qty_invalida";
  if (linea.porPeso === true && linea.unidadVenta !== undefined && linea.unidadVenta !== "kg") return "qty_invalida";
  const unidad = unidadDeLinea(linea);
  if (!esCantidadValidaParaUnidad(linea.qty, unidad)) return "qty_invalida";
  if (!Number.isInteger(linea.precio_centavos) || linea.precio_centavos < 0 || linea.precio_centavos > MAX_PRECIO) {
    return "precio_invalido";
  }
  if (linea.alta !== undefined) {
    const nombre = linea.alta.nombre;
    if (typeof nombre !== "string" || nombre.trim().length < 1 || nombre.trim().length > MAX_NOMBRE) {
      return "nombre_invalido";
    }
    if (linea.alta.unidad_venta !== undefined && !esUnidadVenta(linea.alta.unidad_venta)) return "qty_invalida";
    if (linea.alta.por_peso === true && linea.alta.unidad_venta !== undefined && linea.alta.unidad_venta !== "kg") {
      return "qty_invalida";
    }
    if (linea.alta.por_peso === false && linea.alta.unidad_venta === "kg") return "qty_invalida";
  }
  return null;
}

function normalizar(linea: LineaCarrito): LineaCarrito {
  const unidad = unidadDeLinea(linea);
  const base = {
    product_id: linea.product_id,
    qty: linea.qty,
    precio_centavos: linea.precio_centavos,
    ...(unidad === "kg" ? { porPeso: true } : {}),
    ...(unidad !== "unidad" ? { unidadVenta: unidad } : {}),
  };
  if (!linea.alta) return base;
  return {
    ...base,
    alta: {
      nombre: linea.alta.nombre.trim(),
      ...(linea.alta.codigo !== undefined && linea.alta.codigo.trim() !== "" ? { codigo: linea.alta.codigo.trim() } : {}),
      ...(linea.alta.sector !== undefined && linea.alta.sector.trim() !== "" ? { sector: linea.alta.sector.trim() } : {}),
      ...(linea.alta.controla_vencimiento !== undefined ? { controla_vencimiento: linea.alta.controla_vencimiento } : {}),
      ...(linea.alta.por_peso !== undefined ? { por_peso: linea.alta.por_peso } : {}),
      ...(linea.alta.unidad_venta !== undefined ? { unidad_venta: linea.alta.unidad_venta } : {}),
      ...(linea.alta.modo_precio !== undefined ? { modo_precio: linea.alta.modo_precio } : {}),
      ...(linea.alta.costo_centavos !== undefined ? { costo_centavos: linea.alta.costo_centavos } : {}),
      ...(linea.alta.markup_bp !== undefined ? { markup_bp: linea.alta.markup_bp } : {}),
    },
  };
}

export function fusionarLinea(carrito: readonly LineaCarrito[], linea: LineaCarrito): ResultadoFusion {
  const codigo = codigoLinea(linea);
  if (codigo) return { ok: false, codigo };
  const entrada = normalizar(linea);
  const idx = carrito.findIndex((l) => l.product_id === entrada.product_id);
  if (idx === -1) {
    if (carrito.length >= MAX_LINEAS) return { ok: false, codigo: "demasiadas_lineas" };
    return { ok: true, carrito: [...carrito, entrada] };
  }
  const previa = carrito[idx];
  if (!previa) return { ok: false, codigo: "sku_invalido" };
  const unidadPrevia = unidadDeLinea(previa);
  const unidadEntrada = unidadDeLinea(entrada);
  if (unidadPrevia !== unidadEntrada) return { ok: false, codigo: "qty_invalida" };
  const qty = previa.qty + entrada.qty;
  if (!esCantidadValidaParaUnidad(qty, unidadPrevia)) return { ok: false, codigo: "qty_invalida" };
  const alta = previa.alta ?? entrada.alta;
  const porPeso = unidadPrevia === "kg" ? { porPeso: true } : {};
  const unidadProp = unidadPrevia !== "unidad" ? { unidadVenta: unidadPrevia } : {};
  const fusionada: LineaCarrito = alta
    ? { product_id: previa.product_id, qty, precio_centavos: previa.precio_centavos, ...porPeso, ...unidadProp, alta }
    : { product_id: previa.product_id, qty, precio_centavos: previa.precio_centavos, ...porPeso, ...unidadProp };
  return { ok: true, carrito: carrito.map((l, i) => (i === idx ? fusionada : l)) };
}

export function calcularDescuentoCarrito(
  carrito: readonly LineaCarrito[],
  descuentoTicket?: DescuentoSpec | null,
) {
  return aplicar_descuentos({
    lineas: carrito.map((l) => {
      const unidad = unidadDeLinea(l);
      return {
        sku: l.product_id,
        cantidad: l.qty,
        precioCentavos: BigInt(l.precio_centavos),
        porPeso: porPesoDesdeUnidadVenta(unidad),
        unidadVenta: unidad,
      };
    }),
    ...(descuentoTicket != null ? { descuentoTicket } : {}),
  });
}

export function armarCobroDesdeCarrito(input: {
  readonly carrito: readonly LineaCarrito[];
  readonly medio: string;
  readonly device_code: string;
  readonly seq_local: number;
  readonly offline: boolean;
  readonly occurredAtIso: string;
  readonly descuentoTicket?: DescuentoSpec | null | undefined;
}): ResultadoCobro {
  if (input.carrito.length < 1) return { ok: false, codigo: "sin_lineas" };
  if (input.carrito.length > MAX_LINEAS) return { ok: false, codigo: "demasiadas_lineas" };
  const lineas: LineaPayloadVenta[] = [];
  const vista: {
    sku: string;
    cantidad: number;
    precio: string;
    porPeso?: boolean | undefined;
    unidadVenta?: UnidadVenta | undefined;
    subtotal?: string | undefined;
    descripcion?: string | undefined;
  }[] = [];
  let total = 0;
  for (const cruda of input.carrito) {
    const codigo = codigoLinea(cruda);
    if (codigo) return { ok: false, codigo };
    const linea = normalizar(cruda);
    const unidad = unidadDeLinea(linea);
    const base = {
      product_id: linea.product_id,
      qty: linea.qty,
      precio_centavos: linea.precio_centavos,
      ...(unidad === "kg" ? { por_peso: true as const } : {}),
      ...(cruda.unidadVenta !== undefined && unidad !== "unidad" ? { unidad_venta: unidad } : {}),
    };
    lineas.push(linea.alta ? { ...base, alta: linea.alta } : base);
    const subtotal = subtotalPorUnidad(linea.qty, linea.precio_centavos, unidad);
    total += Number(subtotal);
    vista.push({
      sku: linea.product_id,
      cantidad: linea.qty,
      precio: String(linea.precio_centavos),
      ...(unidad === "kg"
        ? {
            porPeso: true,
            unidadVenta: "kg" as const,
            subtotal: subtotal.toString(),
            descripcion: descripcionLineaPeso(linea.qty, linea.precio_centavos),
          }
        : unidad === "docena"
          ? {
              unidadVenta: "docena" as const,
              subtotal: subtotal.toString(),
              descripcion: descripcionLineaDocena(linea.qty, linea.precio_centavos),
            }
          : {}),
    });
  }
  let descuentoPayload: DescuentoSpecPayload | undefined;
  if (input.descuentoTicket != null) {
    const calc = calcularDescuentoCarrito(input.carrito, input.descuentoTicket);
    if (!calc.ok || calc.calculo.totalNetoCentavos <= 0n) {
      return { ok: false, codigo: "descuento_invalido" };
    }
    total = Number(calc.calculo.totalNetoCentavos);
    descuentoPayload =
      input.descuentoTicket.tipo === "monto"
        ? { tipo: "monto", monto_centavos: Number(input.descuentoTicket.montoCentavos) }
        : { tipo: "porcentaje", porcentaje_bp: input.descuentoTicket.porcentajeBp };
  }
  return {
    ok: true,
    payload: {
      lineas,
      medio: input.medio,
      device_code: input.device_code,
      seq_local: input.seq_local,
      client_occurred_at: input.occurredAtIso,
      offline: input.offline,
      ...(descuentoPayload !== undefined ? { descuento_ticket: descuentoPayload } : {}),
    },
    ticketBase: {
      total: String(total),
      medio: input.medio,
      lineas: vista,
      provisorio: input.device_code + "-" + input.seq_local,
    },
  };
}
