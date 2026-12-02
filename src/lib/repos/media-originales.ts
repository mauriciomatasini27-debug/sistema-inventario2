import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { mediaOriginales } from "../../db/schema-media.js";
import { dbVivaTenant } from "../server-db.js";
import { mediaOriginalesEnMemoria } from "./_almacen.js";
import { dondeTenant, filaConTenant, tenantActual, tenantPorDefecto, UUID_TENANT } from "../tenant.js";
import type { MediaContentType } from "../media/storage.js";
import type {
  MediaOriginalRegistro,
  ModuloOrigenMedia,
  PhotosEstadoCopia,
} from "../media/types.js";

export type { MediaOriginalRegistro, ModuloOrigenMedia, PhotosEstadoCopia };

export interface RegistrarOriginalInput {
  readonly sha256: string;
  readonly contentType: MediaContentType;
  readonly bytes: number;
  readonly objectKey: string;
  readonly moduloOrigen: ModuloOrigenMedia;
  readonly utilityBillId?: string | null | undefined;
}

function mapearFilaDb(row: typeof mediaOriginales.$inferSelect): MediaOriginalRegistro {
  return {
    id: row.id,
    tenantId: row.tenantId,
    sha256: row.sha256,
    contentType: row.contentType as MediaContentType,
    bytes: row.bytes,
    objectKey: row.objectKey,
    moduloOrigen: row.moduloOrigen as ModuloOrigenMedia,
    utilityBillId: row.utilityBillId,
    photosMediaItemId: row.photosMediaItemId,
    photosAlbumId: row.photosAlbumId,
    photosEstado: row.photosEstado as PhotosEstadoCopia | null,
    photosIntentos: row.photosIntentos,
    photosUltimoError: row.photosUltimoError,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function registrarOriginal(input: RegistrarOriginalInput): Promise<MediaOriginalRegistro> {
  const shaNormalizado = input.sha256.toLowerCase();
  const db = dbVivaTenant();
  if (db) {
    const fila = filaConTenant({
      sha256: shaNormalizado,
      contentType: input.contentType,
      bytes: input.bytes,
      objectKey: input.objectKey,
      moduloOrigen: input.moduloOrigen,
      utilityBillId: input.utilityBillId ?? null,
    });
    const ahora = new Date();
    const [guardado] = await db
      .insert(mediaOriginales)
      .values(fila)
      .onConflictDoUpdate({
        target: [mediaOriginales.tenantId, mediaOriginales.objectKey],
        set: {
          bytes: input.bytes,
          updatedAt: ahora,
          ...(input.utilityBillId ? { utilityBillId: input.utilityBillId } : {}),
        },
      })
      .returning();
    if (!guardado) {
      throw new Error("No se pudo persistir el Original en media_originales");
    }
    return mapearFilaDb(guardado);
  }

  const tenant = tenantActual() ?? tenantPorDefecto();
  const tablaMem = mediaOriginalesEnMemoria();
  for (const existente of tablaMem.values()) {
    if (existente.tenantId === tenant && existente.objectKey === input.objectKey) {
      const actualizado = {
        ...existente,
        bytes: input.bytes,
        utilityBillId: input.utilityBillId ?? existente.utilityBillId,
        updatedAt: new Date().toISOString(),
      };
      tablaMem.set(existente.id, actualizado);
      return actualizado;
    }
  }

  const ahoraIso = new Date().toISOString();
  const nuevo: MediaOriginalRegistro = {
    id: randomUUID(),
    tenantId: tenant,
    sha256: shaNormalizado,
    contentType: input.contentType,
    bytes: input.bytes,
    objectKey: input.objectKey,
    moduloOrigen: input.moduloOrigen,
    utilityBillId: input.utilityBillId ?? null,
    photosMediaItemId: null,
    photosAlbumId: null,
    photosEstado: null,
    photosIntentos: 0,
    photosUltimoError: null,
    createdAt: ahoraIso,
    updatedAt: ahoraIso,
  };
  tablaMem.set(nuevo.id, { ...nuevo });
  return nuevo;
}

export async function obtenerOriginalPorId(id: string): Promise<MediaOriginalRegistro | null> {
  if (!UUID_TENANT.test(id)) return null;
  const db = dbVivaTenant();
  if (db) {
    const [row] = await db
      .select()
      .from(mediaOriginales)
      .where(dondeTenant(mediaOriginales.tenantId, eq(mediaOriginales.id, id)))
      .limit(1);
    return row ? mapearFilaDb(row) : null;
  }
  const enMem = mediaOriginalesEnMemoria().get(id);
  const tenant = tenantActual() ?? tenantPorDefecto();
  if (!enMem || enMem.tenantId !== tenant) return null;
  return enMem;
}

export async function obtenerOriginalPorFactura(
  utilityBillId: string,
): Promise<MediaOriginalRegistro | null> {
  if (!UUID_TENANT.test(utilityBillId)) return null;
  const db = dbVivaTenant();
  if (db) {
    const [row] = await db
      .select()
      .from(mediaOriginales)
      .where(dondeTenant(mediaOriginales.tenantId, eq(mediaOriginales.utilityBillId, utilityBillId)))
      .orderBy(desc(mediaOriginales.createdAt))
      .limit(1);
    return row ? mapearFilaDb(row) : null;
  }
  const tenant = tenantActual() ?? tenantPorDefecto();
  let masReciente: MediaOriginalRegistro | null = null;
  for (const item of mediaOriginalesEnMemoria().values()) {
    if (item.tenantId !== tenant || item.utilityBillId !== utilityBillId) continue;
    if (!masReciente || item.createdAt > masReciente.createdAt) {
      masReciente = item;
    }
  }
  return masReciente;
}
