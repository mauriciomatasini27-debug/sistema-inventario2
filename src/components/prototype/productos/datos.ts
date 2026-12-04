// PROTOTIPO (desechable) — datos realistas en memoria para /panel/productos (#577).
// Sin persistencia: cualquier alta, ingreso, conteo, edición de código o ajuste de precio
// muta solo el estado local del navegador para poder probar la interacción real.

export type CategoriaProducto = "Bebidas" | "Lácteos" | "Almacén" | "Limpieza" | "Snacks";

export interface LoteFefoProto {
  id: string;
  codigoLote: string;
  vence: string;
  venceEnDias: number;
  cantidad: number;
}

export interface ProductoProto {
  sku: string;
  codigo: string | null;
  nombre: string;
  categoria: CategoriaProducto;
  stock: number;
  minStock: number | null;
  reorderQty: number | null;
  precioVenta: number | null; // pesos
  costo: number | null; // pesos (solo Dueño)
  recargoPct: number | null; // % (solo Dueño)
  lotes: LoteFefoProto[];
}

export interface DestinatarioAlertaProto {
  id: string;
  nombre: string;
  rol: "Dueño" | "Encargado";
  canal: "WhatsApp" | "Email";
  hora: string;
  pausado: boolean;
}

export interface AlertaHistorialProto {
  id: string;
  fecha: string;
  sku: string;
  producto: string;
  stock: number;
  minimo: number;
  urgente: boolean;
  canal: "WhatsApp" | "Email";
  estado: "Enviado" | "Leído";
}

export interface ReglasPrecioProto {
  recargoDefectoPct: number;
  pasoRedondeo: 1 | 10 | 50 | 100;
  topeSubaPct: number;
  topeBajaPct: number;
}

export type EstadoStockProto = "ok" | "bajo" | "sin_stock" | "sin_precio";

export function estadoProducto(p: ProductoProto): EstadoStockProto {
  if (p.precioVenta === null) return "sin_precio";
  if (p.stock <= 0) return "sin_stock";
  if (p.minStock !== null && p.stock <= p.minStock) return "bajo";
  return "ok";
}

export function esStockBajo(p: ProductoProto): boolean {
  return p.stock > 0 && p.minStock !== null && p.stock <= p.minStock;
}

export function proximoVencimiento(p: ProductoProto): LoteFefoProto | null {
  if (p.lotes.length === 0) return null;
  return [...p.lotes].sort((a, b) => a.venceEnDias - b.venceEnDias)[0] ?? null;
}

export function formatearPesosProto(valor: number | null): string {
  if (valor === null) return "Sin precio";
  return `$ ${Math.round(valor).toLocaleString("es-AR")}`;
}

export function redondearConPaso(valor: number, paso: number): number {
  if (paso <= 1) return Math.round(valor);
  return Math.round(valor / paso) * paso;
}

export const CATEGORIAS_ORDEN: readonly CategoriaProducto[] = [
  "Bebidas",
  "Lácteos",
  "Almacén",
  "Snacks",
  "Limpieza",
];

