import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../lib/env.js";
import { fechaAR } from "../../lib/fecha-ar.js";
import {
  CLAVE_LLM_LANDING,
  ENLACE_FORMULARIO,
  TEXTO_RAFAGA,
  crearProveedorLandingDesdeEnv,
  linkDerivacionWhatsApp,
  manejarMensajeLanding,
  registrarRafaga,
} from "../../modules/landing/chat.js";

export const prerender = false;

const MAX_BYTES_PAYLOAD = 4096;
const MAX_LARGO_MENSAJE = 500;
const MAX_LARGO_SESION_ID = 64;
const PATRON_SESION_ID = /^[a-zA-Z0-9_-]+$/;

function ipDe(request: Request, clientAddress: string | undefined): string {
  const vercel = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercel) return vercel;
  const confiarProxy = leerVarEntorno("TRUST_PROXY") === "1";
  if (clientAddress && !confiarProxy) return clientAddress.trim() || "anon";
  if (confiarProxy) {
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
    const reenviadas = request.headers
      .get("x-forwarded-for")
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (reenviadas && reenviadas.length > 0) {
      return reenviadas[reenviadas.length - 1] ?? "anon";
    }
  }
  return clientAddress?.trim() || "anon";
}

async function leerTextoConLimite(
  request: Request,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly texto: string } | { readonly ok: false; readonly motivo: "grande" | "lectura" }> {
  const stream = request.body;
  if (!stream) {
    return { ok: true, texto: "" };
  }
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let texto = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        reader.cancel().catch((err) => {
          console.warn("[landing-chat] error cancelando stream", err instanceof Error ? err.name : "Error");
        });
        return { ok: false, motivo: "grande" };
      }
      texto += decoder.decode(value, { stream: true });
    }
    texto += decoder.decode();
    return { ok: true, texto };
  } catch (error) {
    console.warn("[landing-chat] error leyendo cuerpo", error instanceof Error ? error.name : "Error");
    return { ok: false, motivo: "lectura" };
  } finally {
    reader.releaseLock();
  }
}

// POST /api/landing-chat — LP4-S2/S4/S5: chat público aislado, sin DB ni store,
// sin function calling, con cupo de 20 mensajes por IP/sesión por día.
export const POST: APIRoute = async ({ request, clientAddress }) => {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_BYTES_PAYLOAD) {
      return Response.json({ error: "payload demasiado grande" }, { status: 413 });
    }
  }

  const lectura = await leerTextoConLimite(request, MAX_BYTES_PAYLOAD);
  if (!lectura.ok) {
    return Response.json(
      { error: lectura.motivo === "grande" ? "payload demasiado grande" : "cuerpo inválido" },
      { status: lectura.motivo === "grande" ? 413 : 400 },
    );
  }

  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(lectura.texto);
  } catch (error) {
    console.warn("[landing-chat] cuerpo JSON inválido", error instanceof Error ? error.name : "Error");
    return Response.json({ error: "cuerpo inválido" }, { status: 400 });
  }

  const mensaje =
    typeof cuerpo === "object" && cuerpo !== null ? (cuerpo as { mensaje?: unknown }).mensaje : undefined;
  const sesionId =
    typeof cuerpo === "object" && cuerpo !== null ? (cuerpo as { sesionId?: unknown }).sesionId : undefined;

  if (typeof mensaje !== "string" || mensaje.trim().length === 0) {
    return Response.json({ error: "mensaje requerido" }, { status: 400 });
  }
  const mensajeLimpio = mensaje.trim();
  if (mensajeLimpio.length > MAX_LARGO_MENSAJE) {
    return Response.json({ error: "mensaje demasiado largo" }, { status: 400 });
  }
  if (sesionId !== undefined && sesionId !== null && sesionId !== "") {
    if (
      typeof sesionId !== "string" ||
      sesionId.length > MAX_LARGO_SESION_ID ||
      !PATRON_SESION_ID.test(sesionId)
    ) {
      return Response.json({ error: "sesionId inválido" }, { status: 400 });
    }
  }

  const ip = ipDe(request, clientAddress);
  const rafaga = registrarRafaga(ip);
  if (!rafaga.permitido) {
    return Response.json(
      {
        texto: TEXTO_RAFAGA,
        deriva: true,
        whatsapp: linkDerivacionWhatsApp(),
        formulario: ENLACE_FORMULARIO,
        porCupo: true,
      },
      { status: 429, headers: { "retry-after": "60" } },
    );
  }

  void (CLAVE_LLM_LANDING satisfies "LANDING_LLM_KEY");
  const proveedor = crearProveedorLandingDesdeEnv();
  const claveUso = `${ip}:${fechaAR()}`;
  const respuesta = await manejarMensajeLanding({ mensaje: mensajeLimpio, claveUso, proveedor });
  return Response.json(
    {
      texto: respuesta.texto,
      deriva: respuesta.deriva,
      whatsapp: respuesta.whatsapp ?? null,
      formulario: respuesta.formulario ?? null,
      porCupo: respuesta.porCupo,
    },
    { status: respuesta.porCupo ? 429 : 200 },
  );
};
