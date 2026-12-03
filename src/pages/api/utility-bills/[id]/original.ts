import type { APIRoute } from "astro";
import { obtenerObjectStorage, StorageNoConfiguradoError } from "../../../../lib/media/storage.js";
import { obtenerOriginalPorFactura } from "../../../../lib/repos/media-originales.js";
import { BaseNoDisponible } from "../../../../lib/server-db.js";

export const prerender = false;

const SIN_CACHE = { "Cache-Control": "no-store" };

export const GET: APIRoute = async ({ params }) => {
  const billId = params.id?.trim();
  if (!billId) {
    return Response.json({ error: "id requerido" }, { status: 400, headers: SIN_CACHE });
  }

  try {
    const original = await obtenerOriginalPorFactura(billId);
    if (!original) {
      return Response.json({ error: "original_no_encontrado" }, { status: 404, headers: SIN_CACHE });
    }
    const storage = obtenerObjectStorage();
    const signed = await storage.presignGet({ objectKey: original.objectKey });
    return Response.json(
      {
        bill_id: billId,
        fuente: "original",
        original: {
          id: original.id,
          object_key: original.objectKey,
          read_url: signed.url,
          expira_en: signed.expiraEn,
          sha256: original.sha256,
          content_type: original.contentType,
          bytes: original.bytes,
        },
        photos: {
          estado: original.photosEstado,
          media_item_id: original.photosMediaItemId,
          album_id: original.photosAlbumId,
        },
      },
      { status: 200, headers: SIN_CACHE },
    );
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return Response.json({ error: "base_no_disponible" }, { status: 503, headers: SIN_CACHE });
    }
    if (e instanceof StorageNoConfiguradoError) {
      return Response.json({ error: "storage_no_configurado" }, { status: 503, headers: SIN_CACHE });
    }
    throw e;
  }
};