export const PRODUCTOS_INICIALES: readonly ProductoProto[] = [
  {
    sku: "BEB-001",
    codigo: "7790895000430",
    nombre: "Coca-Cola Sabor Original 2,25 L",
    categoria: "Bebidas",
    stock: 4,
    minStock: 12,
    reorderQty: 24,
    precioVenta: 3450,
    costo: 2550,
    recargoPct: 35,
    lotes: [{ id: "L-101", codigoLote: "CC-2612", vence: "2027-02-18", venceEnDias: 76, cantidad: 4 }],
  },
  {
    sku: "BEB-002",
    codigo: "7790895001123",
    nombre: "Sprite Lima Limón 1,5 L",
    categoria: "Bebidas",
    stock: 18,
    minStock: 8,
    reorderQty: 12,
    precioVenta: 2600,
    costo: 1920,
    recargoPct: 35,
    lotes: [],
  },
  {
    sku: "BEB-003",
    codigo: "7791813420194",
    nombre: "Agua Mineral Villavicencio sin gas 2 L",
    categoria: "Bebidas",
    stock: 0,
    minStock: 10,
    reorderQty: 18,
    precioVenta: 1450,
    costo: 1050,
    recargoPct: 38,
    lotes: [],
  },
  {
    sku: "BEB-004",
    codigo: "7792798007124",
    nombre: "Cerveza Quilmes Clásica Lata 473 ml",
    categoria: "Bebidas",
    stock: 32,
    minStock: 12,
    reorderQty: 24,
    precioVenta: 1850,
    costo: 1380,
    recargoPct: 34,
    lotes: [{ id: "L-104", codigoLote: "QM-884", vence: "2027-04-10", venceEnDias: 127, cantidad: 32 }],
  },
  {
    sku: "BEB-005",
    codigo: null,
    nombre: "Soda en Sifón Retornable 1,5 L",
    categoria: "Bebidas",
    stock: 9,
    minStock: 6,
    reorderQty: 12,
    precioVenta: 1100,
    costo: 780,
    recargoPct: 41,
    lotes: [],
  },
  {
    sku: "LAC-001",
    codigo: "7790742000125",
    nombre: "Leche Entera La Serenísima Sachet 1 L",
    categoria: "Lácteos",
    stock: 3,
    minStock: 10,
    reorderQty: 16,
    precioVenta: 1680,
    costo: 1290,
    recargoPct: 30,
    lotes: [
      { id: "L-201", codigoLote: "LS-0412", vence: "2026-12-08", venceEnDias: 4, cantidad: 2 },
      { id: "L-202", codigoLote: "LS-1212", vence: "2026-12-14", venceEnDias: 10, cantidad: 1 },
    ],
  },
  {
    sku: "LAC-002",
    codigo: "7790742011220",
    nombre: "Yogur Bebible Frutilla 900 g",
    categoria: "Lácteos",
    stock: 5,
    minStock: 6,
    reorderQty: 10,
    precioVenta: 2150,
    costo: 1650,
    recargoPct: 30,
    lotes: [{ id: "L-203", codigoLote: "YG-19A", vence: "2026-12-10", venceEnDias: 6, cantidad: 5 }],
  },
  {
    sku: "LAC-003",
    codigo: "7790742004505",
    nombre: "Manteca Primer Premio 200 g",
    categoria: "Lácteos",
    stock: 11,
    minStock: 4,
    reorderQty: 8,
    precioVenta: 2900,
    costo: 2230,
    recargoPct: 30,
    lotes: [{ id: "L-204", codigoLote: "MT-09B", vence: "2027-01-19", venceEnDias: 46, cantidad: 11 }],
  },
  {
    sku: "LAC-004",
    codigo: null,
    nombre: "Queso Cremoso Fraccionado por 300 g (horma)",
    categoria: "Lácteos",
    stock: 2,
    minStock: 5,
    reorderQty: 8,
    precioVenta: null,
    costo: 2600,
    recargoPct: 35,
    lotes: [{ id: "L-205", codigoLote: "QC-0312", vence: "2026-12-11", venceEnDias: 7, cantidad: 2 }],
  },
  {
    sku: "ALM-001",
    codigo: "7790070411819",
    nombre: "Yerba Mate Taragüi Con Palo 1 kg",
    categoria: "Almacén",
    stock: 14,
    minStock: 6,
    reorderQty: 10,
    precioVenta: 4250,
    costo: 3270,
    recargoPct: 30,
    lotes: [],
  },
  {
    sku: "ALM-002",
    codigo: "7790272001008",
    nombre: "Aceite de Girasol Natura Alto Oleico 1,5 L Botella PET",
    categoria: "Almacén",
    stock: 3,
    minStock: 6,
    reorderQty: 12,
    precioVenta: 3980,
    costo: 3060,
    recargoPct: 30,
    lotes: [],
  },
  {
    sku: "ALM-003",
    codigo: "7790070507123",
    nombre: "Fideos Matarazzo Tallarín 500 g",
    categoria: "Almacén",
    stock: 26,
    minStock: 10,
    reorderQty: 20,
    precioVenta: 1320,
    costo: 1015,
    recargoPct: 30,
    lotes: [],
  },
  {
    sku: "ALM-004",
    codigo: "7790150470118",
    nombre: "Azúcar Común Tipo A Ledesma 1 kg",
    categoria: "Almacén",
    stock: 0,
    minStock: 8,
    reorderQty: 15,
    precioVenta: 1490,
    costo: 1140,
    recargoPct: 31,
    lotes: [],
  },
  {
    sku: "ALM-005",
    codigo: "7790580123451",
    nombre: "Puré de Tomate Arcor Tetra 520 g",
    categoria: "Almacén",
    stock: 19,
    minStock: 8,
    reorderQty: 16,
    precioVenta: 1180,
    costo: 890,
    recargoPct: 33,
    lotes: [],
  },
  {
    sku: "ALM-006",
    codigo: null,
    nombre: "Pan Lactal Artesanal de Molde Grande 600 g",
    categoria: "Almacén",
    stock: 6,
    minStock: 4,
    reorderQty: 8,
    precioVenta: null,
    costo: 2100,
    recargoPct: 30,
    lotes: [{ id: "L-306", codigoLote: "PL-0412", vence: "2026-12-09", venceEnDias: 5, cantidad: 6 }],
  },
  {
    sku: "SNK-001",
    codigo: "7622210617224",
    nombre: "Galletitas Oreo Original 118 g",
    categoria: "Snacks",
    stock: 22,
    minStock: 10,
    reorderQty: 20,
    precioVenta: 1550,
    costo: 1150,
    recargoPct: 35,
    lotes: [],
  },
  {
    sku: "SNK-002",
    codigo: "7790580345617",
    nombre: "Alfajor Bon o Bon Triple Negro 60 g",
    categoria: "Snacks",
    stock: 4,
    minStock: 12,
    reorderQty: 24,
    precioVenta: 1250,
    costo: 910,
    recargoPct: 37,
    lotes: [],
  },
  {
    sku: "SNK-003",
    codigo: "7790310984123",
    nombre: "Papas Fritas Lay's Clásicas 134 g",
    categoria: "Snacks",
    stock: 15,
    minStock: 6,
    reorderQty: 12,
    precioVenta: 2850,
    costo: 2100,
    recargoPct: 36,
    lotes: [],
  },
  {
    sku: "SNK-004",
    codigo: "7790040128907",
    nombre: "Galletitas Don Satur Grasa 200 g",
    categoria: "Snacks",
    stock: 28,
    minStock: 12,
    reorderQty: 24,
    precioVenta: 1150,
    costo: 860,
    recargoPct: 34,
    lotes: [],
  },
  {
    sku: "LIM-001",
    codigo: "7791290780118",
    nombre: "Detergente Magistral Limón 500 ml",
    categoria: "Limpieza",
    stock: 13,
    minStock: 5,
    reorderQty: 10,
    precioVenta: 2780,
    costo: 2140,
    recargoPct: 30,
    lotes: [],
  },
  {
    sku: "LIM-002",
    codigo: "7793253001029",
    nombre: "Lavandina Ayudín Clásica 2 L",
    categoria: "Limpieza",
    stock: 10,
    minStock: 6,
    reorderQty: 12,
    precioVenta: 1950,
    costo: 1500,
    recargoPct: 30,
    lotes: [],
  },
  {
    sku: "LIM-003",
    codigo: "7790250004410",
    nombre: "Papel Higiénico Higienol Doble Hoja × 4",
    categoria: "Limpieza",
    stock: 17,
    minStock: 8,
    reorderQty: 16,
    precioVenta: 3100,
    costo: 2380,
    recargoPct: 30,
    lotes: [],
  },
  {
    sku: "LIM-004",
    codigo: "7791290005112",
    nombre: "Jabón Líquido Skip Baja Espuma 800 ml",
    categoria: "Limpieza",
    stock: 7,
    minStock: 4,
    reorderQty: 8,
    precioVenta: 4400,
    costo: 3380,
    recargoPct: 30,
    lotes: [],
  },
  {
    sku: "ALM-007",
    codigo: "7790070112204",
    nombre: "Arroz Largo Fino Gallo Oro 1 kg",
    categoria: "Almacén",
    stock: 16,
    minStock: 6,
    reorderQty: 12,
    precioVenta: 2450,
    costo: 1880,
    recargoPct: 30,
    lotes: [],
  },
];

