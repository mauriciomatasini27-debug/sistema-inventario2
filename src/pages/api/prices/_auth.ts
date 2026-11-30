import { resolverRolEfectivo, resolverSesion } from "../../../lib/control.js";

export type ResultadoDueno =
  | { ok: true; quien: string }
  | { ok: false; res: Response };

export function exigirDueno(request: Request, mensaje: string): ResultadoDueno {
  const rol = resolverRolEfectivo(request);
  if (rol.estado === "sin_permiso") {
    return { ok: false, res: Response.json({ error: "No tenés permiso en este comercio." }, { status: 403 }) };
  }
  if (rol.estado === "sesion" && rol.rol !== "dueno") {
    return { ok: false, res: Response.json({ error: mensaje }, { status: 403 }) };
  }
  const ses = resolverSesion(request);
  return { ok: true, quien: ses?.googleSub ?? "dueno" };
}
