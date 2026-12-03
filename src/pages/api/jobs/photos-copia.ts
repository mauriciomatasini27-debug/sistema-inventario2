import type { APIRoute } from "astro";
import { correrJob } from "../../../lib/jobs-tenant.js";
import { ejecutarJobCopiaPhotos } from "../../../jobs/photos.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  return correrJob(request, async (tenantId) => {
    const resumen = await ejecutarJobCopiaPhotos({ tenantId });
    return Response.json(resumen, { status: 200 });
  });
};
