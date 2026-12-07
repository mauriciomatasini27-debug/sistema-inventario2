#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { evaluarAvancePr } from "./check-avance-pr-lib.mjs";
import { esRamaPrincipal, ramaActual } from "./rama-lib.mjs";

const args = process.argv.slice(2);
let base = null;
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === "--base") base = args[(i += 1)] ?? null;
  else if (a.startsWith("--base=")) base = a.slice("--base=".length) || null;
}

function git(partes) {
  return execFileSync("git", partes, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

const rama = ramaActual();
if (esRamaPrincipal(rama)) {
  console.log(`check-avance-pr: rama ${rama || "principal"}, omitido`);
  process.exit(0);
}

let desde = base;
if (desde === null) {
  try {
    desde = git(["merge-base", "origin/main", "HEAD"]);
  } catch {
    console.log("check-avance-pr: sin origin/main, omitido");
    process.exit(0);
  }
}

let archivos = [];
let avancesNuevos = [];
try {
  const diff = git(["diff", "--name-only", desde]);
  const added = git(["diff", "--name-only", "--diff-filter=A", desde]);
  const untracked = git(["ls-files", "--others", "--exclude-standard"]);
  archivos = [...diff.split("\n"), ...untracked.split("\n")].filter((l) => l !== "");
  avancesNuevos = [...added.split("\n"), ...untracked.split("\n")].filter((l) => l !== "");
} catch (e) {
  console.error(`check-avance-pr: no pude inspeccionar ${desde}: ${e.message}`);
  process.exit(2);
}

const r = evaluarAvancePr({ archivos, principal: false, avancesNuevos });
if (r.ok) {
  if (r.aviso) console.warn(r.aviso);
  console.log(`check-avance-pr: ok (${r.motivo})`);
  process.exit(0);
}
console.error(r.motivo);
process.exit(1);
