import type { APIRoute } from "astro";
import { z } from "zod";
import {
  leerSuscripcionesAdminBatch,
  leerTelemetriaRetencionAdminBatch,
  resumenSuscripcionTenant,
  resumenUsoEnListadoTenants,
  sincronizarUsoDiarioDesdeContadores,
} from "../../../lib/admin-db.js";
import { leerTelefonosDuenoBatch, listarYSincronizarTenantsControl } from "../../../lib/control-db.js";
import { fechaAR } from "../../../lib/fecha-ar.js";
import { control } from "../../../lib/store.js";
import { adminStore } from "../../../lib/admin-store.js";
import { exigirAdminMutante, auditar, exigirAdminListo, exigirConfirmacion, leerJson } from "./_guard.js";
import { guardarEstadoTenant, suspenderPorAbuso, suspenderPorMora } from "./_suspender.js";
import { reabrirCuenta } from "../../../lib/cierre-cuenta.js";
import { emailDeOwnerPendiente } from "../../../modules/tenants/alta-admin.js";
import { reintentarAprovisionamiento, resumenAprovisionamiento } from "../../../modules/tenants/provision-admin.js";
import { limiteUsuariosDe, planCatalogoDe } from "../../../modules/tenants/planes-admin.js";
import { cupoEmpleadosEfectivo, PRECIOS_MENSUALES_ARS } from "../../../modules/planes/catalogo.js";
import { esPruebaVencida } from "../../../modules/planes/prueba.js";
import { contarEmpleadosActivos, contarMiembrosActivos } from "../../../lib/control.js";
import { evaluarRetencionTenant } from "../../../modules/admin/retencion.js";

export const prerender = false;

// GET /api/admin/tenants — OP-S1 lista gestión (slug, estado, plan, vencimiento).
export const GET: APIRoute = async ({ request }) => {
  const admin = await exigirAdminListo(request);
  if (admin instanceof Response) return admin;
  const url = new URL(request.url);
  const estado = url.searchParams.get("estado") ?? "";
  const riesgoInactividad = url.searchParams.get("riesgo_inactividad") ?? "";
  const soloRiesgo = riesgoInactividad === "1" || riesgoInactividad === "true";
  const dia = fechaAR();
  // P1-87: sin este vuelco, un proceso frío con allowlist no lista los tenants de la DB.
  await listarYSincronizarTenantsControl();
  await sincronizarUsoDiarioDesdeContadores(dia);
  const tenantIds = [...control.tenants.keys()];
  const [suscripciones, telefonosDueno, telemetriaRetencion] = await Promise.all([
    leerSuscripcionesAdminBatch(),
    leerTelefonosDuenoBatch(),
    leerTelemetriaRetencionAdminBatch(tenantIds),
  ]);
  const ahora = new Date();
  let lista = [...control.tenants.values()].map((t) => {
    const uso = resumenUsoEnListadoTenants(t.id, t.plan, dia);
    const sub = suscripciones.get(t.id);
    const planId = planCatalogoDe(t.plan);
    const cupoEmpleados = cupoEmpleadosEfectivo(planId, sub?.cupoEmpleadosCustom ?? null);
    const empleadosActivos = contarEmpleadosActivos(t.id);
    const precioMensualArs =
      planId === "pro"
        ? (sub?.precioMensualArsCustom ?? null)
        : PRECIOS_MENSUALES_ARS[planId];
    return {
      id: t.id,
      nombre: t.nombreComercio,
      slug: t.slug,
      estado: t.estado,
      plan: t.plan,
      es_demo: t.esDemo,
      vencimiento: (t as { trialHasta?: string }).trialHasta ?? null,
      prueba_vencida:
        t.estado === "activo" &&
        esPruebaVencida({
          esDemo: t.esDemo,
          trialHasta: t.trialHasta,
          estadoCobro: sub?.estadoCobro ?? null,
          ahora,
        }),
      suspension_tipo: t.suspensionTipo ?? null,
      email_dueno_pendiente: emailPendienteDueno(t.id, t.ownerGoogleSub),
      aprovisionamiento: resumenAprovisionamiento(t.id, t.estado),
      uso_wa: uso.uso_wa,
      costo_alto: uso.costo_alto,
      usuarios: {
        ocupados: contarMiembrosActivos(t.id),
        limite: limiteUsuariosDe(planId, sub?.cupoEmpleadosCustom ?? null),
      },
      empleados: {
        activos: empleadosActivos,
        cupo: cupoEmpleados,
      },
      precio_mensual_ars: precioMensualArs,
      telefono_whatsapp_e164: telefonosDueno.get(t.id) ?? null,
      suscripcion: resumenSuscripcionTenant(t, sub, ahora),
      retencion: evaluarRetencionTenant({
        estado: t.estado,
        esDemo: t.esDemo,
        creadoEn: t.creadoEn,
        telemetria: telemetriaRetencion.get(t.id),
        ahora,
      }),
    };
  });
  if (estado) lista = lista.filter((t) => t.estado === estado);
  if (soloRiesgo) lista = lista.filter((t) => t.retencion.en_riesgo_inactividad);
  return Response.json({ tenants: lista });
};

