import type { APIRoute } from "astro";
import { control } from "../../../lib/store.js";
import { jsonError, resolverSesion } from "../../../lib/control.js";
import {
  persistirAuthEvent,
  persistirSesion,
  asegurarAltaPendiente,
  buscarAltasPorDueno,
  listarIdsTenantsControl,
} from "../../../lib/control-db.js";
import { registrarCodigoVincular } from "../../../lib/rehidratar-whatsapp.js";
import { reclamarIdBaseLibre } from "../../../lib/db.js";
import { leerVarEntorno } from "../../../lib/env.js";
import { altaAutoservicioSchema } from "../../../lib/validation.js";
import { ejecutarAprovisionamiento } from "../../../jobs/aprovisionar.js";
import {
  decidirAlta,
  nombreDatabase,
  slugDeNombre,
} from "../../../modules/tenants/aprovisionar.js";
import { generar_codigo_vincular, normalizar_ar, VINCULAR_TTL_MIN } from "../../../modules/whatsapp/vincular.js";
import { aplicarDefaultsModulosBot } from "../../../lib/repos/bot-modulos.js";
import { sembrarUbicacionesRubro } from "../../../lib/repos/catalogo.js";
import { registrarSiembraUbicaciones } from "../../../lib/repos/siembra-ubicaciones.js";
import { VERSION_PLANTILLAS_RUBRO } from "../../../modules/onboarding/plantillas-rubro.js";
import {
  EVENTO_UBICACIONES_SEMBRADAS,
  EVENTO_UBICACIONES_SEMBRADAS_ERROR,
  ORIGEN_PLANTILLA_RUBRO,
} from "../../../modules/onboarding/ubicaciones-rubro.js";
import { sha256Hex } from "../../../modules/auth/sesiones.js";
import { crearProveedorCobro } from "../../../lib/repos/planes.js";
import { guardarOptIn } from "../../../lib/repos/alerta-prefs.js";
import { actualizarProspectoBot, registrarOActualizarProspecto } from "../../../lib/repos/prospectos.js";
import { leerAtribucionDeCookieHeader } from "../../../modules/ventas/atribucion-web.js";
import { conTenant } from "../../../lib/tenant-mode.js";
import { notificarNuevoDueno as notificarNuevoDuenoDefault } from "../../../lib/notificador-operador.js";
import { esAdminAllowlist, leerAllowlist } from "../../../modules/admin/guard.js";

export const prerender = false;

function respuestaConflictoAlta(tenantId: string, estadoExistente: string | undefined): Response {
  const esBaja = estadoExistente === "baja";
  return Response.json(
    {
      error: esBaja
        ? "Tu comercio anterior está cerrado. Si querés reabrirlo dentro de los 90 días, escribinos a soporte."
        : "Ya tenés un comercio en este usuario.",
      tenant_id: tenantId,
      ...(estadoExistente ? { estado_comercio: estadoExistente } : {}),
    },
    { status: 409 },
  );
}

export interface DepsPostAlta {
  readonly notificarNuevoDueno?: typeof notificarNuevoDuenoDefault | undefined;
}

