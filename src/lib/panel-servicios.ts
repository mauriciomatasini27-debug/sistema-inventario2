export type SeccionServicios = "facturas" | "conexiones";

export interface SegmentoServicios {
  readonly valor: SeccionServicios;
  readonly etiqueta: string;
  readonly href: string;
  readonly activo: boolean;
}

export function resolverSeccionServicios(
  valor: string | null | undefined,
  esDueno: boolean,
): SeccionServicios {
  return esDueno && valor === "conexiones" ? "conexiones" : "facturas";
}

export function segmentosServicios(esDueno: boolean, actual: SeccionServicios): SegmentoServicios[] {
  const facturas: SegmentoServicios = {
    valor: "facturas",
    etiqueta: "Facturas",
    href: "/panel/servicios?seccion=facturas",
    activo: actual === "facturas",
  };
  if (!esDueno) return [facturas];
  return [
    facturas,
    {
      valor: "conexiones",
      etiqueta: "Conexiones",
      href: "/panel/servicios?seccion=conexiones",
      activo: actual === "conexiones",
    },
  ];
}
