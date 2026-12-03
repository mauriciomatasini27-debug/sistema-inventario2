import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNotNull, lt, sql } from "drizzle-orm";
import { mediaOriginales } from "../../db/schema-media.js";
import { dbVivaTenant } from "../server-db.js";
import { mediaOriginalesEnMemoria } from "./_almacen.js";
import {
  dondeTenant,
  dondeTenantExplicito,
  filaConTenant,
  tenantActual,
  tenantPorDefecto,
  UUID_TENANT,
} from "../tenant.js";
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

export async function marcarOriginalPhotosPendiente(
  id: string,
  ahora: Date = new Date(),
): Promise<MediaOriginalRegistro | null> {
  if (!UUID_TENANT.test(id)) return null;
  const db = dbVivaTenant();
  if (db) {
    const [row] = await db
      .update(mediaOriginales)
      .set({
        photosEstado: "pendiente",
        photosIntentos: 0,
        photosUltimoError: null,
        updatedAt: ahora,
      })
      .where(dondeTenant(mediaOriginales.tenantId, eq(mediaOriginales.id, id)))
      .returning();
    return row ? mapearFilaDb(row) : null;
  }
  const tablaMem = mediaOriginalesEnMemoria();
  const enMem = tablaMem.get(id);
  const tenant = tenantActual() ?? tenantPorDefecto();
  if (!enMem || enMem.tenantId !== tenant) return null;
  const actualizado: MediaOriginalRegistro = {
    ...enMem,
    photosEstado: "pendiente",
    photosIntentos: 0,
    photosUltimoError: null,
    updatedAt: ahora.toISOString(),
  };
  tablaMem.set(id, actualizado);
  return actualizado;
}

export async function listarOriginalesPendientesPhotos(input?: {
  readonly limite?: number;
  readonly maxIntentos?: number;
}): Promise<ReadonlyArray<MediaOriginalRegistro>> {
  const limite = input?.limite ?? 20;
  const maxIntentos = input?.maxIntentos ?? 3;
  const db = dbVivaTenant();
  if (db) {
    const filas = await db
      .select()
      .from(mediaOriginales)
      .where(
        dondeTenant(
          mediaOriginales.tenantId,
          and(
            eq(mediaOriginales.moduloOrigen, "utilities"),
            isNotNull(mediaOriginales.utilityBillId),
            eq(mediaOriginales.photosEstado, "pendiente"),
            lt(mediaOriginales.photosIntentos, maxIntentos),
          ),
        ),
      )
      .orderBy(asc(mediaOriginales.createdAt))
      .limit(limite);
    return filas.map(mapearFilaDb);
  }
  const tenant = tenantActual() ?? tenantPorDefecto();
  const res: MediaOriginalRegistro[] = [];
  for (const item of mediaOriginalesEnMemoria().values()) {
    if (
      item.tenantId === tenant &&
      item.moduloOrigen === "utilities" &&
      item.utilityBillId !== null &&
      item.photosEstado === "pendiente" &&
      item.photosIntentos < maxIntentos
    ) {
      res.push(item);
    }
  }
  res.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return res.slice(0, limite);
}

export async function contarCopiasPendientesPhotos(tenantId?: string): Promise<number> {
  const tenant = tenantId ?? tenantActual() ?? tenantPorDefecto();
  const db = dbVivaTenant(tenantId);
  if (db) {
    const condicion = and(
      eq(mediaOriginales.moduloOrigen, "utilities"),
      isNotNull(mediaOriginales.utilityBillId),
      eq(mediaOriginales.photosEstado, "pendiente"),
    );
    const [row] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(mediaOriginales)
      .where(
        tenantId
          ? dondeTenantExplicito(mediaOriginales.tenantId, tenantId, condicion)
          : dondeTenant(mediaOriginales.tenantId, condicion),
      );
    return row?.total ?? 0;
  }
  let total = 0;
  for (const item of mediaOriginalesEnMemoria().values()) {
    if (
      item.tenantId === tenant &&
      item.moduloOrigen === "utilities" &&
      item.utilityBillId !== null &&
      item.photosEstado === "pendiente"
    ) {
      total += 1;
    }
  }
  return total;
}

export async function registrarExitoCopiaPhotos(input: {
  readonly id: string;
  readonly mediaItemId: string;
  readonly albumId: string;
  readonly ahora?: Date;
}): Promise<MediaOriginalRegistro | null> {
  if (!UUID_TENANT.test(input.id)) return null;
  const ahora = input.ahora ?? new Date();
  const db = dbVivaTenant();
  if (db) {
    const [row] = await db
      .update(mediaOriginales)
      .set({
        photosEstado: "copiado",
        photosMediaItemId: input.mediaItemId,
        photosAlbumId: input.albumId,
        photosUltimoError: null,
        updatedAt: ahora,
      })
      .where(dondeTenant(mediaOriginales.tenantId, eq(mediaOriginales.id, input.id)))
      .returning();
    return row ? mapearFilaDb(row) : null;
  }
  const tablaMem = mediaOriginalesEnMemoria();
  const enMem = tablaMem.get(input.id);
  const tenant = tenantActual() ?? tenantPorDefecto();
  if (!enMem || enMem.tenantId !== tenant) return null;
  const actualizado: MediaOriginalRegistro = {
    ...enMem,
    photosEstado: "copiado",
    photosMediaItemId: input.mediaItemId,
    photosAlbumId: input.albumId,
    photosUltimoError: null,
    updatedAt: ahora.toISOString(),
  };
  tablaMem.set(input.id, actualizado);
  return actualizado;
}

export async function registrarFalloCopiaPhotos(input: {
  readonly id: string;
  readonly error: string;
  readonly incrementarIntentos: boolean;
  readonly intentosForzados?: number;
  readonly ahora?: Date;
}): Promise<MediaOriginalRegistro | null> {
  if (!UUID_TENANT.test(input.id)) return null;
  const ahora = input.ahora ?? new Date();
  const actual = await obtenerOriginalPorId(input.id);
  if (!actual) return null;
  const siguientesIntentos =
    input.intentosForzados !== undefined
      ? input.intentosForzados
      : input.incrementarIntentos
        ? actual.photosIntentos + 1
        : actual.photosIntentos;
  const db = dbVivaTenant();
  if (db) {
    const [row] = await db
      .update(mediaOriginales)
      .set({
        photosEstado: "pendiente",
        photosIntentos: siguientesIntentos,
        photosUltimoError: input.error,
        updatedAt: ahora,
      })
      .where(dondeTenant(mediaOriginales.tenantId, eq(mediaOriginales.id, input.id)))
      .returning();
    return row ? mapearFilaDb(row) : null;
  }
  const tablaMem = mediaOriginalesEnMemoria();
  const actualizado: MediaOriginalRegistro = {
    ...actual,
    photosEstado: "pendiente",
    photosIntentos: siguientesIntentos,
    photosUltimoError: input.error,
    updatedAt: ahora.toISOString(),
  };
  tablaMem.set(input.id, actualizado);
  return actualizado;
}
