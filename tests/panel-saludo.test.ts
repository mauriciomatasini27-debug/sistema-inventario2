import { beforeEach, describe, expect, it } from "vitest";
import { resolverSaludoPanel } from "../src/lib/panel-saludo.js";
import { rehidratarUsuario } from "../src/lib/rehidratar-usuario.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import { control, resetStore } from "../src/lib/store.js";

const SUB_1 = "sub-1";
const SUB_2 = "sub-2";
const TENANT_1 = "tenant-1";
const TENANT_2 = "tenant-2";

function registrarTenantYMembership(
  tenantId: string,
  nombreComercio: string,
  googleSub: string,
  estado: "activo" | "revocado" = "activo",
) {
  control.tenants.set(tenantId, {
    id: tenantId,
    nombreComercio,
    slug: tenantId,
    estado: "activo",
    plan: "demo",
    moneda: "ARS",
    ownerGoogleSub: googleSub,
    esDemo: true,
  });
  control.memberships.set(`mem-${tenantId}-${googleSub}`, {
    id: `mem-${tenantId}-${googleSub}`,
    tenantId,
    googleSub,
    rol: "dueno",
    permisos: [],
    estado,
  });
}

describe("resolverSaludoPanel", () => {
  beforeEach(() => {
    resetStore();
  });

  it('devuelve "Hola, <PrimerNombre>" usando el primer token de users.nombre', () => {
    control.users.set(SUB_1, {
      googleSub: SUB_1,
      email: "mauri@ejemplo.com",
      emailVerificado: true,
      nombre: "  Mauri   Alejandro Pérez ",
    });

    expect(resolverSaludoPanel({ googleSub: SUB_1, tenantId: TENANT_1 })).toBe("Hola, Mauri");
  });

  it('respalda en "Hola, <NombreComercio>" cuando falta el nombre del usuario', () => {
    control.users.set(SUB_1, {
      googleSub: SUB_1,
      email: "mauri@ejemplo.com",
      emailVerificado: true,
      nombre: "   ",
    });
    registrarTenantYMembership(TENANT_1, "Kiosco Lo de Mauri", SUB_1);

    expect(resolverSaludoPanel({ googleSub: SUB_1, tenantId: TENANT_1 })).toBe("Hola, Kiosco Lo de Mauri");
  });

  it('devuelve "Hola" cuando faltan tanto el nombre del usuario como el nombre del comercio', () => {
    control.users.set(SUB_1, {
      googleSub: SUB_1,
      email: "mauri@ejemplo.com",
      emailVerificado: true,
    });

    expect(resolverSaludoPanel({ googleSub: SUB_1, tenantId: null })).toBe("Hola");
  });

  it("nunca expone el nombre de otro usuario cuando el usuario actual no tiene nombre", () => {
    control.users.set(SUB_2, {
      googleSub: SUB_2,
      email: "otro@ejemplo.com",
      emailVerificado: true,
      nombre: "Carlos Intruso",
    });

    expect(resolverSaludoPanel({ googleSub: SUB_1, tenantId: null })).toBe("Hola");
  });

  it("nunca expone el nombre de otro comercio sin membresía activa del usuario", () => {
    registrarTenantYMembership(TENANT_2, "Comercio Ajeno", SUB_2, "activo");
    registrarTenantYMembership(TENANT_1, "Comercio Revocado", SUB_1, "revocado");

    expect(resolverSaludoPanel({ googleSub: SUB_1, tenantId: TENANT_2 })).toBe("Hola");
    expect(resolverSaludoPanel({ googleSub: SUB_1, tenantId: TENANT_1 })).toBe("Hola");
  });

  it('devuelve "Hola" sin exponer datos cuando no hay googleSub de sesión', () => {
    control.users.set(SUB_1, {
      googleSub: SUB_1,
      email: "mauri@ejemplo.com",
      emailVerificado: true,
      nombre: "Mauri",
    });
    registrarTenantYMembership(TENANT_1, "Kiosco Lo de Mauri", SUB_1);

    expect(resolverSaludoPanel({ googleSub: null, tenantId: TENANT_1 })).toBe("Hola");
    expect(resolverSaludoPanel({ googleSub: "", tenantId: TENANT_1 })).toBe("Hola");
  });

  it("en cold start tras rehidratarUsuario resuelve el primer nombre; ante fallo de DB cae al respaldo", async () => {
    registrarTenantYMembership(TENANT_1, "Kiosco Central", SUB_1);

    await rehidratarUsuario(SUB_1, async () => {
      throw new BaseNoDisponible("db caída");
    });
    expect(resolverSaludoPanel({ googleSub: SUB_1, tenantId: TENANT_1 })).toBe("Hola, Kiosco Central");

    await rehidratarUsuario(SUB_1, async () => ({
      googleSub: SUB_1,
      email: "sofia@ejemplo.com",
      emailVerificado: true,
      nombre: "Sofía Gómez",
    }));
    expect(resolverSaludoPanel({ googleSub: SUB_1, tenantId: TENANT_1 })).toBe("Hola, Sofía");
  });
});
