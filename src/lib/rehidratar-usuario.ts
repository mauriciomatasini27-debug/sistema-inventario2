import { eq } from "drizzle-orm";
import { users } from "../db/schema.js";
import { getControlDb } from "./db.js";
import { control, type ControlUser } from "./store.js";

export type LectorUsuarioDb = (googleSub: string) => Promise<ControlUser | null>;

export async function leerUsuarioDb(googleSub: string): Promise<ControlUser | null> {
  try {
    const rows = await getControlDb()
      .select()
      .from(users)
      .where(eq(users.googleSub, googleSub))
      .limit(1);
    const row = rows[0];
    if (!row?.googleSub) return null;
    return {
      googleSub: row.googleSub,
      email: row.email,
      emailVerificado: row.emailVerificado,
      ...(row.nombre ? { nombre: row.nombre } : {}),
      ...(row.fotoUrl ? { fotoUrl: row.fotoUrl } : {}),
      ...(row.ultimoLoginAt ? { ultimoLoginAt: row.ultimoLoginAt.toISOString() } : {}),
    };
  } catch {
    return null;
  }
}

export async function rehidratarUsuario(
  googleSub: string,
  leer: LectorUsuarioDb = leerUsuarioDb,
): Promise<void> {
  if (!googleSub || control.users.has(googleSub)) return;
  try {
    const usuario = await leer(googleSub);
    if (usuario && usuario.googleSub === googleSub) {
      control.users.set(googleSub, usuario);
    }
  } catch (error) {
    console.warn("[rehidratarUsuario] no se pudo rehidratar usuario:", error);
  }
}
