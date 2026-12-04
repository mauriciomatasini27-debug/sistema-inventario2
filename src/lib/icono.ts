export type PesoIcono = "regular" | "fill";

export function nombreIconoPh(nombre: string, peso: PesoIcono = "regular"): string {
  const limpio = nombre.startsWith("ph:") ? nombre.slice(3) : nombre;
  const base = limpio.endsWith("-fill") ? limpio.slice(0, -5) : limpio;
  return peso === "fill" ? `ph:${base}-fill` : `ph:${base}`;
}
