import type { APIRoute } from "astro";
import { obtenerObjectStorage, StorageNoConfiguradoError } from "../../../../../lib/media/storage.js";
import { obtenerOriginalPorId } from "../../../../../lib/repos/media-originales.js";
import { BaseNoDisponible } from "../../../../../lib/server-db.js";

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const id = params.id?.trim();
  if (!id) {
    return Response.json({ error: "id requerido" }, { status: 400 });
  }

  try {
    const original = await obtenerOriginalPorId(id);
    if (!original) {
      return Response.json({ error: "original_no_encontrado" }, { status: 404 });
    }
    const storage = obtenerObjectStorage();
    const signed = await storage.presignGet({ objectKey: original.objectKey });
    return Response.json(
      {
        id: original.id,
        object_key: original.objectKey,
        read_url: signed.url,
        expira_en: signed.expiraEn,
        sha256: original.sha256,
        content_type: original.contentType,
        bytes: original.bytes,
      },
      { status: 200 },
    );
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return Response.json({ error: "base_no_disponible" }, { status: 503 });
    }
    if (e instanceof StorageNoConfiguradoError) {
      return Response.json({ error: "storage_no_configurado" }, { status: 503 });
    }
    throw e;
  }
};
