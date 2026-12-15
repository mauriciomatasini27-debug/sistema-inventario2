import type { APIRoute } from "astro";
import { cookieBorrarSesion, extraerSesionDeCookie, sha256Hex } from "../../../modules/auth/sesiones.js";
import { control } from "../../../lib/store.js";
import { revocarSesionDb } from "../../../lib/control-db.js";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const idPlano = extraerSesionDeCookie(request.headers.get("cookie"));
  if (idPlano) {
    const idHash = sha256Hex(idPlano);
    const s = control.sessions.get(idHash);
    if (s && !s.revocadaAt) {
      s.revocadaAt = new Date().toISOString();
      s.motivo = "logout";
      control.events.push({ tenantId: s.tenantId, tipo: "logout", actor: s.googleSub });
    }
    await revocarSesionDb(idHash, "logout");
  }
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Set-Cookie": cookieBorrarSesion(),
    },
  });
};
