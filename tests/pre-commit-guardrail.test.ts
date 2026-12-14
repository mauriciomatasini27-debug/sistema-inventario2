import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const RAIZ = resolve(import.meta.dirname, "..");
const HOOK_ORIGEN = join(RAIZ, ".githooks", "pre-commit");

const temps: string[] = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function crearRepoTemporal(opts?: { checkIdsCode?: number; checkArchCode?: number }): string {
  const dir = mkdtempSync(join(tmpdir(), "pre-commit-guardrail-"));
  temps.push(dir);

  execFileSync("git", ["init", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });

  mkdirSync(join(dir, ".githooks"), { recursive: true });
  const hookDestino = join(dir, ".githooks", "pre-commit");
  copyFileSync(HOOK_ORIGEN, hookDestino);
  chmodSync(hookDestino, 0o755);

  mkdirSync(join(dir, "scripts"), { recursive: true });
  writeFileSync(
    join(dir, "scripts", "check-comment-ids.mjs"),
    `process.exit(${opts?.checkIdsCode ?? 0});\n`,
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-hook-test",
      private: true,
      scripts: {
        "check:arch": `node -e "process.exit(${opts?.checkArchCode ?? 0})"`,
      },
    }),
  );

  writeFileSync(join(dir, "README.md"), "init\n");
  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir });
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: dir });

  return dir;
}

function intentarCommit(dir: string, envExtra?: Record<string, string>) {
  writeFileSync(join(dir, "cambio.txt"), `${Date.now()}\n`);
  execFileSync("git", ["add", "cambio.txt"], { cwd: dir });
  return spawnSync("git", ["commit", "-m", "test commit"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, ...envExtra },
  });
}

describe("guardrail .githooks/pre-commit", () => {
  it("bloquea commit directo en main con mensaje claro y lo permite con ALLOW_MAIN_COMMIT=1", () => {
    const dir = crearRepoTemporal();

    const bloqueado = intentarCommit(dir);
    expect(bloqueado.status).not.toBe(0);
    expect(bloqueado.stderr + bloqueado.stdout).toMatch(/main/i);
    expect(bloqueado.stderr + bloqueado.stdout).toContain("ALLOW_MAIN_COMMIT=1");

    const permitido = intentarCommit(dir, { ALLOW_MAIN_COMMIT: "1" });
    expect(permitido.status, permitido.stderr).toBe(0);
  });

  it("en rama de trabajo mauri/... permite commit si checks pasan y bloquea si check-comment-ids o check:arch fallan", () => {
    const dirOk = crearRepoTemporal({ checkIdsCode: 0, checkArchCode: 0 });
    execFileSync("git", ["checkout", "-b", "mauri/prueba"], { cwd: dirOk });
    const ok = intentarCommit(dirOk);
    expect(ok.status, ok.stderr).toBe(0);

    const dirFallaIds = crearRepoTemporal({ checkIdsCode: 1, checkArchCode: 0 });
    execFileSync("git", ["checkout", "-b", "mauri/falla-ids"], { cwd: dirFallaIds });
    const fallaIds = intentarCommit(dirFallaIds);
    expect(fallaIds.status).not.toBe(0);

    const dirFallaArch = crearRepoTemporal({ checkIdsCode: 0, checkArchCode: 1 });
    execFileSync("git", ["checkout", "-b", "mauri/falla-arch"], { cwd: dirFallaArch });
    const fallaArch = intentarCommit(dirFallaArch);
    expect(fallaArch.status).not.toBe(0);
  });
});
