import { existsSync, readdirSync } from "node:fs";
import { RAIZ } from "./estado.mjs";
import { correr } from "./procesos.mjs";

const PUERTO_PG = process.env.PG_LOCAL_PORT || "54329";
const SCRIPT = `${RAIZ}/scripts/pg-local.sh`;

function envConPgBin() {
  const basePath = process.env.PATH || "";
  if (existsSync("/usr/lib/postgresql")) {
    const bins = readdirSync("/usr/lib/postgresql")
      .sort((a, b) => Number(b) - Number(a))
      .map((v) => `/usr/lib/postgresql/${v}/bin`)
      .filter((dir) => existsSync(`${dir}/pg_isready`));
    if (bins.length > 0 && !basePath.includes(bins[0])) {
      return { ...process.env, PATH: `${bins[0]}:${basePath}` };
    }
  }
  return process.env;
}

export function estadoBase(correrFn = correr) {
  const r = correrFn("pg_isready", ["-h", "127.0.0.1", "-p", PUERTO_PG], { timeout: 5_000, env: envConPgBin() });
  if (r.error?.code === "ENOENT") return { herramienta: "pg_isready", disponible: false, corriendo: null, puerto: Number(PUERTO_PG) };
  return {
    herramienta: "pg_isready",
    disponible: r.status === 0,
    corriendo: r.status === 0,
    puerto: Number(PUERTO_PG),
  };
}

export function levantarBase(correrFn = correr) {
  const antes = estadoBase(correrFn);
  if (antes.corriendo === true) return { ok: true, propia: false, ...antes, accion: "ya_estaba" };
  const r = correrFn("bash", [SCRIPT, "start"], { cwd: RAIZ, timeout: 180_000 });
  if (r.status !== 0) {
    return {
      ok: false,
      propia: false,
      ...estadoBase(correrFn),
      error: "No pude levantar Postgres local.",
      detalle: (r.stderr || r.stdout).trim().slice(0, 800),
      hint: "Instalá Postgres y reintentá, o corré `CONTROL_APP_SIN_BASE=1 control-app levantar` para verificar solo la UI.",
    };
  }
  return { ok: true, ...estadoBase(correrFn), propia: true, accion: "iniciada" };
}

export function pararBase() {
  const r = correr("bash", [SCRIPT, "stop"], { cwd: RAIZ, timeout: 60_000 });
  if (r.status !== 0) {
    return { ok: false, error: "No pude apagar Postgres local.", detalle: (r.stderr || r.stdout).trim().slice(0, 800) };
  }
  return { ok: true, ...estadoBase(), accion: "detenida" };
}
