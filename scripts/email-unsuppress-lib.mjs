// NE13-UNSUPPRESS: helpers del CLI que levanta una supresión de email.
import { createHash } from "node:crypto";
import { sslPostgresDesdeUrl } from "./db-migrate-lib.mjs";

// Debe coincidir con hash_email de src/modules/email/entregabilidad.ts.
export function hashEmail(email) {
  return createHash("sha256").update(email.trim().toLowerCase(), "utf8").digest("hex");
}

export function parsearArgs(argv) {
  let tenantId = null;
  const posicionales = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (arg === "--tenant" || arg === "--tenant-id") {
      const valor = argv[++i];
      if (!valor) return { ok: false, error: "falta_tenant" };
      tenantId = valor;
      continue;
    }
    if (arg.startsWith("--")) return { ok: false, error: `opcion_desconocida:${arg}` };
    posicionales.push(arg);
  }
  const email = (posicionales[0] ?? "").trim();
  if (!email || posicionales.length > 1) return { ok: false, error: "email_invalido" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "email_invalido" };
  return { ok: true, email, tenantId };
}

export function resolverUrl(env, tenantId) {
  const clave = tenantId ? `TENANT_DATABASE_URL_${tenantId}` : "TENANT_DATABASE_URL";
  const url = env[clave];
  if (!url) throw new Error(`Falta ${clave}`);
  return url;
}

export function formatearResultado({ removidas }) {
  return { ok: true, accion: removidas > 0 ? "levantada" : "no_existia" };
}

export async function levantarSupresion({ url, email }) {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { max: 1, ssl: sslPostgresDesdeUrl(url) });
  try {
    const filas = await sql`
      delete from email_suppressions
      where email_hash = ${hashEmail(email)}
      returning email_hash
    `;
    return { removidas: filas.length };
  } finally {
    await sql.end({ timeout: 5 });
  }
}
