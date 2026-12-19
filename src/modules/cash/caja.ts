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

export function es_categoria_caja(categoria: string): categoria is CategoriaCaja {
  return CATALOGO_CATEGORIAS_CAJA.has(categoria);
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
  if (input.origen === "retiro") {
    const tipoEfectivo: TipoRetiro =
      input.tipo_retiro ?? (input.categoria_id === "retiro_dueno" ? "retiro_dueno" : "retiro_caja");
    if (tipoEfectivo === "retiro_dueno" && input.rol === "empleado") {
      throw new Error("empleado no puede retiro_dueno");
    }
  }
  if (input.origen === "sueldo" && input.rol === "empleado") {
    throw new Error("sueldos solo dueno");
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
  if (input.origen === "sueldo" && input.rol === "empleado") return false;
  if (input.origen === "retiro") {
    const tipoEfectivo: TipoRetiro =
      input.tipo_retiro ?? (input.categoria_id === "retiro_dueno" ? "retiro_dueno" : "retiro_caja");
    if (tipoEfectivo === "retiro_dueno" && input.rol === "empleado") return false;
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
