import { membershipActiva } from "./control.js";
import { control } from "./store.js";

function primerToken(nombre: string | null | undefined): string | null {
  const limpio = nombre?.trim();
  if (!limpio) return null;
  const primero = limpio.split(/\s+/)[0];
  return primero || null;
}

export function resolverSaludoPanel(params: {
  googleSub: string | null | undefined;
  tenantId: string | null | undefined;
}): string {
  const googleSub = params.googleSub?.trim();
  if (!googleSub) return "Hola";

  const usuario = control.users.get(googleSub);
  const primerNombre = primerToken(usuario?.nombre);
  if (primerNombre) return `Hola, ${primerNombre}`;

  const tenantId = params.tenantId?.trim();
  if (tenantId && membershipActiva(tenantId, googleSub)) {
    const nombreComercio = control.tenants.get(tenantId)?.nombreComercio?.trim();
    if (nombreComercio) return `Hola, ${nombreComercio}`;
  }

  return "Hola";
}
