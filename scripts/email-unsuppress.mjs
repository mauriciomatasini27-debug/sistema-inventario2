#!/usr/bin/env node
// NE13-UNSUPPRESS: `npm run email:unsuppress -- <email> [--tenant <id>]`.
// Borra la supresión de email_suppressions; no imprime la dirección.
import { formatearResultado, levantarSupresion, parsearArgs, resolverUrl } from "./email-unsuppress-lib.mjs";

async function main() {
  const args = parsearArgs(process.argv.slice(2));
  if (!args.ok) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: args.error })}\n`);
    process.exitCode = 2;
    return;
  }

  let url;
  try {
    url = resolverUrl(process.env, args.tenantId);
  } catch (e) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) })}\n`);
    process.exitCode = 2;
    return;
  }

  const resultado = await levantarSupresion({ url, email: args.email });
  process.stdout.write(`${JSON.stringify(formatearResultado(resultado))}\n`);
}

main().catch((e) => {
  process.stderr.write(`${JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) })}\n`);
  process.exitCode = 2;
});
