#!/usr/bin/env node
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";

const baseUrl = process.env.TENANT_DATABASE_URL || process.env.CONTROL_DATABASE_URL || "";
if (!baseUrl) {
  console.error("smoke-pooler-6543: falta TENANT_DATABASE_URL (cargá .env con node --env-file=.env).");
  process.exit(2);
}

const isLocal = baseUrl.includes("localhost") || baseUrl.includes("127.0.0.1");
if (isLocal) {
  console.error("smoke-pooler-6543: TENANT_DATABASE_URL apunta a local; este smoke requiere Supabase remoto.");
  process.exit(2);
}

const url6543 = baseUrl.replace(":5432/", ":6543/");
const client = postgres(url6543, {
  max: 1,
  prepare: false,
  max_pipeline: 1,
  ssl: "require",
  idle_timeout: 5,
  connect_timeout: 10,
});
const db = drizzle(client);

const TIMEOUT_MS = 10_000;
const COUNT = 5;

function conTimeout(promesa, etiqueta) {
  let timer;
  return Promise.race([
    promesa.finally(() => clearTimeout(timer)),
    new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error(`${etiqueta} timeout (${TIMEOUT_MS}ms)`)), TIMEOUT_MS);
      timer.unref();
    }),
  ]);
}

try {
  const t0 = performance.now();
  await conTimeout(db.execute(sql`SELECT 1 AS ok`), "warmup");
  const t1 = performance.now();
  await conTimeout(
    Promise.all(Array.from({ length: COUNT }, () => db.execute(sql`SELECT 1 AS ok`))),
    "concurrent",
  );
  const elapsed = Math.round(performance.now() - t1);
  console.log(`ok: smoke-pooler-6543 (warmup=${Math.round(t1 - t0)}ms, concurrent=${COUNT} en ${elapsed}ms)`);
} catch (err) {
  console.error(`FAIL: smoke-pooler-6543 -> ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await client.end({ timeout: 2 }).catch(() => {});
}
