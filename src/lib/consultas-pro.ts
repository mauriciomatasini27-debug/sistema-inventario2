import { desc, eq } from "drizzle-orm";
import { controlDb } from "./control-db.js";
import { proInquiries, type EstadoConsultaPro } from "../db/schema-planes.js";

export interface ConsultaProRecord {
  id: string;
  nombre: string;
  comercio: string;
  telefono: string | null;
  email: string | null;
  mensaje: string;
  estado: EstadoConsultaPro;
  notasAdmin: string | null;
  createdAt: string;
  updatedAt: string;
}

const memoriaConsultasPro = new Map<string, ConsultaProRecord>();

export function limpiarConsultasProMemoria(): void {
  memoriaConsultasPro.clear();
}

export async function crearConsultaPro(input: {
  nombre: string;
  comercio: string;
  telefono?: string | null;
  email?: string | null;
  mensaje: string;
}): Promise<ConsultaProRecord> {
  const ahora = new Date();
  const db = controlDb();
  if (db) {
    const [row] = await db
      .insert(proInquiries)
      .values({
        nombre: input.nombre.trim(),
        comercio: input.comercio.trim(),
        telefono: input.telefono?.trim() || null,
        email: input.email?.trim() || null,
        mensaje: input.mensaje.trim(),
        estado: "nueva",
        createdAt: ahora,
        updatedAt: ahora,
      })
      .returning();
    if (row) {
      return {
        id: row.id,
        nombre: row.nombre,
        comercio: row.comercio,
        telefono: row.telefono ?? null,
        email: row.email ?? null,
        mensaje: row.mensaje,
        estado: (row.estado as EstadoConsultaPro) ?? "nueva",
        notasAdmin: row.notasAdmin ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    }
  }
  const rec: ConsultaProRecord = {
    id: crypto.randomUUID(),
    nombre: input.nombre.trim(),
    comercio: input.comercio.trim(),
    telefono: input.telefono?.trim() || null,
    email: input.email?.trim() || null,
    mensaje: input.mensaje.trim(),
    estado: "nueva",
    notasAdmin: null,
    createdAt: ahora.toISOString(),
    updatedAt: ahora.toISOString(),
  };
  memoriaConsultasPro.set(rec.id, rec);
  return rec;
}

export async function listarConsultasPro(): Promise<ConsultaProRecord[]> {
  const db = controlDb();
  if (db) {
    const rows = await db
      .select()
      .from(proInquiries)
      .orderBy(desc(proInquiries.createdAt))
      .limit(200);
    return rows.map((row) => ({
      id: row.id,
      nombre: row.nombre,
      comercio: row.comercio,
      telefono: row.telefono ?? null,
      email: row.email ?? null,
      mensaje: row.mensaje,
      estado: (row.estado as EstadoConsultaPro) ?? "nueva",
      notasAdmin: row.notasAdmin ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
  return [...memoriaConsultasPro.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function actualizarConsultaPro(
  id: string,
  cambios: { estado?: EstadoConsultaPro; notasAdmin?: string | null },
): Promise<ConsultaProRecord | null> {
  const ahora = new Date();
  const db = controlDb();
  if (db) {
    const [row] = await db
      .update(proInquiries)
      .set({
        ...(cambios.estado ? { estado: cambios.estado } : {}),
        ...(cambios.notasAdmin !== undefined ? { notasAdmin: cambios.notasAdmin } : {}),
        updatedAt: ahora,
      })
      .where(eq(proInquiries.id, id))
      .returning();
    if (!row) return null;
    return {
      id: row.id,
      nombre: row.nombre,
      comercio: row.comercio,
      telefono: row.telefono ?? null,
      email: row.email ?? null,
      mensaje: row.mensaje,
      estado: (row.estado as EstadoConsultaPro) ?? "nueva",
      notasAdmin: row.notasAdmin ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
  const actual = memoriaConsultasPro.get(id);
  if (!actual) return null;
  const actualizado: ConsultaProRecord = {
    ...actual,
    ...(cambios.estado ? { estado: cambios.estado } : {}),
    ...(cambios.notasAdmin !== undefined ? { notasAdmin: cambios.notasAdmin } : {}),
    updatedAt: ahora.toISOString(),
  };
  memoriaConsultasPro.set(id, actualizado);
  return actualizado;
}
