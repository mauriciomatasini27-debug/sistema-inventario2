import { describe, expect, it, beforeEach } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { calcular_checklist } from "../src/modules/onboarding/checklist.js";
import { crearPostAlta, POST as postAlta } from "../src/pages/api/onboarding/alta.js";
import { erroresDesdeZod } from "../src/lib/errores-campo.js";
import type { DatosNuevoDueno } from "../src/lib/notificador-operador.js";

function sesionEnStore(sub: string, tenantId: string | null = null) {
  const ahoraReal = new Date();
  const c = crearSesion({ googleSub: sub, tenantId, ahora: ahoraReal });
  control.sessions.set(c.registro.idHash, {
    idHash: c.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: c.registro.expiraAt,
    expiraAbsoluta: c.registro.expiraAbsoluta,
    lastSeenAt: ahoraReal.toISOString(),
    reauthAt: ahoraReal.toISOString(),
  });
  return c.idPlano;
}

function req(plano: string, cuerpo: unknown, headers: Record<string, string> = {}) {
  return ctx("http://x/api/onboarding/alta", {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `__Host-sesion=${plano}`, ...headers },
    body: cuerpo as Record<string, unknown>,
  });
}

beforeEach(() => {
  resetStore();
});

describe("alta autoservicio ON1", () => {
  it("201 crea comercio activo con membership de dueño y código vincular", async () => {
    const plano = sesionEnStore("dueno-1");
    const r = await postAlta(
      req(plano, {
        nombre_comercio: "Kiosco La Esquina",
        rubro: "kiosco",
        numero: "11 5555-1234",
        opt_in: true,
      }),
    );
    expect(r.status).toBe(201);
    const j = (await r.json()) as { tenant_id: string; estado: string; vincular: { codigo: string } | null };
    expect(j.estado).toBe("activo");
    expect(j.vincular?.codigo).toMatch(/^\d{6}$/);
    const tenant = control.tenants.get(j.tenant_id);
    expect(tenant?.ownerGoogleSub).toBe("dueno-1");
    expect(tenant?.plan).toBe("basico");
    expect(tenant?.rubro).toBe("kiosco");
    const memb = [...control.memberships.values()].find((m) => m.tenantId === j.tenant_id);
    expect(memb?.rol).toBe("dueno");
  });

  it("doble envío devuelve 409 con el mismo tenant", async () => {
    const plano = sesionEnStore("dueno-1");
    const cuerpo = { nombre_comercio: "Kiosco La Esquina", rubro: "kiosco", request_key: "alta-1" };
    const r1 = await postAlta(req(plano, cuerpo));
    const j1 = (await r1.json()) as { tenant_id: string };
    const r2 = await postAlta(req(plano, cuerpo));
    expect(r2.status).toBe(409);
    expect(((await r2.json()) as { tenant_id: string }).tenant_id).toBe(j1.tenant_id);
    expect(control.tenants.size).toBe(1);
  });

  it("403 sin sesión y 422 con número inválido", async () => {
    const r403 = await postAlta(
      ctx("http://x/api/onboarding/alta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { nombre_comercio: "Kiosco X", rubro: "kiosco" },
      }),
    );
    expect(r403.status).toBe(403);
    const plano = sesionEnStore("dueno-2");
    const r422 = await postAlta(req(plano, { nombre_comercio: "Kiosco X", rubro: "kiosco", numero: "abc" }));
    expect(r422.status).toBe(422);
  });

  it("422 devuelve fieldErrors compatibles con erroresDesdeZod para nombre corto y celular inválido", async () => {
    const plano = sesionEnStore("dueno-422");
    const rNombre = await postAlta(req(plano, { nombre_comercio: " A ", rubro: "kiosco" }));
    expect(rNombre.status).toBe(422);
    const jNombre = (await rNombre.json()) as { error: { fieldErrors?: Record<string, string[]> } };
    expect(jNombre.error.fieldErrors?.nombre_comercio?.length).toBeGreaterThan(0);
    expect(erroresDesdeZod(jNombre).nombre_comercio).toBe("Revisá el nombre del comercio.");

    const rNumero = await postAlta(req(plano, { nombre_comercio: "Kiosco OK", rubro: "kiosco", numero: "12345" }));
    expect(rNumero.status).toBe(422);
    const jNumero = (await rNumero.json()) as { error: { fieldErrors?: Record<string, string[]> } };
    expect(jNumero.error.fieldErrors?.numero?.length).toBeGreaterThan(0);
    expect(erroresDesdeZod(jNumero).numero).toContain("código de área");
  });

  it("verificar después: sin número crea igual sin vincular y la checklist lo pide primero (ON1.5)", async () => {
    const plano = sesionEnStore("dueno-tardio");
    const r = await postAlta(req(plano, { nombre_comercio: "Kiosco Tardío", rubro: "almacen" }));
    expect(r.status).toBe(201);
    const j = (await r.json()) as { tenant_id: string; vincular: null; estado: string };
    expect(j.vincular).toBeNull();
    expect(j.estado).toBe("activo");
    const checklist = calcular_checklist({
      productos: 0,
      productosConUmbral: 0,
      proveedores: 0,
      invitaciones: 0,
      whatsappVerificado: false,
    });
    expect(checklist.pasos[0]?.id).toBe("whatsapp");
  });

  it("dispara notificación al operador al aprovisionar un nuevo comercio (201) y no en 409", async () => {
    control.users.set("dueno-notif", {
      googleSub: "dueno-notif",
      email: "dueno.notif@kiosco.com",
      emailVerificado: true,
    });
    const plano = sesionEnStore("dueno-notif");
    const llamadas: DatosNuevoDueno[] = [];
    const post = crearPostAlta({
      notificarNuevoDueno: async (datos) => {
        llamadas.push(datos);
        return { emailEnviado: true, whatsappEnviado: false };
      },
    });

    const r1 = await post(
      req(plano, {
        nombre_comercio: "Kiosco Nuevo",
        rubro: "kiosco",
        request_key: "alta-notif-1",
      }),
    );
    expect(r1.status).toBe(201);
    const j1 = (await r1.json()) as { tenant_id: string };

    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]).toMatchObject({
      tenantId: j1.tenant_id,
      nombreComercio: "Kiosco Nuevo",
      emailDueno: "dueno.notif@kiosco.com",
      rubro: "kiosco",
      adminUrl: "http://x/admin",
    });
    expect(llamadas[0]?.fechaIso).toBeTruthy();

    const r2 = await post(
      req(plano, {
        nombre_comercio: "Kiosco Nuevo",
        rubro: "kiosco",
        request_key: "alta-notif-1",
      }),
    );
    expect(r2.status).toBe(409);
    expect(llamadas).toHaveLength(1);
  });

  it("completa con 201 aunque el notificador del operador arroje un error inesperado", async () => {
    const plano = sesionEnStore("dueno-error-notif");
    const post = crearPostAlta({
      notificarNuevoDueno: async () => {
        throw new Error("fallo proveedor externo");
      },
    });

    const r = await post(
      req(plano, {
        nombre_comercio: "Kiosco Resiliente",
        rubro: "almacen",
      }),
    );
    expect(r.status).toBe(201);
    const j = (await r.json()) as { tenant_id: string; estado: string };
    expect(j.estado).toBe("activo");
    expect(control.tenants.get(j.tenant_id)?.nombreComercio).toBe("Kiosco Resiliente");
  });

  it("409 bloquea re-alta si el usuario tiene un comercio en baja e informa estado_comercio", async () => {
    const plano = sesionEnStore("dueno-baja");
    control.tenants.set("tenant-cerrado", {
      id: "tenant-cerrado",
      nombreComercio: "Kiosco Viejo",
      slug: "kiosco-viejo",
      estado: "baja",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: "dueno-baja",
      esDemo: false,
    });
    const r = await postAlta(
      req(plano, {
        nombre_comercio: "Kiosco Nuevo",
        rubro: "kiosco",
        numero: "11 5555-1234",
      }),
    );
    expect(r.status).toBe(409);
    const j = (await r.json()) as { error: string; tenant_id: string; estado_comercio?: string };
    expect(j.tenant_id).toBe("tenant-cerrado");
    expect(j.estado_comercio).toBe("baja");
    expect(j.error).toContain("cerrado");
    expect(control.tenants.size).toBe(1);
  });

  it("operador en ADMIN_ALLOWLIST_SUBS puede crear comercio nuevo aunque tenga uno en baja y mismo nombre", async () => {
    const prevAllow = process.env.ADMIN_ALLOWLIST_SUBS;
    process.env.ADMIN_ALLOWLIST_SUBS = "sub-operador";
    try {
      const plano = sesionEnStore("sub-operador");
      control.tenants.set("tenant-viejo-op", {
        id: "tenant-viejo-op",
        nombreComercio: "Kiosco Viejo Operador",
        slug: "kiosco-viejo-operador",
        estado: "baja",
        plan: "basico",
        moneda: "ARS",
        ownerGoogleSub: "sub-operador",
        requestKey: "sub-operador:Kiosco Viejo Operador",
        esDemo: false,
      });
      const r = await postAlta(
        req(plano, {
          nombre_comercio: "Kiosco Viejo Operador",
          rubro: "kiosco",
          numero: "11 5555-1234",
        }),
      );
      expect(r.status).toBe(201);
      const j = (await r.json()) as { tenant_id: string; estado: string; vincular: { codigo: string } | null };
      expect(j.tenant_id).not.toBe("tenant-viejo-op");
      expect(j.estado).toBe("activo");
      expect(j.vincular?.codigo).toMatch(/^\d{6}$/);
      expect(control.tenants.get(j.tenant_id)?.slug).toContain(j.tenant_id.slice(0, 8));
      expect(control.tenants.size).toBe(2);
    } finally {
      if (prevAllow === undefined) delete process.env.ADMIN_ALLOWLIST_SUBS;
      else process.env.ADMIN_ALLOWLIST_SUBS = prevAllow;
    }
  });
});
