import type { APIRoute } from "astro";
import { z } from "zod";
import {
  aplicarOverrideManualSuscripcion,
  leerEnPruebaAdmin,
  registrarPreapprovalAdmin,
  tieneSuscripcionMercadopagoActiva,
} from "../../../../lib/admin-db.js";
import { persistirPlanTenant, listarYSincronizarTenantsControl } from "../../../../lib/control-db.js";
import { contarEmpleadosActivos, contarMiembrosActivos } from "../../../../lib/control.js";
import { control } from "../../../../lib/store.js";
import { leerVarEntorno } from "../../../../lib/env.js";
import {
  esPlanAdmin,
  limiteUsuariosDe,
  planCatalogoDe,
} from "../../../../modules/tenants/planes-admin.js";
import { cupoEmpleadosEfectivo } from "../../../../modules/planes/catalogo.js";
import { crearPreaprobacionSuscripcionMp } from "../../../../modules/planes/proveedor.js";
import { auditar, exigirAdminMutante, leerJson } from "../_guard.js";

export const prerender = false;

// P10-109 [tenant]: cambia el plan del comercio (basico, plus o pro a medida).
export const POST: APIRoute = async ({ request }) => {
  const admin = await exigirAdminMutante(request);
  if (admin instanceof Response) return admin;
  const body = await leerJson(request);
  if (body instanceof Response) return body;
  const parsed = z
    .object({
      tenant_id: z.string().min(1),
      plan: z.string().min(1),
      motivo: z.string().max(280).optional(),
      precio_mensual_ars_custom: z.number().int().positive().nullable().optional(),
      cupo_empleados_custom: z.number().int().min(0).nullable().optional(),
      origen: z.enum(["manual", "mercadopago"]).optional(),
    })
    .safeParse(body);
  if (!parsed.success) return Response.json({ error: "Datos inválidos." }, { status: 422 });
  if (!esPlanAdmin(parsed.data.plan)) {
    return Response.json({ error: "El plan es inválido. Usá basico, plus o pro." }, { status: 422 });
  }
  const plan = planCatalogoDe(parsed.data.plan);
  const origen = parsed.data.origen ?? "manual";
  const precioCustom = plan === "pro" ? (parsed.data.precio_mensual_ars_custom ?? null) : null;
  const cupoCustom = plan === "pro" ? (parsed.data.cupo_empleados_custom ?? null) : null;

  if (plan === "pro" && origen === "mercadopago" && (!precioCustom || precioCustom <= 0)) {
    return Response.json(
      { error: "Para cobrar Plan Pro por Mercado Pago indicá el precio mensual acordado en Pesos argentinos." },
      { status: 422 },
    );
  }

  let t = control.tenants.get(parsed.data.tenant_id);
  if (!t) {
    await listarYSincronizarTenantsControl();
    t = control.tenants.get(parsed.data.tenant_id);
  }
  if (!t) return Response.json({ error: "Tenant desconocido." }, { status: 404 });

  const ocupados = contarMiembrosActivos(t.id);
  const empleadosActivos = contarEmpleadosActivos(t.id);
  const limiteNuevo = limiteUsuariosDe(plan, cupoCustom);
  const cupoEmpleadosNuevo = cupoEmpleadosEfectivo(plan, cupoCustom);
  const usuarios = {
    ocupados,
    limite_anterior: limiteUsuariosDe(t.plan),
    limite_nuevo: limiteNuevo,
  };
  const excede_cupo = cupoEmpleadosNuevo !== null && empleadosActivos > cupoEmpleadosNuevo;

  const tieneConfigCustom = plan === "pro" && (precioCustom !== null || cupoCustom !== null || origen === "mercadopago");
  const estabaEnPrueba = await leerEnPruebaAdmin(t.id);
  if (
    planCatalogoDe(t.plan) === plan &&
    !tieneConfigCustom &&
    !(await tieneSuscripcionMercadopagoActiva(t.id)) &&
    !estabaEnPrueba
  ) {
    return Response.json({ tenant_id: t.id, plan, ya: true, usuarios, excede_cupo }, { status: 200 });
  }

  let mpInitPoint: string | null = null;
  let mpPreapprovalId: string | null = null;
  if (plan === "pro" && origen === "mercadopago" && precioCustom) {
    const baseUrl = new URL(request.url).origin;
    const ownerUser = t.ownerGoogleSub ? control.users.get(t.ownerGoogleSub) : undefined;
    const mp = await crearPreaprobacionSuscripcionMp({
      tenantId: t.id,
      planId: "pro",
      montoArs: precioCustom,
      payerEmail: ownerUser?.email ?? "dueno@comercio.local",
      backUrl: `${baseUrl}/panel/ajustes?seccion=plan`,
    });
    if (!mp.ok) {
      return Response.json(
        { error: "No se pudo generar el link de Mercado Pago para Plan Pro. Verificá las credenciales o usá cobro Manual." },
        { status: 502 },
      );
    }
    mpInitPoint = mp.initPoint;
    mpPreapprovalId = mp.preapprovalId;
    registrarPreapprovalAdmin(mp.preapprovalId, t.id, "pro");
  }

  const de = t.plan;
  t.plan = plan;
  const persistio = await persistirPlanTenant(t.id, plan);
  if (!persistio && leerVarEntorno("CONTROL_DATABASE_URL")) {
    t.plan = de;
    return Response.json({ error: "No se pudo guardar el plan. Probá de nuevo." }, { status: 503 });
  }
  let teniaMercadopagoActivo = false;
  try {
    const resSub = await aplicarOverrideManualSuscripcion(t.id, plan, {
      precioMensualArsCustom: precioCustom,
      cupoEmpleadosCustom: cupoCustom,
      origen,
      ...(mpPreapprovalId !== null ? { proveedorRef: mpPreapprovalId } : {}),
      mpInitPointPendiente: mpInitPoint,
    });
    teniaMercadopagoActivo = resSub.teniaMercadopagoActivo;
  } catch (e) {
    console.warn("no se pudo sincronizar la suscripción al cambiar el plan", e instanceof Error ? e.message : e);
    if (estabaEnPrueba && leerVarEntorno("CONTROL_DATABASE_URL")) {
      t.plan = de;
      return Response.json({ error: "No se pudo activar el abono en la suscripción. Probá de nuevo." }, { status: 503 });
    }
  }

  const motivo = parsed.data.motivo?.trim();
  auditar(
    motivo
      ? {
          kind: "cambio_plan",
          tenantId: t.id,
          de,
          a: plan,
          origen,
          tenia_mercadopago_activo: teniaMercadopagoActivo,
          motivo,
        }
      : {
          kind: "cambio_plan",
          tenantId: t.id,
          de,
          a: plan,
          origen,
          tenia_mercadopago_activo: teniaMercadopagoActivo,
        },
    admin.googleSub,
    "panel",
  );
  return Response.json(
    {
      tenant_id: t.id,
      plan,
      de,
      origen,
      precio_mensual_ars_custom: precioCustom,
      cupo_empleados_custom: cupoCustom,
      mp_init_point: mpInitPoint,
      tenia_mercadopago_activo: teniaMercadopagoActivo,
      usuarios,
      empleados: { activos: empleadosActivos, cupo: cupoEmpleadosNuevo },
      excede_cupo,
    },
    { status: 200 },
  );
};
