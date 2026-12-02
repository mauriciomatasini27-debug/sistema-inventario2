import type { APIRoute } from "astro";
import { correrJob } from "../../../lib/jobs-tenant.js";
import { ejecutarJobInbound } from "../../../jobs/email-inbound.js";
import { reclamarJobsInbound } from "../../../lib/repos/email-inbound.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  return correrJob(request, async (tenantId) => {
    const jobs = await reclamarJobsInbound({ tenantId, limite: 10 });
    const resultados = [];
    for (const job of jobs) {
      const estado = await ejecutarJobInbound(job);
      resultados.push({ id: job.id, tenant_id: job.tenantId, estado });
    }
    return Response.json({ procesados: resultados.length, resultados }, { status: 200 });
  });
};
