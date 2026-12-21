import type { APIRoute } from "astro";
import { z } from "zod";
import { control } from "../../lib/store.js";
import { leerVarEntorno } from "../../lib/env.js";
import { jsonError, membershipActiva, resolverSesion, type ContextoAuth } from "../../lib/control.js";
import { BaseNoDisponible } from "../../lib/server-db.js";
import {
  leerCatalogo,
  leerSuscripcionActiva,
  planIncluye,
  sumarCostoTecnicoTrialCentavos,
} from "../../lib/repos/planes.js";
import { TECHO_COSTO_TRIAL_USD_CENTAVOS } from "../../modules/planes/catalogo.js";
import { accesoSuperficie } from "../../lib/panel-upsell.js";
import { crearRegistroUsoIA } from "../../lib/repos/ia-uso.js";
import {
  crearRepoConversacionesIA,
  ventanaUltimosTurnos,
} from "../../lib/repos/ia-conversaciones.js";
import { estaActivoBetaIaPreciosAsync } from "../../lib/flags-tenant.js";
import { crearLecturasIA } from "../../lib/repos/ia-lecturas.js";
import { fechaAR, mesAR } from "../../lib/fecha-ar.js";
import { medidorAsistente } from "../../lib/plan-panel.js";
import type { RolMensajeIA } from "../../db/schema-ia.js";
import {
  CUPO_ASISTENTE_POR_DEFECTO,
  crearAsistente,
  type RespuestaAsistente,
} from "../../modules/ia/asistente.js";
import { cifrasDeHerramienta } from "../../modules/ia/cifras.js";
import { preguntasSugeridas } from "../../modules/ia/preguntas.js";
import { reporteDeHerramienta } from "../../modules/ia/reportes.js";
import { ProveedorLLMFake, crear_proveedor_llm_desde_env } from "../../modules/ia/proveedor.js";

export const prerender = false;

// IA-S4 (PRD-IA-01, ADR-0039/0044/0045): acceso al asistente desde /panel.
// El tenant y el rol salen de la sesión + membership activa, nunca del body.
// El plan se chequea antes de crear el proveedor: módulo apagado no llama al
// LLM ni registra uso.

function tenantDeSesion(ctx: ContextoAuth): string | null {
  if (ctx.tenantId && control.tenants.has(ctx.tenantId)) return ctx.tenantId;
  const activas = [...control.memberships.values()].filter(
    (m) => m.googleSub === ctx.googleSub && m.estado === "activo" && control.tenants.has(m.tenantId),
  );
  return activas.length === 1 ? activas[0]!.tenantId : null;
}

function explicacionFueraDePlan(planId: string | null): string {
  return planId === null
    ? "Sin plan activo, el asistente IA no está disponible."
    : "Tu plan no incluye el asistente IA.";
}

const bodySchema = z.object({
  pregunta: z
    .string()
    .trim()
    .min(1, "La pregunta no puede estar vacía.")
    .max(500, "La pregunta es demasiado larga."),
  conversacionId: z.string().uuid("conversacionId inválido.").optional(),
});

const uuidSchema = z.string().uuid();
const encoderSSE = new TextEncoder();

