import type { APIRoute } from "astro";
import { cerrarCuenta } from "../../../lib/cierre-cuenta.js";
import { fechaAR } from "../../../lib/fecha-ar.js";
import { correrJob } from "../../../lib/jobs-tenant.js";
import { rehidratarUsuario } from "../../../lib/rehidratar-usuario.js";
import { encolarEnvio } from "../../../lib/repos/email.js";
import { leerSuscripcionActiva } from "../../../lib/repos/planes.js";
import { control } from "../../../lib/store.js";
import {
  construirAvisoBajaPrueba,
  construirAvisoPrueba,
  correspondeBajaPorPruebaVencida,
  hitoAvisoPrueba,
} from "../../../modules/planes/prueba-ciclo.js";
import { DIAS_RETENCION_CLIENTES } from "../../../modules/tenants/retencion-clientes.js";

export const prerender = false;

const ACTOR_PRUEBA_VENCIDA = "sistema:prueba-vencida";

// PRD-PLAN-01 [tenant]: incluye comercios en Prueba vencida para avisos del ciclo y baja automática a los 30 días.
export const POST: APIRoute = async ({ request }) => {
  return correrJob(
    request,
    async (tenantId) => {
      const tenant = control.tenants.get(tenantId);
      if (!tenant) return Response.json({ ok: true, omitido: "sin_tenant" }, { status: 200 });

      const ahora = new Date();
      const activa = await leerSuscripcionActiva(tenantId);
      const entradaCiclo = {
        esDemo: tenant.esDemo,
        estado: tenant.estado,
        trialHasta: tenant.trialHasta,
        estadoCobro: activa?.estadoCobro ?? null,
        ahora,
      };

      const baja = correspondeBajaPorPruebaVencida(entradaCiclo);
      if (baja) {
        await rehidratarUsuario(tenant.ownerGoogleSub);
        const borradoDesde = fechaAR(ahora.getTime() + DIAS_RETENCION_CLIENTES * 86_400_000);
        const avisoBaja = construirAvisoBajaPrueba({
          tenantId,
          nombreComercio: tenant.nombreComercio,
          trialHasta: baja.trialHasta,
          cerradaEl: fechaAR(ahora),
          borradoDesde,
        });
        const res = await cerrarCuenta({
          tenantId,
          googleSub: ACTOR_PRUEBA_VENCIDA,
          motivo: "prueba_vencida_baja",
          idempotencyKey: `prueba-vencida-baja:${tenantId}:${baja.trialHasta}`,
          email: avisoBaja,
          ahora,
        });
        return Response.json(
          {
            ok: true,
            baja: true,
            mp_canceladas: res.mpCanceladas,
            mp_pendientes: res.mpPendientes,
            email_encolado: res.emailEncolado,
          },
          { status: 200 },
        );
      }

      const evaluacion = hitoAvisoPrueba(entradaCiclo);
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
