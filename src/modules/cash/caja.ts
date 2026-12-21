import type { Medio } from "../../lib/validation.js";

export type TipoMov = "ingreso" | "egreso";
export type OrigenMov =
  | "venta"
  | "retiro"
  | "sueldo"
  | "devolucion"
  | "cobro_fiado";
export type Rol = "dueno" | "empleado";

export type TipoRetiro = "retiro_dueno" | "retiro_caja" | "gasto_operativo";

export type GrupoContable =
  | "mercaderia"
  | "gasto_fijo"
  | "variable_venta"
  | "retiro_dueno"
  | "sin_grupo";

export const GRUPOS_CONTABLES = Object.freeze({
  pago_proveedor: "mercaderia",
  sin_factura: "mercaderia",
  luz: "gasto_fijo",
  gas: "gasto_fijo",
  agua: "gasto_fijo",
  internet: "gasto_fijo",
  telefono: "gasto_fijo",
  alquiler: "gasto_fijo",
  tasas_municipales: "gasto_fijo",
  arca: "gasto_fijo",
  servicios: "gasto_fijo",
  sueldos: "gasto_fijo",
  gasto_operativo: "gasto_fijo",
  iibb: "variable_venta",
  retiro_dueno: "retiro_dueno",
} as const);

export const CATEGORIAS_OPERATIVAS_CAJA = Object.freeze([
  "venta",
  "venta_mostrador",
  "cobro_fiado",
  "devolucion_venta",
  "reversion",
  "vencimiento",
  "retiro_caja",
] as const);

export type CategoriaEgresoCaja = keyof typeof GRUPOS_CONTABLES;
export type CategoriaOperativaCaja = (typeof CATEGORIAS_OPERATIVAS_CAJA)[number];
export type CategoriaCaja = CategoriaEgresoCaja | CategoriaOperativaCaja;

export const CATALOGO_CATEGORIAS_CAJA: ReadonlySet<string> = new Set<string>([
  ...Object.keys(GRUPOS_CONTABLES),
  ...CATEGORIAS_OPERATIVAS_CAJA,
]);

const CATEGORIAS_SOLO_EGRESO: ReadonlySet<string> = new Set<string>([
  ...Object.keys(GRUPOS_CONTABLES),
  "retiro_caja",
  "vencimiento",
]);

const CATEGORIAS_SOLO_INGRESO: ReadonlySet<string> = new Set<string>([
  "cobro_fiado",
]);

export function es_categoria_caja(categoria: string): categoria is CategoriaCaja {
  return CATALOGO_CATEGORIAS_CAJA.has(categoria);
}

export function es_categoria_vencimiento(categoria: string): categoria is CategoriaCaja {
  return CATEGORIAS_SOLO_EGRESO.has(categoria);
}

export function es_categoria_compatible_con_tipo(tipo: TipoMov, categoria: string): boolean {
  if (!es_categoria_caja(categoria)) return false;
  if (tipo === "ingreso" && CATEGORIAS_SOLO_EGRESO.has(categoria)) return false;
  if (tipo === "egreso" && CATEGORIAS_SOLO_INGRESO.has(categoria)) return false;
  return true;
}

export function es_origen_compatible_con_tipo(tipo: TipoMov, origen: OrigenMov): boolean {
  if (tipo === "ingreso" && (origen === "sueldo" || origen === "retiro")) return false;
  if (tipo === "egreso" && origen === "cobro_fiado") return false;
  return true;
}

export function grupo_contable_de(categoria: string): GrupoContable {
  return Object.hasOwn(GRUPOS_CONTABLES, categoria)
    ? (GRUPOS_CONTABLES as Record<string, GrupoContable>)[categoria]!
    : "sin_grupo";
}

export function es_gasto_fijo(categoria: string): boolean {
  return grupo_contable_de(categoria) === "gasto_fijo";
}

export interface MovimientoInput {
  tipo: TipoMov;
  metodo: Medio;
  monto_centavos: bigint;
  origen: OrigenMov;
  categoria_id: string;
  nota?: string;
  rol?: Rol;
  tipo_retiro?: TipoRetiro;
  empleado?: string;
  periodo?: string;
}

export interface Movimiento {
  tipo: TipoMov;
  metodo: Medio;
  monto_centavos: bigint;
  origen: OrigenMov;
  categoria_id?: string | undefined;
  tipo_retiro?: TipoRetiro | undefined;
}

export function registrar_movimiento(input: MovimientoInput): Movimiento {
  if (input.monto_centavos <= 0n) throw new Error("monto debe ser positivo");
  if (!input.categoria_id) throw new Error("categoria requerida");
  if (input.rol === "empleado") {
    if (input.origen === "sueldo" || input.categoria_id === "sueldos") {
      throw new Error("sueldos solo dueno");
    }
    if (input.categoria_id === "retiro_dueno" || input.tipo_retiro === "retiro_dueno") {
      throw new Error("empleado no puede retiro_dueno");
    }
  }
  return {
    tipo: input.tipo,
    metodo: input.metodo,
    monto_centavos: input.monto_centavos,
    origen: input.origen,
    categoria_id: input.categoria_id,
    ...(input.tipo_retiro !== undefined ? { tipo_retiro: input.tipo_retiro } : {}),
  };
}

export function puede_registrar(input: Pick<MovimientoInput, "origen" | "categoria_id" | "rol" | "tipo_retiro">): boolean {
  if (input.rol === "empleado") {
    if (input.origen === "sueldo" || input.categoria_id === "sueldos") return false;
    if (input.categoria_id === "retiro_dueno" || input.tipo_retiro === "retiro_dueno") return false;
  }
  return true;
}

export interface Balance {
  porMedio: Record<Medio, bigint>;
  total: bigint;
}

const MEDIOS: Medio[] = ["Efectivo", "Debito", "Mercado Pago", "QR", "Transferencia"];

export function derivar_balance(movs: Movimiento[]): Balance {
  const porMedio = Object.fromEntries(MEDIOS.map((m) => [m, 0n])) as Record<Medio, bigint>;
  let total = 0n;
  for (const m of movs) {
    const signo = m.tipo === "ingreso" ? 1n : -1n;
    porMedio[m.metodo] += signo * m.monto_centavos;
    total += signo * m.monto_centavos;
  }
  return { porMedio, total };
}
