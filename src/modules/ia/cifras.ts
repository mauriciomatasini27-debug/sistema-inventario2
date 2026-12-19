import { formatARS } from "../sales/ticket_render.js";
import type { NombreHerramienta } from "./asistente.js";

export interface Cifra {
  readonly etiqueta: string;
  readonly valor: string;
}

type Registro = Record<string, unknown>;

function esRegistro(valor: unknown): valor is Registro {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() !== "" ? valor : null;
}

function entero(valor: unknown): number | null {
  return typeof valor === "number" && Number.isSafeInteger(valor) ? valor : null;
}

function centavos(valor: unknown): bigint | null {
  if (typeof valor === "bigint") return valor;
  if (typeof valor === "number" && Number.isSafeInteger(valor)) return BigInt(valor);
  if (typeof valor === "string" && /^-?\d+$/.test(valor.trim())) {
    try {
      return BigInt(valor.trim());
    } catch (error) {
      console.warn("[ia/cifras] centavos inválidos", error);
      return null;
    }
  }
  return null;
}

function moneda(valor: unknown): string | null {
  const numero = centavos(valor);
  return numero === null ? null : formatARS(numero);
}

function agregar(lista: Cifra[], etiqueta: string, valor: string | null): void {
  if (valor !== null) lista.push({ etiqueta, valor });
}

function cifrasCaja(datos: Registro): Cifra[] {
  const cifras: Cifra[] = [];
  agregar(cifras, "Total en caja", moneda(datos["totalCentavos"]));
  const porMedio = datos["porMedio"];
  if (esRegistro(porMedio)) {
    for (const [medio, valor] of Object.entries(porMedio)) {
      agregar(cifras, medio, moneda(valor));
    }
  }
  return cifras;
}

function cifrasVentas(datos: Registro): Cifra[] {
  const cifras: Cifra[] = [];
  if (datos["ventasPeriodoCentavos"] !== undefined) {
    agregar(cifras, "Ventas del período", moneda(datos["ventasPeriodoCentavos"]));
    const ticketsPeriodo = entero(datos["ticketsPeriodo"]);
    agregar(cifras, "Tickets", ticketsPeriodo === null ? null : String(ticketsPeriodo));
    return cifras;
  }
  agregar(cifras, "Ventas del mes", moneda(datos["ventasMesCentavos"]));
  const tickets = entero(datos["ticketsHoy"]);
  agregar(cifras, "Tickets hoy", tickets === null ? null : String(tickets));
  return cifras;
}

function cifrasDeudores(datos: unknown): Cifra[] {
  if (!Array.isArray(datos)) return [];
  const cifras: Cifra[] = [];
  for (const item of datos) {
    if (!esRegistro(item)) continue;
    const nombre = texto(item["nombre"]);
    const saldo = moneda(item["saldoCentavos"]);
    if (nombre !== null && saldo !== null) cifras.push({ etiqueta: nombre, valor: saldo });
  }
  return cifras;
}

function cifrasStock(datos: unknown): Cifra[] {
  if (!Array.isArray(datos)) return [];
  const cifras: Cifra[] = [];
  for (const item of datos) {
    if (!esRegistro(item)) continue;
    const nombre = texto(item["nombre"]);
    const stock = entero(item["stock"]);
    if (nombre !== null && stock !== null) cifras.push({ etiqueta: nombre, valor: String(stock) });
  }
  return cifras;
}

function cifrasPorVencer(datos: unknown): Cifra[] {
  if (!Array.isArray(datos)) return [];
  const cifras: Cifra[] = [];
  for (const item of datos) {
    if (!esRegistro(item)) continue;
    const sku = texto(item["sku"]);
    const dias = entero(item["dias"]);
    if (sku !== null && dias !== null) cifras.push({ etiqueta: sku, valor: `${dias} días` });
  }
  return cifras;
}