function formatearEventoSSE(evento: string, datos: unknown): Uint8Array {
  return encoderSSE.encode(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
}

async function medidorDeCupo(
  registro: ReturnType<typeof crearRegistroUsoIA>,
  tenantId: string,
  cupoDeclarado: number | null,
) {
  const uso = await registro.usoDelMes(tenantId, mesAR());
  const medidor = medidorAsistente({ usado: uso.consultas, cupoDeclarado, hoy: fechaAR() });
  return {
    usado: medidor.usado,
    cupo: medidor.cupo,
    restante: medidor.restante,
    agotado: medidor.agotado,
    reinicia_el: medidor.reinicia_el,
    explicacion: medidor.explicacion,
  };
}

async function construirSalidaAsistente(params: {
  respuesta: RespuestaAsistente;
  tenantId: string;
  userId: string;
  conversacionIdInput?: string | undefined;
  pregunta: string;
  repoConv: ReturnType<typeof crearRepoConversacionesIA>;
}): Promise<Record<string, unknown>> {
  const { respuesta, tenantId, userId, conversacionIdInput, pregunta, repoConv } = params;
  const salida: Record<string, unknown> = {
    texto: respuesta.texto,
    rechazada: respuesta.rechazada,
    ...(respuesta.herramienta ? { herramienta: respuesta.herramienta } : {}),
    ...(respuesta.motivo ? { motivo: respuesta.motivo } : {}),
  };
  if (respuesta.rechazada && !respuesta.motivo) salida["fueraDeCatalogo"] = true;
  let cifras: unknown;
  let reporte: unknown;
  if (!respuesta.rechazada && respuesta.herramienta && respuesta.datos !== undefined) {
    cifras = cifrasDeHerramienta(respuesta.herramienta, respuesta.datos);
    reporte = reporteDeHerramienta(respuesta.herramienta);
    salida["cifras"] = cifras;
    salida["reporte"] = reporte;
  }
  if (!respuesta.rechazada) {
    let conversacionId = conversacionIdInput;
    if (!conversacionId) {
      const nueva = await repoConv.crearConversacion({
        tenantId,
        userId,
        titulo: pregunta,
      });
      conversacionId = nueva.id;
    }
    await repoConv.agregarTurno({
      tenantId,
      userId,
      conversacionId,
      pregunta,
      respuesta: respuesta.texto,
      herramienta: respuesta.herramienta,
      cifras,
      reporte,
    });
    salida["conversacionId"] = conversacionId;
  }
  return salida;
}

export const GET: APIRoute = async ({ request }) => {
  const ctx = resolverSesion(request);
  if (!ctx) return jsonError("Iniciá sesión con Google para continuar.", 403);
  const tenantId = tenantDeSesion(ctx);
  if (!tenantId) return jsonError("No tenés permiso en este comercio.", 403);
  const membresia = membershipActiva(tenantId, ctx.googleSub);
  if (!membresia) {
    return jsonError("No tenés permiso en este comercio.", 403);
  }
  const url = new URL(request.url);
  const conversacionIdParam = url.searchParams.get("conversacionId");
  if (conversacionIdParam !== null && !uuidSchema.safeParse(conversacionIdParam).success) {
    return Response.json({ error: "conversacionId inválido." }, { status: 400 });
  }
  try {
    const inc = await planIncluye(tenantId, "asistente_ia");
    const preguntas = inc.incluida
      ? preguntasSugeridas(crearLecturasIA({ betaIaPrecios: await estaActivoBetaIaPreciosAsync(tenantId) }), membresia.rol)
      : [];
    // DASH-S9: el medidor del drawer sale de la misma fórmula que /panel/plan y
    // el bloqueo del POST, con el uso del mes en hora AR.
    let cupo: Record<string, unknown> | null = null;
    let conversaciones: Array<{ id: string; titulo: string; updatedAt: string }> = [];
    let conversacion: Record<string, unknown> | null = null;
    if (inc.incluida) {
      const uso = await crearRegistroUsoIA().usoDelMes(tenantId, mesAR());
      const medidor = medidorAsistente({ usado: uso.consultas, cupoDeclarado: inc.cupo, hoy: fechaAR() });
      cupo = {
        usado: medidor.usado,
        cupo: medidor.cupo,
        restante: medidor.restante,
        agotado: medidor.agotado,
        reinicia_el: medidor.reinicia_el,
        explicacion: medidor.explicacion,
      };
      const repoConv = crearRepoConversacionesIA();
      await repoConv.purgarExpiradas();
      if (conversacionIdParam !== null) {
        const encontrada = await repoConv.obtenerConversacion({
          tenantId,
          userId: ctx.googleSub,
          conversacionId: conversacionIdParam,
        });
        if (!encontrada) {
          return Response.json(
            { error: "Conversación no encontrada.", codigo: "conversacion_no_encontrada" },
            { status: 404 },
          );
        }
        conversacion = {
          id: encontrada.id,
          titulo: encontrada.titulo,
          updatedAt: encontrada.updatedAt.toISOString(),
          mensajes: encontrada.mensajes.map((m) => ({
            id: m.id,
            rol: m.rol,
            contenido: m.contenido,
            ...(m.herramienta ? { herramienta: m.herramienta } : {}),
            ...(m.cifras !== null && m.cifras !== undefined ? { cifras: m.cifras } : {}),
            ...(m.reporte !== null && m.reporte !== undefined ? { reporte: m.reporte } : {}),
            createdAt: m.createdAt.toISOString(),
          })),
        };
      }
      const lista = await repoConv.listarConversaciones({ tenantId, userId: ctx.googleSub });
      conversaciones = lista.map((c) => ({
        id: c.id,
        titulo: c.titulo,
        updatedAt: c.updatedAt.toISOString(),
      }));
    }
    // PLAN-S9: sin el módulo, el drawer abre la pantalla de upsell (plan actual
    // y qué hace) en vez de esconder el botón.
    const upsell = inc.incluida
      ? null
      : accesoSuperficie({
          superficie: "asistente",
          planId: inc.planId,
          rol: membresia.rol,
          catalogo: await leerCatalogo(),
        });
    return Response.json({
      incluido: inc.incluida,
      explicacion: inc.incluida ? "" : explicacionFueraDePlan(inc.planId),
      preguntas,
      ...(cupo === null ? {} : { cupo, conversaciones }),
      ...(conversacion === null ? {} : { conversacion }),
      ...(upsell?.tipo === "upsell" ? { upsell: upsell.pantalla } : {}),
    });
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};

export const POST: APIRoute = async ({ request }) => {
  const ctx = resolverSesion(request);
  if (!ctx) return jsonError("Iniciá sesión con Google para continuar.", 403);
  const tenantId = tenantDeSesion(ctx);
  if (!tenantId) return jsonError("No tenés permiso en este comercio.", 403);
  const membresia = membershipActiva(tenantId, ctx.googleSub);
  if (!membresia) return jsonError("No tenés permiso en este comercio.", 403);

  let cuerpo: unknown;
  try {
    cuerpo = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo no es JSON válido." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(cuerpo);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 },
    );
  }

  let inclusion;
  try {
    inclusion = await planIncluye(tenantId, "asistente_ia");
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
  if (!inclusion.incluida) {
    return Response.json(
      { error: explicacionFueraDePlan(inclusion.planId), codigo: "fuera_de_plan" },
      { status: 403 },
    );
  }

  let enPrueba = false;
  try {
    const activa = await leerSuscripcionActiva(tenantId);
    enPrueba = activa?.estadoCobro === "prueba";
    if (enPrueba) {
      const costoTrial = await sumarCostoTecnicoTrialCentavos(tenantId);
      if (costoTrial >= TECHO_COSTO_TRIAL_USD_CENTAVOS) {
        return Response.json(
          {
            error: "Llegaste al límite de uso incluido en tu prueba gratis. Suscribite desde Ajustes → Plan para seguir usando el asistente.",
            codigo: "sin_cupo",
          },
          { status: 403 },
        );
      }
    }
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }

  const cupo =
    typeof inclusion.cupo === "number" ? inclusion.cupo : CUPO_ASISTENTE_POR_DEFECTO;
  // Sin ASSISTANT_LLM_KEY el proveedor es el fake, que devuelve el prompt
  // crudo: en producción eso no se le muestra a nadie.
  const proveedor = crear_proveedor_llm_desde_env();
  const controlAppDev = leerVarEntorno("CONTROL_APP_DEV") === "1" && leerVarEntorno("NODE_ENV") !== "production";
  if (proveedor instanceof ProveedorLLMFake && !controlAppDev) {
    return Response.json(
      { error: "El asistente IA todavía no está configurado.", codigo: "asistente_no_configurado" },
      { status: 503 },
    );
  }
  const repoConv = crearRepoConversacionesIA();
  let historial: Array<{ rol: RolMensajeIA; contenido: string }> | undefined;
  if (parsed.data.conversacionId) {
    let existente;
    try {
      existente = await repoConv.obtenerConversacion({
        tenantId,
        userId: ctx.googleSub,
        conversacionId: parsed.data.conversacionId,
      });
    } catch (e) {
      if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
      throw e;
    }
    if (!existente) {
      return Response.json(
        { error: "Conversación no encontrada.", codigo: "conversacion_no_encontrada" },
        { status: 404 },
      );
    }
    historial = ventanaUltimosTurnos(existente.mensajes).map((m) => ({
      rol: m.rol,
      contenido: m.contenido,
    }));
  }

  const registro = crearRegistroUsoIA();
  const asistente = crearAsistente({
    proveedor,
    registro,
    lecturas: crearLecturasIA({ betaIaPrecios: await estaActivoBetaIaPreciosAsync(tenantId) }),
    cupoConsultasPorMes: cupo,
    canal: "panel",
    enPrueba,
  });
  const quiereStream = request.headers.get("accept")?.includes("text/event-stream") ?? false;
  if (quiereStream) {
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const ev of asistente.preguntarStream(
            { tenantId, rol: membresia.rol },
            parsed.data.pregunta,
            historial ? { historial } : undefined,
          )) {
            if (ev.tipo === "herramienta") {
              controller.enqueue(
                formatearEventoSSE("herramienta", {
                  herramienta: ev.herramienta,
                  mensaje: ev.mensaje,
                }),
              );
              continue;
            }
            if (ev.tipo === "delta") {
              controller.enqueue(formatearEventoSSE("delta", { texto: ev.texto }));
              continue;
            }
            const { respuesta } = ev;
            if (respuesta.motivo === "sin_cupo") {
              const cupoActual = await medidorDeCupo(registro, tenantId, inclusion.cupo);
              const explicacion = cupoActual.explicacion || respuesta.texto;
              controller.enqueue(
                formatearEventoSSE("error", {
                  codigo: "sin_cupo",
                  error: explicacion,
                  reinicia_el: cupoActual.reinicia_el,
                  reintentable: false,
                }),
              );
              continue;
            }
            if (respuesta.motivo === "timeout_proveedor" || respuesta.motivo === "error_proveedor") {
              controller.enqueue(
                formatearEventoSSE("error", {
                  codigo: respuesta.motivo,
                  error: respuesta.texto,
                  reintentable: true,
                }),
              );
              continue;
            }
            const salida = await construirSalidaAsistente({
              respuesta,
              tenantId,
              userId: ctx.googleSub,
              conversacionIdInput: parsed.data.conversacionId,
              pregunta: parsed.data.pregunta,
              repoConv,
            });
            const cupoActual = await medidorDeCupo(registro, tenantId, inclusion.cupo);
            controller.enqueue(formatearEventoSSE("fin", { ...salida, cupo: cupoActual }));
          }
        } catch (err) {
          console.error("[api/asistente] error en stream SSE", err);
          const codigo = err instanceof BaseNoDisponible ? "base_no_disponible" : "error_servidor";
          controller.enqueue(
            formatearEventoSSE("error", {
              codigo,
              error: "No pude completar la consulta. Probá de nuevo en unos segundos.",
              reintentable: true,
            }),
          );
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      },
    });
  }

  const respuesta = await asistente.preguntar(
    { tenantId, rol: membresia.rol },
    parsed.data.pregunta,
    historial ? { historial } : undefined,
  );
  if (respuesta.motivo === "sin_cupo") {
    const medidor = await medidorDeCupo(registro, tenantId, inclusion.cupo);
    const explicacion = medidor.explicacion || respuesta.texto;
    return Response.json(
      {
        codigo: "sin_cupo",
        error: explicacion,
        texto: explicacion,
        reinicia_el: medidor.reinicia_el,
      },
      { status: 429 },
    );
  }
  const STATUS_ERROR_PROVEEDOR: Record<"timeout_proveedor" | "error_proveedor", number> = {
    timeout_proveedor: 504,
    error_proveedor: 503,
  };
  if (respuesta.motivo === "timeout_proveedor" || respuesta.motivo === "error_proveedor") {
    return Response.json(
      {
        codigo: respuesta.motivo,
        reintentable: true,
        error: respuesta.texto,
        texto: respuesta.texto,
      },
      { status: STATUS_ERROR_PROVEEDOR[respuesta.motivo] },
    );
  }
  try {
    const salida = await construirSalidaAsistente({
      respuesta,
      tenantId,
      userId: ctx.googleSub,
      conversacionIdInput: parsed.data.conversacionId,
      pregunta: parsed.data.pregunta,
      repoConv,
    });
    return Response.json(salida);
  } catch (e) {
    if (e instanceof BaseNoDisponible) return Response.json({ error: "base_no_disponible" }, { status: 503 });
    throw e;
  }
};
