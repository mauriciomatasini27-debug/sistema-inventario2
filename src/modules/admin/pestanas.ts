export const ADMIN_PESTANAS = [
  { id: "finanzas", label: "Finanzas" },
  { id: "comercios", label: "Comercios y Retención" },
  { id: "embudo", label: "Embudo y Prospectos" },
  { id: "salud", label: "Salud técnica y Costos" },
] as const;

export type PestanaAdmin = (typeof ADMIN_PESTANAS)[number]["id"];

export function normalizarPestanaAdmin(valor: string | null | undefined): PestanaAdmin {
  const encontrado = ADMIN_PESTANAS.find((p) => p.id === valor);
  return encontrado ? encontrado.id : "comercios";
}

export function urlWhatsAppDueno(telefonoE164: string | null | undefined): string | null {
  if (typeof telefonoE164 !== "string") return null;
  const digitos = telefonoE164.replace(/\D/g, "");
  return digitos.length >= 6 ? `https://wa.me/${digitos}` : null;
}
