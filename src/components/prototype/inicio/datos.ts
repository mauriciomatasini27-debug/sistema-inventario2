// PROTOTIPO (desechable) — datos de las 9 Tarjetas de acceso (decisión #574)
// y helper de saludo (decisión #573). Sin persistencia; sobrescribible en vivo
// por /api/sales/resumen y /api/cash/balance si la API responde.

export type IdIconoProto =
  | "inicio"
  | "vender"
  | "caja"
  | "productos"
  | "fiado"
  | "reportes"
  | "devoluciones"
  | "proveedores"
  | "servicios"
  | "bot"
  | "ajustes"
  | "chevron";

export type TonoDato = "neutro" | "aviso" | "ok";

export interface TarjetaAccesoProto {
  id: string;
  nombre: string;
  href: string;
  icono: IdIconoProto;
  datoVivo?: {
    idElemento: string;
    valorInicial: string;
    tono: TonoDato;
    ocultarSinPermisoCaja?: boolean;
  };
  soloDueno?: boolean;
  grupo: "operacion" | "gestion";
}

export const TARJETAS_ACCESO_PROTO: readonly TarjetaAccesoProto[] = [
  {
    id: "caja",
    nombre: "Caja",
    href: "/panel/caja",
    icono: "caja",
    datoVivo: {
      idElemento: "proto-dato-caja",
      valorInicial: "$ 148.500",
      tono: "ok",
      ocultarSinPermisoCaja: true,
    },
    grupo: "operacion",
  },
  {
    id: "productos",
    nombre: "Productos",
    href: "/panel/stock",
    icono: "productos",
    datoVivo: {
      idElemento: "proto-dato-productos",
      valorInicial: "4 bajos",
      tono: "aviso",
    },
    grupo: "operacion",
  },
  {
    id: "fiado",
    nombre: "Fiado",
    href: "/panel/fiado",
    icono: "fiado",
    grupo: "operacion",
  },
  {
    id: "reportes",
    nombre: "Reportes",
    href: "/panel/reportes",
    icono: "reportes",
    datoVivo: {
      idElemento: "proto-dato-reportes",
      valorInicial: "18 hoy",
      tono: "neutro",
    },
    grupo: "operacion",
  },
  {
    id: "devoluciones",
    nombre: "Devoluciones",
    href: "/panel/devoluciones",
    icono: "devoluciones",
    grupo: "operacion",
  },
  {
    id: "proveedores",
    nombre: "Proveedores",
    href: "/panel/proveedores",
    icono: "proveedores",
    grupo: "gestion",
  },
  {
    id: "servicios",
    nombre: "Servicios",
    href: "/panel/consumos",
    icono: "servicios",
    grupo: "gestion",
  },
  {
    id: "bot",
    nombre: "Bot",
    href: "/panel/bot",
    icono: "bot",
    grupo: "gestion",
  },
  {
    id: "ajustes",
    nombre: "Ajustes",
    href: "/panel/configuracion",
    icono: "ajustes",
    soloDueno: true,
    grupo: "gestion",
  },
];

export function tarjetasParaRol(rol: "dueno" | "empleado"): TarjetaAccesoProto[] {
  return TARJETAS_ACCESO_PROTO.filter((t) => !t.soloDueno || rol === "dueno");
}

export function saludoPersona(
  nombreCompleto: string | null,
  nombreComercio: string | null,
): string {
  const primero = nombreCompleto?.trim().split(/\s+/)[0] ?? "";
  if (primero) return `Hola, ${primero}`;
  const comercio = nombreComercio?.trim() ?? "";
  if (comercio) return `Hola, ${comercio}`;
  return "Hola, Mauri";
}
