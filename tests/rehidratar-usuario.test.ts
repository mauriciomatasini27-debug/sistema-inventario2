import { beforeEach, describe, expect, it, vi } from "vitest";
import { leerUsuarioDb, rehidratarUsuario } from "../src/lib/rehidratar-usuario.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import { control, resetStore, type ControlUser } from "../src/lib/store.js";

const SUB = "sub-usuario-1";

function usuarioEjemplo(extra: Partial<ControlUser> = {}): ControlUser {
  return {
    googleSub: SUB,
    email: "mauri@ejemplo.com",
    emailVerificado: true,
    nombre: "Mauri Pérez",
    fotoUrl: "https://ejemplo.com/foto.png",
    ultimoLoginAt: "2026-12-01T10:00:00.000Z",
    ...extra,
  };
}

describe("rehidratarUsuario en cold start", () => {
  beforeEach(() => {
    resetStore();
  });

  it("rehidrata el usuario en control.users cuando la memoria está vacía", async () => {
    await rehidratarUsuario(SUB, async () => usuarioEjemplo());

    expect(control.users.get(SUB)).toEqual(usuarioEjemplo());
  });

  it("no consulta la base si el usuario ya está en memoria", async () => {
    const existente = usuarioEjemplo({ nombre: "Mauri Memoria" });
    control.users.set(SUB, existente);
    let consultas = 0;

    await rehidratarUsuario(SUB, async () => {
      consultas += 1;
      return usuarioEjemplo({ nombre: "Otro Nombre" });
    });

    expect(consultas).toBe(0);
    expect(control.users.get(SUB)).toEqual(existente);
  });

  it("deja control.users vacío si la base devuelve null", async () => {
    await rehidratarUsuario(SUB, async () => null);

    expect(control.users.size).toBe(0);
  });

  it("no falla y deja control.users vacío si la base lanza BaseNoDisponible", async () => {
    await expect(
      rehidratarUsuario(SUB, async () => {
        throw new BaseNoDisponible("sin conexión");
      }),
    ).resolves.toBeUndefined();

    expect(control.users.size).toBe(0);
  });

  it("no falla y deja control.users vacío si la base lanza un error inesperado", async () => {
    await expect(
      rehidratarUsuario(SUB, async () => {
        throw new Error("timeout");
      }),
    ).resolves.toBeUndefined();

    expect(control.users.size).toBe(0);
  });

  it("ignora un registro devuelto cuyo googleSub no coincide con el solicitado", async () => {
    await rehidratarUsuario(SUB, async () => usuarioEjemplo({ googleSub: "otro-sub", nombre: "Intruso" }));

    expect(control.users.has(SUB)).toBe(false);
    expect(control.users.has("otro-sub")).toBe(false);
  });

  it("no consulta la base cuando googleSub está vacío", async () => {
    let consultas = 0;

    await rehidratarUsuario("", async () => {
      consultas += 1;
      return usuarioEjemplo();
    });

    expect(consultas).toBe(0);
    expect(control.users.size).toBe(0);
  });

  it("registra console.warn cuando leerUsuarioDb falla por base no disponible", async () => {
    const prevUrl = process.env.CONTROL_DATABASE_URL;
    delete process.env.CONTROL_DATABASE_URL;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(rehidratarUsuario(SUB, leerUsuarioDb)).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
      if (prevUrl !== undefined) process.env.CONTROL_DATABASE_URL = prevUrl;
    }
  });
});
