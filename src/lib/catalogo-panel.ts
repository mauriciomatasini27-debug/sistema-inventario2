import { formatearPesos } from "./pesos.js";
import { unidadVentaDesdePorPeso, type UnidadVenta } from "../modules/sales/linea_peso.js";

export interface ProductoCatalogo {
  sku: string;
  codigo?: string | null | undefined;
  nombre: string;
  precioCentavos: number | string;
  porPeso?: boolean | undefined;
  unidadVenta?: UnidadVenta | undefined;
  unidad_venta?: UnidadVenta | undefined;
  min_stock?: number | null;
  reorder_qty?: number | null;
  stock_disponible?: number | null;
  costo_referencia_centavos?: number | string | null;
  recargo_bp?: number | null;
  ganancia_centavos?: number | string | null;
  margen_neto_bp?: number | null;
  ganancia_neta_centavos?: number | string | null;
  alerta_margen_neto?: boolean;
}

export type RolCatalogo = "dueno" | "empleado";
export type ColumnaCatalogo =
  | "sku"
  | "nombre"
  | "costo"
  | "recargo"
  | "precio"
  | "ganancia"
  | "stock"
  | "minimo";

const ETIQUETA_COLUMNA: Record<ColumnaCatalogo, string> = {
  sku: "Código de producto",
  nombre: "Nombre",
  costo: "Costo",
  recargo: "Recargo (%)",
  precio: "Precio de venta",
  ganancia: "Ganancia ($)",
  stock: "Stock disponible",
  minimo: "Mínimo",
};

const COLUMNAS_EMPLEADO: ReadonlyArray<ColumnaCatalogo> = ["sku", "nombre", "precio"];
const COLUMNAS_PRECIOS_DUENO: ReadonlyArray<ColumnaCatalogo> = [
  "sku",
  "nombre",
  "costo",
  "recargo",
  "precio",
  "ganancia",
];
const COLUMNAS_STOCK_DUENO: ReadonlyArray<ColumnaCatalogo> = [
  ...COLUMNAS_PRECIOS_DUENO,
  "stock",
  "minimo",
];

// PRECIOS-01-T6 [rol]: el Empleado no recibe Costo, Recargo ni Ganancia porque con dos de ellos reconstruiría el costo.
export function columnasCatalogo(
  columnas: "precios" | "stock",
  rol: RolCatalogo,
): ReadonlyArray<ColumnaCatalogo> {
  if (rol === "empleado") return COLUMNAS_EMPLEADO;
  return columnas === "precios" ? COLUMNAS_PRECIOS_DUENO : COLUMNAS_STOCK_DUENO;
}

export function etiquetaColumna(columna: ColumnaCatalogo): string {
  return ETIQUETA_COLUMNA[columna];
}

export function recargoTexto(markupBp: number | null | undefined): string {
  if (markupBp === null || markupBp === undefined || !Number.isFinite(markupBp)) return "—";
  const porcentaje = markupBp / 100;
  const texto = Number.isInteger(porcentaje)
    ? String(porcentaje)
    : porcentaje.toFixed(2).replace(/0+$/, "").replace(/\.$/, "").replace(".", ",");
  return `${texto}%`;
}

export function etiquetaPrecioCatalogo(
  p: Pick<ProductoCatalogo, "precioCentavos" | "porPeso" | "unidadVenta" | "unidad_venta">,
): string {
  const precio = formatearPesos(p.precioCentavos);
  const unidad = p.unidadVenta ?? p.unidad_venta ?? unidadVentaDesdePorPeso(p.porPeso);
  if (unidad === "kg") return `${precio} / kg`;
  if (unidad === "docena") return `${precio} / doc`;
  return `${precio} / unidad`;
}

export const LOCALE_PRECIO = "es-AR";
export const FORMATO_PRECIO = {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
} as const;

export function pesosDesdeCentavos(centavos: number | string): number {
  const numero = Number(centavos);
  return Number.isFinite(numero) ? numero / 100 : 0;
}

const NOMBRE_LARGO_SIN_ESPACIOS = "Producto" + "X".repeat(80);

export function catalogoMil(n = 1000): ProductoCatalogo[] {
  return Array.from({ length: n }, (_, i) => {
    const numero = i + 1;
    const digitos = (i % 9) + 1;
    return {
      sku: `MIL-${String(numero).padStart(4, "0")}`,
      nombre: i % 7 === 0 ? `${NOMBRE_LARGO_SIN_ESPACIOS}-${numero}` : `Producto ${numero}`,
      precioCentavos: Number(String(digitos).repeat(digitos)),
      min_stock: i % 3 === 0 ? null : (i % 50) + 1,
      reorder_qty: i % 3 === 0 ? null : (i % 20) + 1,
    };
  });
}

export function modoHarnessCatalogo(url: URL, dev: boolean): "mil" | null {
  if (!dev) return null;
  return url.searchParams.get("data") === "mil" ? "mil" : null;
}

interface AlmacenCatalogo {
  items: ProductoCatalogo[];
  cargando: boolean;
  oyentes: Set<(items: ProductoCatalogo[]) => void>;
  oyentesCargando: Set<(cargando: boolean) => void>;
}

type GlobalConCatalogo = typeof globalThis & { __catalogoPanel?: AlmacenCatalogo };

function almacen(): AlmacenCatalogo {
  const g = globalThis as GlobalConCatalogo;
  if (!g.__catalogoPanel) g.__catalogoPanel = { items: [], cargando: true, oyentes: new Set(), oyentesCargando: new Set() };
  return g.__catalogoPanel;
}

function terminarCarga(): void {
  const s = almacen();
  if (!s.cargando) return;
  s.cargando = false;
  for (const oyente of [...s.oyentesCargando]) oyente(false);
}

