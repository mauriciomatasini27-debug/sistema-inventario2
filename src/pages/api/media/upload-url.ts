import type { APIRoute } from "astro";
import { z } from "zod";
import {
  construirClaveOriginal,
  obtenerObjectStorage,
  StorageNoConfiguradoError,
} from "../../../lib/media/storage.js";
import { registrarOriginal } from "../../../lib/repos/media-originales.js";
import { encolarCopiaPhotosSiCorresponde } from "../../../jobs/photos.js";
import { BaseNoDisponible } from "../../../lib/server-db.js";
import { tenantActual, tenantPorDefecto } from "../../../lib/tenant.js";

export const prerender = false;

const bodySchema = z.object({
  content_type: z.enum(["image/jpeg", "image/webp"]),
  bytes: z.number().int().min(1).max(2 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/i),
  modulo_origen: z.enum(["inventory", "purchases", "tickets", "utilities"]),
  utility_bill_id: z.string().uuid().optional(),
});

export const POST: APIRoute = async ({ request }) => {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "json invalido" }, { status: 422 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 422 });

  const tenant = tenantActual() ?? tenantPorDefecto();
  const sha256 = parsed.data.sha256.toLowerCase();
  const objectKey = construirClaveOriginal({
    tenantId: tenant,
    sha256,
    contentType: parsed.data.content_type,
  });

  try {
    const storage = obtenerObjectStorage();
    const signed = await storage.presignPut({
      objectKey,
      contentType: parsed.data.content_type,
      bytes: parsed.data.bytes,
    });
    const original = await registrarOriginal({
      sha256,
      contentType: parsed.data.content_type,
      bytes: parsed.data.bytes,
      objectKey,
      moduloOrigen: parsed.data.modulo_origen,
      utilityBillId: parsed.data.utility_bill_id ?? null,
    });
    if (parsed.data.modulo_origen === "utilities" && parsed.data.utility_bill_id) {
      // ADR-0104 [plataforma]: Copia en Photos es best-effort; jamás bloquea la subida del Original ni el OCR.
      try {
        await encolarCopiaPhotosSiCorresponde({ tenantId: tenant, original });
      } catch {
        return Response.json(
          {
            id: original.id,
            upload_url: signed.url,
            object_key: original.objectKey,
            expira_en: signed.expiraEn,
            sha256: original.sha256,
            content_type: original.contentType,
            bytes: original.bytes,
          },
          { status: 201 },
        );
      }
    }
    return Response.json(
      {
        id: original.id,
        upload_url: signed.url,
        object_key: original.objectKey,
        expira_en: signed.expiraEn,
        sha256: original.sha256,
        content_type: original.contentType,
        bytes: original.bytes,
      },
      { status: 201 },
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
