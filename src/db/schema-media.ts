import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const MEDIA_PHOTOS_ESTADOS = ["pendiente", "copiado", "fallido", "omitido"] as const;
export type MediaPhotosEstado = (typeof MEDIA_PHOTOS_ESTADOS)[number];

export const mediaOriginales = pgTable(
  "media_originales",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    sha256: text("sha256").notNull(),
    contentType: text("content_type").notNull(),
    bytes: integer("bytes").notNull(),
    objectKey: text("object_key").notNull(),
    moduloOrigen: text("modulo_origen").notNull(),
    utilityBillId: uuid("utility_bill_id"),
    photosMediaItemId: text("photos_media_item_id"),
    photosAlbumId: text("photos_album_id"),
    photosEstado: text("photos_estado").$type<MediaPhotosEstado>(),
    photosIntentos: integer("photos_intentos").notNull().default(0),
    photosUltimoError: text("photos_ultimo_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("media_originales_tenant_object_key_unique").on(t.tenantId, t.objectKey),
    index("media_originales_tenant_sha256_idx").on(t.tenantId, t.sha256),
    index("media_originales_tenant_utility_bill_idx").on(t.tenantId, t.utilityBillId),
  ],
);