export function publicarCatalogo(items: ProductoCatalogo[]): void {
  const s = almacen();
  s.items = items;
  for (const oyente of [...s.oyentes]) oyente(items);
  terminarCarga();
}

// NAV-S5 [plataforma]: al fallar la carga el catálogo queda vacío pero debe dejar de
// mostrarse el skeleton; `publicarCatalogo` solo cubre el camino de éxito.
export function publicarCatalogoError(): void {
  terminarCarga();
}

export function suscribirCatalogo(oyente: (items: ProductoCatalogo[]) => void): () => void {
  const s = almacen();
  s.oyentes.add(oyente);
  oyente(s.items);
  return () => {
    s.oyentes.delete(oyente);
  };
}

export function leerCatalogo(): ProductoCatalogo[] {
  return almacen().items;
}

export function suscribirCargandoCatalogo(oyente: (cargando: boolean) => void): () => void {
  const s = almacen();
  s.oyentesCargando.add(oyente);
  oyente(s.cargando);
  return () => {
    s.oyentesCargando.delete(oyente);
  };
}

export function leerCargandoCatalogo(): boolean {
  return almacen().cargando;
}

interface AlmacenSkuSeleccionado {
  sku: string | null;
  oyentes: Set<(sku: string | null) => void>;
}

type GlobalConSku = typeof globalThis & { __catalogoSkuSeleccionado?: AlmacenSkuSeleccionado };

function almacenSkuSeleccionado(): AlmacenSkuSeleccionado {
  const g = globalThis as GlobalConSku;
  if (!g.__catalogoSkuSeleccionado) g.__catalogoSkuSeleccionado = { sku: null, oyentes: new Set() };
  return g.__catalogoSkuSeleccionado;
}

// La fila seleccionada de TablaCatalogo es la del SKU elegido en el formulario
// de la página; se compara sin espacios ni mayúsculas porque el input es libre.
export function skuNormalizado(sku: string | null | undefined): string | null {
  const t = (sku ?? "").trim().toUpperCase();
  return t === "" ? null : t;
}

export function marcarSkuSeleccionado(sku: string | null): void {
  const s = almacenSkuSeleccionado();
  const n = skuNormalizado(sku);
  if (s.sku === n) return;
  s.sku = n;
  for (const oyente of [...s.oyentes]) oyente(n);
}

export function leerSkuSeleccionado(): string | null {
  return almacenSkuSeleccionado().sku;
}

export function suscribirSkuSeleccionado(oyente: (sku: string | null) => void): () => void {
  const s = almacenSkuSeleccionado();
  s.oyentes.add(oyente);
  oyente(s.sku);
  return () => {
    s.oyentes.delete(oyente);
  };
}

export type ResultadoEdicionCodigo =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

export type EditorCodigo = (sku: string, valor: string) => Promise<ResultadoEdicionCodigo>;

interface AlmacenEditorCodigo {
  editor: EditorCodigo | null;
  oyentes: Set<(editor: EditorCodigo | null) => void>;
}

type GlobalConEditorCodigo = typeof globalThis & { __catalogoEditorCodigo?: AlmacenEditorCodigo };

function almacenEditorCodigo(): AlmacenEditorCodigo {
  const g = globalThis as GlobalConEditorCodigo;
  if (!g.__catalogoEditorCodigo) g.__catalogoEditorCodigo = { editor: null, oyentes: new Set() };
  return g.__catalogoEditorCodigo;
}

export function registrarEditorCodigo(editor: EditorCodigo | null): void {
  const a = almacenEditorCodigo();
  a.editor = editor;
  for (const oyente of [...a.oyentes]) oyente(editor);
}

export function leerEditorCodigo(): EditorCodigo | null {
  return almacenEditorCodigo().editor;
}

export function suscribirEditorCodigo(oyente: (editor: EditorCodigo | null) => void): () => void {
  const a = almacenEditorCodigo();
  a.oyentes.add(oyente);
  oyente(a.editor);
  return () => {
    a.oyentes.delete(oyente);
  };
}

export function actualizarCodigoEnCatalogo(sku: string, codigo: string | null): void {
  const objetivo = skuNormalizado(sku);
  if (!objetivo) return;
  const s = almacen();
  s.items = s.items.map((item) => (skuNormalizado(item.sku) === objetivo ? { ...item, codigo } : item));
  for (const oyente of [...s.oyentes]) oyente(s.items);
}

export type AccionIngresoProducto = (producto: ProductoCatalogo) => void;

interface AlmacenAccionIngreso {
  accion: AccionIngresoProducto | null;
  oyentes: Set<(accion: AccionIngresoProducto | null) => void>;
}

type GlobalConAccionIngreso = typeof globalThis & { __catalogoAccionIngreso?: AlmacenAccionIngreso };

function almacenAccionIngreso(): AlmacenAccionIngreso {
  const g = globalThis as GlobalConAccionIngreso;
  if (!g.__catalogoAccionIngreso) g.__catalogoAccionIngreso = { accion: null, oyentes: new Set() };
  return g.__catalogoAccionIngreso;
}

export function registrarAccionIngreso(accion: AccionIngresoProducto | null): void {
  const a = almacenAccionIngreso();
  a.accion = accion;
  for (const oyente of [...a.oyentes]) oyente(accion);
}

export function leerAccionIngreso(): AccionIngresoProducto | null {
  return almacenAccionIngreso().accion;
}

export function suscribirAccionIngreso(oyente: (accion: AccionIngresoProducto | null) => void): () => void {
  const a = almacenAccionIngreso();
  a.oyentes.add(oyente);
  oyente(a.accion);
  return () => {
    a.oyentes.delete(oyente);
  };
}