// POST /api/admin/tenants — accion suspender|suspender_abuso|reactivar|reabrir|reintentar_provision
// con confirmo_id + motivo.
// P10-91: una cuenta cerrada (baja) solo vuelve con "reabrir", dentro de los
// 90 días del cierre; "reactivar" no la toca.
export const POST: APIRoute = async ({ request }) => {
  const admin = await exigirAdminMutante(request);
  if (admin instanceof Response) return admin;
  const body = await leerJson(request);
  if (body instanceof Response) return body;
  const parsed = z.object({ tenant_id: z.string().min(1), accion: z.enum(["suspender", "suspender_abuso", "reactivar", "reabrir", "reintentar_provision"]), confirmo_id: z.string().min(1), motivo: z.string().min(1).max(280) }).safeParse(body);
  if (!parsed.success) return Response.json({ error: "Datos inválidos." }, { status: 422 });
  const conf = exigirConfirmacion(body as Record<string, unknown>, parsed.data.tenant_id);
  if (conf instanceof Response) return conf;
  // P1-87: el id puede existir solo en la DB (proceso recién levantado). Un vuelco y se reintenta.
  let t = control.tenants.get(parsed.data.tenant_id);
  if (!t) {
    await listarYSincronizarTenantsControl();
    t = control.tenants.get(parsed.data.tenant_id);
  }
  if (!t) return Response.json({ error: "Tenant desconocido." }, { status: 404 });
  const adminSub = admin.googleSub;
  if (parsed.data.accion === "reabrir") {
    const r = await reabrirCuenta({ tenantId: t.id, adminSub, motivo: conf.motivo });
    if (!r.ok) {
      const msg =
        r.motivo === "vencida"
          ? "Pasaron los 90 días del cierre: la cuenta ya no se puede reabrir."
          : r.motivo === "no_cerrada"
            ? "La cuenta no está cerrada."
            : "No hay fecha de cierre registrada.";
      return Response.json({ error: msg }, { status: 409 });
    }
    auditar({ kind: "tenant_reabierto", tenantId: t.id }, adminSub, "panel");
    return Response.json({ tenant_id: t.id, estado: "activo" });
  }
  // P10-91: una cuenta cerrada (baja) solo vuelve con "reabrir"; el resto de
  // las acciones no la toca.
  if (t.estado === "baja") return Response.json({ error: "La cuenta está cerrada: usá reabrir." }, { status: 409 });
  // Suspender sigue la misma regla que Mora (gracia 14 días): una sola puerta.
  if (parsed.data.accion === "suspender") {
    return suspenderPorMora({ tenantId: t.id, motivo: conf.motivo, actorSub: adminSub });
  }
  // Abuso: inmediata, sin gracia; motivo y confirmación igual que mora.
  if (parsed.data.accion === "suspender_abuso") {
    return suspenderPorAbuso({ tenantId: t.id, motivo: conf.motivo, actorSub: adminSub });
  }
  if (parsed.data.accion === "reintentar_provision") {
    const r = await reintentarAprovisionamiento(t.id);
    auditar({ kind: "provision_reintentada", tenantId: t.id }, adminSub, "panel");
    return Response.json({ tenant_id: t.id, ...r }, { status: 200 });
  }
  if (t.estado === "activo") return Response.json({ error: "ya activo" }, { status: 409 });
  const de = t.estado;
  const tipoPrevio = t.suspensionTipo;
  t.estado = "activo";
  t.suspensionTipo = undefined;
  if (!(await guardarEstadoTenant(t.id, "activo"))) {
    t.estado = de;
    t.suspensionTipo = tipoPrevio;
    return Response.json({ error: "No se pudo guardar la reactivación. Probá de nuevo." }, { status: 503 });
  }
  adminStore.eventosVida.push({ id: crypto.randomUUID(), tenantId: t.id, deEstado: de, aEstado: t.estado, motivo: conf.motivo, actor: adminSub, idempotencyKey: crypto.randomUUID(), creadoEn: new Date().toISOString() });
  auditar({ kind: "tenant_reactivado", tenantId: t.id }, adminSub, "panel");
  return Response.json({ tenant_id: t.id, estado: t.estado });
};

function emailPendienteDueno(tenantId: string, ownerGoogleSub: string): string | null {
  const delPrefijo = emailDeOwnerPendiente(ownerGoogleSub);
  if (delPrefijo) return delPrefijo;
  for (const inv of control.invitations.values()) {
    if (inv.tenantId === tenantId && inv.rol === "dueno" && inv.estado === "pendiente") return inv.email;
  }
  return null;
}
