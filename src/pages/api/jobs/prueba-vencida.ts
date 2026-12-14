import type { APIRoute } from "astro";
import { correrJob } from "../../../lib/jobs-tenant.js";
import { rehidratarUsuario } from "../../../lib/rehidratar-usuario.js";
import { encolarEnvio } from "../../../lib/repos/email.js";
import { leerSuscripcionActiva } from "../../../lib/repos/planes.js";
import { control } from "../../../lib/store.js";
import { construirAvisoPrueba, hitoAvisoPrueba } from "../../../modules/planes/prueba-ciclo.js";

export const prerender = false;

// PRD-PLAN-01 [tenant]: incluye comercios en Prueba vencida para encolar avisos de vencimiento y D+23.
export const POST: APIRoute = async ({ request }) => {
  return correrJob(
    request,
    async (tenantId) => {
      const tenant = control.tenants.get(tenantId);
      if (!tenant) return Response.json({ ok: true, omitido: "sin_tenant" }, { status: 200 });

      const activa = await leerSuscripcionActiva(tenantId);
      const evaluacion = hitoAvisoPrueba({
        esDemo: tenant.esDemo,
        estado: tenant.estado,
        trialHasta: tenant.trialHasta,
        estadoCobro: activa?.estadoCobro ?? null,
        ahora: new Date(),
      });
      if (!evaluacion) {
        return Response.json({ ok: true, omitido: "sin_hito" }, { status: 200 });
      }

      await rehidratarUsuario(tenant.ownerGoogleSub);
      const emailDueno = control.users.get(tenant.ownerGoogleSub)?.email?.trim() || null;
      if (!emailDueno) {
        return Response.json({ ok: true, omitido: "sin_email_dueno" }, { status: 200 });
      }

      const aviso = construirAvisoPrueba({
        tenantId,
        nombreComercio: tenant.nombreComercio,
        hito: evaluacion.hito,
        trialHasta: evaluacion.trialHasta,
      });
      const r = await encolarEnvio({
        key: aviso.key,
        stream: "cuenta",
        to: emailDueno,
        plantilla: aviso.plantilla,
        vars: aviso.vars,
        asunto: aviso.asunto,
        html: aviso.html,
        texto: aviso.texto,
        tenantId,
      });

      return Response.json(
        {
          ok: true,
          hito: evaluacion.hito,
          encolado: r.ok,
          ...(r.ok ? {} : { omitido: "duplicado" }),
        },
        { status: 200 },
      );
    },
    { incluirPruebaVencida: true },
  );
};
