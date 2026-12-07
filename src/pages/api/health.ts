import type { APIRoute } from "astro";
import { leerVarEntorno } from "../../lib/env.js";
import { clasificarPoolerDb, idsConBasePropia } from "../../lib/db.js";

export const prerender = false;

// GET /api/health — SYNC-S3 (OF5): ping para el indicador verde/ámbar.
// Nunca usa navigator.onLine; el cliente pinge acá y combina con pendientes.
// Flags env (solo presencia, sin valores): diagnostican deploy Vercel sin
// filtrar secretos. Quitar cuando Production lea las vars.
export const GET: APIRoute = async () => {
  const tieneGoogleId = Boolean(leerVarEntorno("GOOGLE_LOGIN_CLIENT_ID"));
  const tieneGoogleSecret = Boolean(leerVarEntorno("GOOGLE_LOGIN_CLIENT_SECRET"));
  const tieneGoogleRedirect = Boolean(leerVarEntorno("GOOGLE_LOGIN_REDIRECT"));
  const tieneGoogle = tieneGoogleId && tieneGoogleSecret && tieneGoogleRedirect;
  // P1-68: en multi no hay TENANT_DATABASE_URL compartida; basta control +
  // al menos una TENANT_DATABASE_URL_<id>. Env directo para no tocar el trinquete.
  const multi = leerVarEntorno("TENANT_MODE") === "multi";
  const urlControl = leerVarEntorno("CONTROL_DATABASE_URL");
  const urlTenant = leerVarEntorno("TENANT_DATABASE_URL");
  const tieneDb = Boolean(
    urlControl && (multi ? idsConBasePropia().length > 0 : urlTenant),
  );
  const dbPooler = clasificarPoolerDb(urlTenant || urlControl);
  const tieneJobs = Boolean(leerVarEntorno("JOBS_SECRET"));
  return Response.json(
    {
      ok: true,
      ahora: new Date().toISOString(),
      tieneGoogle,
      tieneGoogleId,
      tieneGoogleSecret,
      tieneGoogleRedirect,
      tieneDb,
      dbPooler,
      tieneJobs,
    },
    { status: 200 },
  );
};