// POST /api/onboarding/alta — alta autoservicio ON1. El dueño sesionado crea
// su comercio sin superadmin: nombre, rubro y WhatsApp. Idempotente por
// request_key: el doble envío devuelve el tenant existente con 409.
// Delega en el runner durable con espejo en memoria y 409 también en frío.
export function crearPostAlta(deps?: DepsPostAlta): APIRoute {
  const notificar = deps?.notificarNuevoDueno ?? notificarNuevoDuenoDefault;
  return async ({ request }) => {
  const ctx = resolverSesion(request);
  if (!ctx) return jsonError("Iniciá sesión con Google para continuar.", 403);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("El cuerpo no es JSON válido.", 422);
  }
  const parsed = altaAutoservicioSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 422 });
  }
  const b = parsed.data;
  const atribucion = leerAtribucionDeCookieHeader(request.headers.get("cookie"));
  const esOperador = esAdminAllowlist(ctx.googleSub, leerAllowlist());
  const requestKey =
    b.request_key ??
    request.headers.get("Idempotency-Key") ??
    (esOperador ? crypto.randomUUID() : `${ctx.googleSub}:${b.nombre_comercio}`);

  const existentes = [...control.tenants.values()].map((t) => ({
    tenantId: t.id,
    ownerGoogleSub: t.ownerGoogleSub,
    nombreComercio: t.nombreComercio,
    requestKey: t.requestKey,
    estado: t.estado,
  }));
  const planInicial = b.plan === "plus" ? "plus" : "basico";
  const decision = decidirAlta({
    solicitud: { ownerGoogleSub: ctx.googleSub, nombreComercio: b.nombre_comercio, plan: planInicial, requestKey },
    existentes,
    permitirMultiplesPorDueno: esOperador,
  });
  if (decision.accion === "reusar") {
    return respuestaConflictoAlta(decision.tenantId, decision.estadoExistente);
  }
  if (leerVarEntorno("CONTROL_DATABASE_URL")) {
    const frias = await buscarAltasPorDueno(ctx.googleSub);
    const fria = decidirAlta({
      solicitud: { ownerGoogleSub: ctx.googleSub, nombreComercio: b.nombre_comercio, plan: planInicial, requestKey },
      existentes: frias,
      permitirMultiplesPorDueno: esOperador,
    });
    if (fria.accion === "reusar") {
      return respuestaConflictoAlta(fria.tenantId, fria.estadoExistente);
    }
  }

  let numero: string | null = null;
  if (b.numero.trim()) {
    numero = normalizar_ar(b.numero);
    if (!numero) {
      return Response.json(
        { error: { formErrors: [], fieldErrors: { numero: ["El número no es un celular argentino válido."] } } },
        { status: 422 },
      );
    }
  }

  // P1-68: en multi el id es el sufijo de TENANT_DATABASE_URL_<id> ya cargado.
  // Sin cupo no creamos tenant ni marcamos el catálogo como lista.
  let id: string;
  // P1-68: leer TENANT_MODE directo (ARQ-S4 no suma el helper del modo).
  if (leerVarEntorno("TENANT_MODE") === "multi") {
    const ocupados = new Set(control.tenants.keys());
    for (const tid of await listarIdsTenantsControl()) ocupados.add(tid);
    const libre = reclamarIdBaseLibre(ocupados);
    if (!libre) {
      return Response.json(
        {
          error: "No hay base de comercio libre. Cargá TENANT_DATABASE_URL_<id> y redeploy.",
          codigo: "sin_base_libre",
        },
        { status: 503 },
      );
    }
    id = libre;
  } else {
    id = crypto.randomUUID();
  }
  let slug = slugDeNombre(b.nombre_comercio);
  if (esOperador || [...control.tenants.values()].some((t) => t.slug === slug)) slug = `${slug}-${id.slice(0, 8)}`;
  const database = nombreDatabase(id);
  control.tenants.set(id, {
    id,
    nombreComercio: b.nombre_comercio.trim(),
    slug,
    estado: "aprovisionando",
    plan: planInicial,
    moneda: "ARS",
    ownerGoogleSub: ctx.googleSub,
    esDemo: false,
    rubro: b.rubro,
    requestKey,
    ...(atribucion ? { atribucion } : {}),
  });
  control.databases.set(id, { tenantId: id, database, estado: "pendiente" });
  const jobId = crypto.randomUUID();
  control.jobs.set(jobId, { id: jobId, tenantId: id, estado: "pendiente", intentos: 0 });
  await asegurarAltaPendiente({
    id,
    nombreComercio: b.nombre_comercio.trim(),
    slug,
    plan: planInicial,
    moneda: "ARS",
    ownerGoogleSub: ctx.googleSub,
    esDemo: false,
    rubro: b.rubro,
    requestKey,
    database,
    jobId,
    ...(atribucion ? { atribucion } : {}),
  });

  const corrido = await ejecutarAprovisionamiento(jobId);
  // Crea la suscripción inicial en estado de prueba con el plan elegido activo
  // para que planIncluye() habilite sus features durante los 14 días.
  try {
    await conTenant(id, () =>
      crearProveedorCobro().crearSuscripcion({
        tenantId: id,
        planId: planInicial,
        origen: "manual",
        estadoCobro: "prueba",
      }),
    );
  } catch (e) {
    control.events.push({
      tenantId: id,
      tipo: "alta_suscripcion_prueba_error",
      actor: "sistema",
      creadoEn: new Date().toISOString(),
      detalle: { plan: planInicial, error: e instanceof Error ? e.message : String(e) },
    });
  }
  // BOT-S1: al terminar el alta se activan los módulos del bot del rubro.
  // En multi sin base alcanzable no tumba el alta de control (mismo criterio
  // que la siembra de ubicaciones).
  try {
    await aplicarDefaultsModulosBot(id, b.rubro);
  } catch (e) {
    control.events.push({
      tenantId: id,
      tipo: "alta_bot_modulos_error",
      actor: "sistema",
      creadoEn: new Date().toISOString(),
      detalle: { rubro: b.rubro, error: e instanceof Error ? e.message : String(e) },
    });
  }
  try {
    const sembrado = await sembrarUbicacionesRubro(id, b.rubro);
    control.events.push({
      tenantId: id,
      tipo: EVENTO_UBICACIONES_SEMBRADAS,
      actor: "sistema",
      creadoEn: new Date().toISOString(),
      detalle: {
        origen: ORIGEN_PLANTILLA_RUBRO,
        rubro: b.rubro,
        version: VERSION_PLANTILLAS_RUBRO,
        cantidad: sembrado.creadas.length,
      },
    });
    await registrarSiembraUbicaciones(id, {
      rubro: b.rubro,
      version: VERSION_PLANTILLAS_RUBRO,
      cantidad: sembrado.creadas.length,
    });
  } catch (e) {
    control.events.push({
      tenantId: id,
      tipo: EVENTO_UBICACIONES_SEMBRADAS_ERROR,
      actor: "sistema",
      creadoEn: new Date().toISOString(),
      detalle: {
        origen: ORIGEN_PLANTILLA_RUBRO,
        rubro: b.rubro,
        version: VERSION_PLANTILLAS_RUBRO,
        error: e instanceof Error ? e.message : String(e),
      },
    });
  }
  control.events.push({
    tenantId: id,
    tipo: "alta_formulario_completo",
    actor: ctx.googleSub,
    detalle: { rubro: b.rubro, ...(atribucion ? { atribucion } : {}) },
  });
  if (atribucion && numero) {
    await registrarOActualizarProspecto({ telefonoE164: numero, atribucion });
    await actualizarProspectoBot({
      telefonoE164: numero,
      patch: {
        tenantId: id,
        nombre: b.nombre_comercio.trim(),
        rubro: b.rubro,
        email: control.users.get(ctx.googleSub)?.email ?? null,
        estado: "convertido",
      },
    });
  }
  void persistirAuthEvent({
    tenantId: id,
    tipo: "alta_comercio",
    actor: ctx.googleSub,
    ...(atribucion ? { detalle: { atribucion } } : {}),
  });

  // P1-68: el login dejó tenantId null; el panel y el gate multi leen la sesión.
  ctx.sesion.tenantId = id;
  void persistirSesion({
    idHash: ctx.sesion.idHash,
    googleSub: ctx.sesion.googleSub,
    tenantId: id,
    expiraAt: ctx.sesion.expiraAt,
    expiraAbsoluta: ctx.sesion.expiraAbsoluta,
    lastSeenAt: ctx.sesion.lastSeenAt,
    reauthAt: ctx.sesion.reauthAt,
  });

  let vincular: { codigo: string; expira_en_min: number } | null = null;
  if (numero) {
    const codigo = generar_codigo_vincular();
    const ahoraMs = Date.now();
    await registrarCodigoVincular({
      numeroE164: numero,
      codigoHash: sha256Hex(codigo),
      expiraEnMs: ahoraMs + VINCULAR_TTL_MIN * 60_000,
      tenantId: id,
      googleSub: ctx.googleSub,
    });
    vincular = { codigo, expira_en_min: VINCULAR_TTL_MIN };
    if (b.opt_in) {
      try {
        await conTenant(id, () =>
          guardarOptIn({
            tenantId: id,
            googleSub: ctx.googleSub,
            alta: true,
            ahoraMs,
            optInTexto: "alta_web_checkbox",
          }),
        );
      } catch (error) {
        console.warn("[onboarding-alta] no se pudo persistir opt_in inicial", {
          tenantId: id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const baseWeb = (leerVarEntorno("PUBLIC_APP_URL") || new URL(request.url).origin).replace(/\/+$/, "");
  try {
    await notificar({
      tenantId: id,
      nombreComercio: b.nombre_comercio.trim(),
      emailDueno: control.users.get(ctx.googleSub)?.email ?? "",
      rubro: b.rubro,
      fechaIso: new Date().toISOString(),
      adminUrl: `${baseWeb}/admin`,
    });
  } catch (error) {
    console.warn("[onboarding-alta] error notificando al operador", {
      tenantId: id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return Response.json({ tenant_id: id, database, estado: corrido.estado, numero, vincular }, { status: 201 });
  };
}

export const POST: APIRoute = crearPostAlta();