function numeroFinito(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

function porcentaje(valor: unknown): string | null {
  const num = numeroFinito(valor);
  if (num === null) return null;
  return `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(num)}%`;
}

function textoMargen(item: Registro): string | null {
  const monto = moneda(item["margenCentavos"]);
  const pct = porcentaje(item["margenPorcentaje"]);
  if (monto !== null && pct !== null) return `${monto} (${pct})`;
  return monto ?? pct;
}

function cifrasDeListaProductos(
  datos: Registro,
  valorDe: (item: Registro) => string | null,
): Cifra[] {
  const productos = datos["productos"];
  if (!Array.isArray(productos)) return [];
  const cifras: Cifra[] = [];
  for (const item of productos) {
    if (!esRegistro(item)) continue;
    const etiqueta = texto(item["nombre"]) ?? texto(item["sku"]);
    if (etiqueta === null) continue;
    const valor = valorDe(item);
    if (valor !== null) cifras.push({ etiqueta, valor });
  }
  return cifras;
}

function porcentajeBp(valor: unknown): string | null {
  const num = numeroFinito(valor);
  if (num === null) return null;
  return `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(num / 100)}%`;
}

function cifrasRecomendarPrecio(datos: Registro): Cifra[] {
  const producto = datos["producto"];
  if (!esRegistro(producto)) return [];
  const cifras: Cifra[] = [];
  agregar(cifras, "Precio vigente", moneda(producto["precioVigenteCentavos"]));
  agregar(cifras, "Costo", moneda(producto["costoCentavos"]));
  const sinRetiro = producto["sinRetiro"];
  if (esRegistro(sinRetiro)) {
    agregar(cifras, "Sugerido (sin retiro)", moneda(sinRetiro["precioSugeridoCentavos"]));
    agregar(cifras, "Carga sobre precio (sin retiro)", porcentajeBp(sinRetiro["cargaTotalBp"]));
  }
  const conRetiro = producto["conRetiro"];
  if (esRegistro(conRetiro)) {
    agregar(cifras, "Sugerido (con retiro)", moneda(conRetiro["precioSugeridoCentavos"]));
    agregar(cifras, "Carga sobre precio (con retiro)", porcentajeBp(conRetiro["cargaTotalBp"]));
  }
  const confianza = texto(producto["confianza"]);
  if (confianza !== null) cifras.push({ etiqueta: "Confianza", valor: confianza });
  return cifras;
}

function cifrasMargen(datos: Registro): Cifra[] {
  const producto = datos["producto"];
  if (esRegistro(producto)) {
    const cifras: Cifra[] = [];
    agregar(cifras, "Precio", moneda(producto["precioCentavos"]));
    agregar(cifras, "Costo", moneda(producto["costoCentavos"]));
    agregar(cifras, "Margen", textoMargen(producto));
    return cifras;
  }
  return cifrasDeListaProductos(
    datos,
    (item) => textoMargen(item) ?? moneda(item["precioCentavos"]),
  );
}

function cifrasTopProductos(datos: Registro): Cifra[] {
  return cifrasDeListaProductos(datos, (item) => {
    const cantidad = entero(item["cantidad"]);
    const total = moneda(item["totalCentavos"]);
    const partes: string[] = [];
    if (cantidad !== null) partes.push(`${cantidad} u.`);
    if (total !== null) partes.push(total);
    return partes.length > 0 ? partes.join(" · ") : null;
  });
}

function cifrasRotacionLenta(datos: Registro): Cifra[] {
  return cifrasDeListaProductos(datos, (item) => {
    const stock = entero(item["stock"]);
    const vendidas = entero(item["unidadesVendidas"]);
    const partes: string[] = [];
    if (stock !== null) partes.push(`${stock} u. stock`);
    if (vendidas !== null) partes.push(`${vendidas} vend.`);
    return partes.length > 0 ? partes.join(" · ") : null;
  });
}

function monedaConSigno(valor: unknown): string | null {
  const numero = centavos(valor);
  if (numero === null) return null;
  const abs = numero < 0n ? -numero : numero;
  const prefijo = numero > 0n ? "+" : numero < 0n ? "-" : "";
  return `${prefijo}${formatARS(abs)}`;
}

function porcentajeConSigno(valor: unknown): string | null {
  const num = numeroFinito(valor);
  if (num === null) return null;
  const prefijo = num > 0 ? "+" : "";
  return `${prefijo}${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(num)}%`;
}

function cifrasCompararVentas(datos: Registro): Cifra[] {
  const cifras: Cifra[] = [];
  const periodoA = datos["periodoA"];
  const periodoB = datos["periodoB"];
  if (esRegistro(periodoA)) {
    agregar(
      cifras,
      texto(periodoA["etiqueta"]) ?? "Período actual",
      moneda(periodoA["totalCentavos"]),
    );
  }
  if (esRegistro(periodoB)) {
    agregar(
      cifras,
      texto(periodoB["etiqueta"]) ?? "Período anterior",
      moneda(periodoB["totalCentavos"]),
    );
  }
  agregar(cifras, "Diferencia", monedaConSigno(datos["diferenciaCentavos"]));
  const variacion = porcentajeConSigno(datos["variacionPorcentaje"]);
  if (variacion !== null) {
    cifras.push({ etiqueta: "Variación", valor: variacion });
  } else if (datos["variacionPorcentaje"] === null && cifras.length > 0) {
    cifras.push({ etiqueta: "Variación", valor: "Sin base" });
  }
  return cifras;
}

function cifrasComprasProveedores(datos: Registro): Cifra[] {
  const cifras: Cifra[] = [];
  agregar(cifras, "Total comprado", moneda(datos["totalCompradoCentavos"]));
  agregar(cifras, "Saldo pendiente", moneda(datos["saldoPendienteCentavos"]));
  const cantidad = entero(datos["cantidadFacturas"]);
  if (cantidad !== null) cifras.push({ etiqueta: "Facturas", valor: String(cantidad) });
  const proveedores = datos["porProveedor"];
  if (Array.isArray(proveedores)) {
    for (const item of proveedores) {
      if (!esRegistro(item)) continue;
      const nombre = texto(item["nombre"]) ?? texto(item["cuit"]);
      if (nombre === null) continue;
      const comprado = moneda(item["totalCompradoCentavos"]);
      const pendiente = moneda(item["saldoPendienteCentavos"]);
      if (comprado !== null && pendiente !== null) {
        cifras.push({ etiqueta: nombre, valor: `${comprado} (pend. ${pendiente})` });
      } else if (comprado !== null || pendiente !== null) {
        cifras.push({ etiqueta: nombre, valor: comprado ?? pendiente ?? "" });
      }
    }
  }
  return cifras;
}

function cifrasServiciosGastos(datos: Registro): Cifra[] {
  const cifras: Cifra[] = [];
  agregar(cifras, "Total del período", moneda(datos["totalPeriodoCentavos"]));
  agregar(cifras, "Pagado en período", moneda(datos["pagadoPeriodoCentavos"]));
  agregar(cifras, "Pendiente total", moneda(datos["pendienteTotalCentavos"]));
  const vencido = centavos(datos["vencidoTotalCentavos"]);
  if (vencido !== null && vencido > 0n) {
    agregar(cifras, "Vencido", formatARS(vencido));
  }
  const proximas = entero(datos["cantidadProximas"]);
  if (proximas !== null) cifras.push({ etiqueta: "Próximos vencimientos", valor: String(proximas) });
  const servicios = datos["porServicio"];
  if (Array.isArray(servicios)) {
    for (const item of servicios) {
      if (!esRegistro(item)) continue;
      const servicio = texto(item["servicio"]);
      const total = moneda(item["totalCentavos"]);
      if (servicio !== null && total !== null) {
        cifras.push({ etiqueta: servicio, valor: total });
      }
    }
  }
  return cifras;
}

export function cifrasDeHerramienta(
  herramienta: NombreHerramienta,
  datos: unknown,
): Cifra[] {
  switch (herramienta) {
    case "caja_dia":
      return esRegistro(datos) ? cifrasCaja(datos) : [];
    case "ventas_periodo":
      return esRegistro(datos) ? cifrasVentas(datos) : [];
    case "comparar_ventas":
      return esRegistro(datos) ? cifrasCompararVentas(datos) : [];
    case "compras_proveedores":
      return esRegistro(datos) ? cifrasComprasProveedores(datos) : [];
    case "servicios_gastos":
      return esRegistro(datos) ? cifrasServiciosGastos(datos) : [];
    case "deudores":
      return cifrasDeudores(datos);
    case "stock_bajo":
      return cifrasStock(datos);
    case "por_vencer":
      return cifrasPorVencer(datos);
    case "top_productos":
      return esRegistro(datos) ? cifrasTopProductos(datos) : [];
    case "margen_producto":
      return esRegistro(datos) ? cifrasMargen(datos) : [];
    case "recomendar_precio_producto":
      return esRegistro(datos) ? cifrasRecomendarPrecio(datos) : [];
    case "rotacion_lenta":
      return esRegistro(datos) ? cifrasRotacionLenta(datos) : [];
    default:
      return [];
  }
}