export const DESTINATARIOS_INICIALES: readonly DestinatarioAlertaProto[] = [
  {
    id: "dest-1",
    nombre: "Mauri",
    rol: "Dueño",
    canal: "WhatsApp",
    hora: "08:00",
    pausado: false,
  },
  {
    id: "dest-2",
    nombre: "Lucía Gómez",
    rol: "Encargado",
    canal: "Email",
    hora: "08:30",
    pausado: false,
  },
];

export const HISTORIAL_ALERTAS_INICIAL: readonly AlertaHistorialProto[] = [
  {
    id: "alr-1",
    fecha: "Hoy · 08:02",
    sku: "BEB-003",
    producto: "Agua Mineral Villavicencio sin gas 2 L",
    stock: 0,
    minimo: 10,
    urgente: true,
    canal: "WhatsApp",
    estado: "Enviado",
  },
  {
    id: "alr-2",
    fecha: "Hoy · 08:02",
    sku: "LAC-001",
    producto: "Leche Entera La Serenísima Sachet 1 L",
    stock: 3,
    minimo: 10,
    urgente: true,
    canal: "WhatsApp",
    estado: "Enviado",
  },
  {
    id: "alr-3",
    fecha: "Ayer · 08:01",
    sku: "ALM-002",
    producto: "Aceite de Girasol Natura Alto Oleico 1,5 L",
    stock: 3,
    minimo: 6,
    urgente: false,
    canal: "Email",
    estado: "Leído",
  },
  {
    id: "alr-4",
    fecha: "02/12 · 08:00",
    sku: "SNK-002",
    producto: "Alfajor Bon o Bon Triple Negro 60 g",
    stock: 4,
    minimo: 12,
    urgente: false,
    canal: "WhatsApp",
    estado: "Leído",
  },
];

export const REGLAS_PRECIO_INICIALES: ReglasPrecioProto = {
  recargoDefectoPct: 30,
  pasoRedondeo: 10,
  topeSubaPct: 50,
  topeBajaPct: 30,
};
