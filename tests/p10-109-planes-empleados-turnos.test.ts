import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { cupoEmpleadosEfectivo, normalizarPlanId } from "../src/modules/planes/catalogo.js";
import { crearInvitacion, decidirAceptacion } from "../src/modules/tenants/invitaciones.js";
import { invitarEmpleado } from "../src/modules/tenants/invitar-empleado.js";
import { calcular_checklist } from "../src/modules/onboarding/checklist.js";
import { limpiarConsultasProMemoria, crearConsultaPro, listarConsultasPro, actualizarConsultaPro } from "../src/lib/consultas-pro.js";
import { POST as postConsultaPro, resetRateLimitConsultasPro } from "../src/pages/api/consultas-pro.js";
import { GET as getAdminConsultasPro, PATCH as patchAdminConsultasPro } from "../src/pages/api/admin/consultas-pro.js";
import { POST as postRevocarEmpleado } from "../src/pages/api/invitations/revocar-empleado.js";
import { POST as postCambiarPlan } from "../src/pages/api/plan/cambiar.js";
import { control } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { abrirTurno, listarTurnosPendientes } from "../src/lib/repos/caja.js";
import { crearAlmacenSuscripciones, crearAlmacenTurnos } from "../src/lib/repos/_almacen.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { tenantPorDefecto } from "../src/lib/tenant-context.js";

function reqCtx(url: string, init?: { method?: string; headers?: Record<string, string>; body?: unknown }) {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const request = new Request(url, {
    method: init?.method ?? "POST",
    headers,
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  return { request } as unknown as Parameters<typeof postConsultaPro>[0];
}

describe("P10-109: Cupo de empleados, planes, Consulta Pro, invitaciones sin email y turno activo", () => {
  beforeEach(() => {
    limpiarConsultasProMemoria();
    resetRateLimitConsultasPro();
    control.tenants.clear();
    control.users.clear();
    control.memberships.clear();
    control.invitations.clear();
    control.sessions.clear();
    crearAlmacenSuscripciones().mapaVivo().clear();
    crearAlmacenTurnos().mapaVivo().clear();
  });

  it("Cupo de empleados: Básico=0, Plus=2, Pro=custom o ilimitado; normaliza base/demo a basico", () => {
    expect(normalizarPlanId("demo")).toBe("basico");
    expect(normalizarPlanId("base")).toBe("basico");
    expect(normalizarPlanId("basico")).toBe("basico");
    expect(normalizarPlanId("plus")).toBe("plus");
    expect(normalizarPlanId("pro")).toBe("pro");

    expect(cupoEmpleadosEfectivo("basico")).toBe(0);
    expect(cupoEmpleadosEfectivo("base")).toBe(0);
    expect(cupoEmpleadosEfectivo("demo")).toBe(0);
    expect(cupoEmpleadosEfectivo("plus")).toBe(2);
    expect(cupoEmpleadosEfectivo("pro")).toBeNull();
    expect(cupoEmpleadosEfectivo("pro", -1)).toBeNull();
    expect(cupoEmpleadosEfectivo("pro", 5)).toBe(5);
  });

  it("ADR-0136: invitación sin email es aceptada por cualquier cuenta Google verificada dentro del cupo", () => {
    const { registro } = crearInvitacion({
      tenantId: "t1",
      email: null,
      rol: "empleado",
      ahora: new Date("2026-12-10T10:00:00Z"),
    });
    expect(registro.email).toBeNull();

    // En Básico (cupo 0) se rechaza por cupo_plan.
    const enBasico = decidirAceptacion({
      invitacion: registro,
      emailSesion: "empleado1@gmail.com",
      emailVerificado: true,
      ahora: new Date("2026-12-10T12:00:00Z"),
      miembrosActivos: 1,
      empleadosActivos: 0,
      plan: "basico",
    });
    expect(enBasico).toEqual({ acepta: false, motivo: "cupo_plan" });

    // En Plus con 1 empleado activo (cupo 2) acepta.
    const enPlusOk = decidirAceptacion({
      invitacion: registro,
      emailSesion: "empleado2@gmail.com",
      emailVerificado: true,
      ahora: new Date("2026-12-10T12:00:00Z"),
      miembrosActivos: 2,
      empleadosActivos: 1,
      plan: "plus",
    });
    expect(enPlusOk).toEqual({ acepta: true });

    // En Plus con 2 empleados activos rechaza por cupo_plan.
    const enPlusLleno = decidirAceptacion({
      invitacion: registro,
      emailSesion: "empleado3@gmail.com",
      emailVerificado: true,
      ahora: new Date("2026-12-10T12:00:00Z"),
      miembrosActivos: 3,
      empleadosActivos: 2,
      plan: "plus",
    });
    expect(enPlusLleno).toEqual({ acepta: false, motivo: "cupo_plan" });
  });

  it("invitarEmpleado genera link único sin email en Plus y bloquea en Básico", () => {
    const ahora = new Date("2026-12-10T10:00:00Z");
    const enBasico = invitarEmpleado(
      { tenantId: "t1", email: null, creadaPor: "sub-d", intencion: "crear", origen: "https://app.test", ahora },
      { plan: "basico", miembrosActivos: 1, miembros: [{ email: "d@test.com", rol: "dueno" }], pendientes: [] },
    );
    expect(enBasico.tipo).toBe("cupo_lleno");

    const enPlus = invitarEmpleado(
      { tenantId: "t1", email: null, creadaPor: "sub-d", intencion: "crear", origen: "https://app.test", ahora },
      { plan: "plus", miembrosActivos: 1, miembros: [{ email: "d@test.com", rol: "dueno" }], pendientes: [] },
    );
    expect(enPlus.tipo).toBe("lista");
    if (enPlus.tipo === "lista") {
      expect(enPlus.efecto.insertar.email).toBeNull();
      expect(enPlus.efecto.link).toContain("invitation_token=");
    }
  });

  it("Checklist de onboarding oculta 'Invitá a un empleado' cuando permiteEmpleados=false (Básico)", () => {
    const basico = calcular_checklist({
      productos: 2,
      productosConUmbral: 0,
      proveedores: 0,
      invitaciones: 0,
      whatsappVerificado: true,
      permiteEmpleados: false,
    });
    expect(basico.total).toBe(3);
    expect(basico.pasos.some((p) => p.id === "empleado")).toBe(false);

    const plus = calcular_checklist({
      productos: 2,
      productosConUmbral: 0,
      proveedores: 0,
      invitaciones: 0,
      whatsappVerificado: true,
      permiteEmpleados: true,
    });
    expect(plus.total).toBe(4);
    expect(plus.pasos.some((p) => p.id === "empleado")).toBe(true);
  });

  it("Consulta Pro: POST /api/consultas-pro valida, guarda y permite actualizar estado", async () => {
    const bad = await postConsultaPro(reqCtx("http://x/api/consultas-pro", { body: { nombre: "Ana", comercio: "K", mensaje: "hola mundo" } }));
    expect(bad.status).toBe(422);

    const ok = await postConsultaPro(
      reqCtx("http://x/api/consultas-pro", {
        body: { nombre: "Ana", comercio: "Distribuidora Sur", telefono: "1155551234", mensaje: "Necesitamos 6 empleados y 2 depósitos" },
      }),
    );
    expect(ok.status).toBe(201);
    const lista = await listarConsultasPro();
    expect(lista).toHaveLength(1);
    expect(lista[0]?.estado).toBe("nueva");

    const upd = await actualizarConsultaPro(lista[0]!.id, { estado: "contactada", notasAdmin: "Cotizado $75.000" });
    expect(upd?.estado).toBe("contactada");
    expect(upd?.notasAdmin).toBe("Cotizado $75.000");

    // Crear directo también funciona.
    await crearConsultaPro({ nombre: "Luis", comercio: "Fábrica X", email: "l@x.com", mensaje: "Consulta" });
    expect((await listarConsultasPro()).length).toBe(2);
  });

  it("Revocar empleado con turno abierto revoca sesión y marca el turno pendiente_cierre_dueno", async () => {
    const tenantId = tenantPorDefecto();
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Almacén Test",
      slug: "almacen-test",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno",
      esDemo: false,
    });
    control.users.set("sub-dueno", { googleSub: "sub-dueno", email: "dueno@test.com", emailVerificado: true });
    control.users.set("sub-emp", { googleSub: "sub-emp", email: "emp@test.com", emailVerificado: true });
    control.memberships.set("m-d", { id: "m-d", tenantId, googleSub: "sub-dueno", rol: "dueno", permisos: [], estado: "activo", puedeUsarBot: true });
    control.memberships.set("m-e", { id: "m-e", tenantId, googleSub: "sub-emp", rol: "empleado", permisos: [], estado: "activo", puedeUsarBot: true });

    const sesDueno = crearSesion({ googleSub: "sub-dueno", tenantId });
    control.sessions.set(sesDueno.registro.idHash, { ...sesDueno.registro, lastSeenAt: new Date().toISOString() });
    const sesEmp = crearSesion({ googleSub: "sub-emp", tenantId });
    control.sessions.set(sesEmp.registro.idHash, { ...sesEmp.registro, lastSeenAt: new Date().toISOString() });

    await conTenant(tenantId, () =>
      abrirTurno({
        key: "k-turno-1",
        fechaJornada: "2026-12-10",
        turno: "Mañana",
        entregadoPor: "Ana",
        esperadoCentavos: 10000n,
        abiertoPorSub: "sub-emp",
      }),
    );

    const res = await postRevocarEmpleado(
      reqCtx("http://x/api/invitations/revocar-empleado", {
        headers: { cookie: `__Host-sesion=${sesDueno.idPlano}` },
        body: { google_sub: "sub-emp" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; turnos_pendientes_cierre: number };
    expect(body.ok).toBe(true);
    expect(body.turnos_pendientes_cierre).toBe(1);
    expect(control.memberships.get("m-e")?.estado).toBe("revocado");
    expect(control.sessions.get(sesEmp.registro.idHash)?.revocadaAt).toBeTruthy();

    const pendientes = await conTenant(tenantId, () => listarTurnosPendientes());
    expect(pendientes[0]?.pendienteCierreDueno).toBe(true);
  });

  it("Consulta Pro: POST /api/consultas-pro aplica rate-limit por IP y devuelve 429 al exceder", async () => {
    const body = {
      nombre: "Ana",
      comercio: "Distribuidora Sur",
      telefono: "1155551234",
      mensaje: "Necesitamos 6 empleados y 2 depósitos",
    };
    const ip1 = { "x-forwarded-for": "203.0.113.10" };
    for (let i = 0; i < 5; i++) {
      const res = await postConsultaPro(reqCtx("http://x/api/consultas-pro", { headers: ip1, body }));
      expect(res.status).toBe(201);
    }
    const bloqueada = await postConsultaPro(reqCtx("http://x/api/consultas-pro", { headers: ip1, body }));
    expect(bloqueada.status).toBe(429);
    const err = (await bloqueada.json()) as { error?: string };
    expect(err.error).toBeTruthy();

    // Otra IP no queda bloqueada por el cupo de ip1.
    const otraIp = await postConsultaPro(
      reqCtx("http://x/api/consultas-pro", { headers: { "x-forwarded-for": "203.0.113.11" }, body }),
    );
    expect(otraIp.status).toBe(201);
  });

  it("Planes.astro cablea el CTA de WhatsApp de Plan Pro con whatsappWithUtm('plan-pro')", () => {
    const planes = readFileSync(resolve(process.cwd(), "src/components/sections/Planes.astro"), "utf8");
    expect(planes).toContain('whatsappWithUtm("plan-pro")');
    expect(planes).toContain('data-cta="plan-pro-whatsapp"');
  });

  it("Downgrade de Plus a Básico se bloquea si hay empleados activos", async () => {
    const tenantId = "tenant-down-1";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Kiosco Plus",
      slug: "kiosco-plus",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno",
      esDemo: false,
    });
    control.memberships.set("m-d", { id: "m-d", tenantId, googleSub: "sub-dueno", rol: "dueno", permisos: [], estado: "activo", puedeUsarBot: true });
    control.memberships.set("m-e", { id: "m-e", tenantId, googleSub: "sub-emp", rol: "empleado", permisos: [], estado: "activo", puedeUsarBot: true });
    crearAlmacenSuscripciones().guardar("sub-1", {
      id: "sub-1",
      tenantId,
      planId: "plus",
      estado: "activa",
      estadoCobro: "activa",
      desde: new Date("2026-12-01T00:00:00Z"),
    });
    const sesDueno = crearSesion({ googleSub: "sub-dueno", tenantId });
    control.sessions.set(sesDueno.registro.idHash, { ...sesDueno.registro, lastSeenAt: new Date().toISOString() });

    const res = await postCambiarPlan(
      reqCtx("http://x/api/plan/cambiar", {
        headers: { cookie: `__Host-sesion=${sesDueno.idPlano}` },
        body: { plan: "basico" },
      }),
    );
    expect(res.status).toBe(409);
    const data = (await res.json()) as { error: string; empleados_activos: number };
    expect(data.error).toBe("empleados_activos");
    expect(data.empleados_activos).toBe(1);
  });

  it("Admin Consultas Pro: GET lista y PATCH actualiza estado y notas_admin (y admin.astro cablea notas_admin)", async () => {
    const prevAllow = process.env.ADMIN_ALLOWLIST_SUBS;
    process.env.ADMIN_ALLOWLIST_SUBS = "admin-pro-1";
    try {
      const creada = await crearConsultaPro({
        nombre: "Sofía",
        comercio: "Mayorista Norte",
        telefono: "1144445555",
        mensaje: "Queremos plan Pro para 8 sucursales",
      });

      const sesNoAdmin = crearSesion({ googleSub: "otro-sub", tenantId: null });
      control.sessions.set(sesNoAdmin.registro.idHash, { ...sesNoAdmin.registro, lastSeenAt: new Date().toISOString() });
      const res403 = await getAdminConsultasPro(
        reqCtx("http://x/api/admin/consultas-pro", {
          method: "GET",
          headers: { cookie: `__Host-sesion=${sesNoAdmin.idPlano}` },
        }),
      );
      expect(res403.status).toBe(403);

      const ahoraIso = new Date().toISOString();
      const sesAdmin = crearSesion({ googleSub: "admin-pro-1", tenantId: null });
      control.sessions.set(sesAdmin.registro.idHash, {
        ...sesAdmin.registro,
        lastSeenAt: ahoraIso,
        reauthAt: ahoraIso,
      });
      const cookieAdmin = `__Host-sesion=${sesAdmin.idPlano}`;

      const resGet1 = await getAdminConsultasPro(
        reqCtx("http://x/api/admin/consultas-pro", {
          method: "GET",
          headers: { cookie: cookieAdmin },
        }),
      );
      expect(resGet1.status).toBe(200);
      const data1 = (await resGet1.json()) as { consultas: Array<{ id: string; estado: string; notasAdmin: string | null }> };
      expect(data1.consultas).toHaveLength(1);
      expect(data1.consultas[0]?.id).toBe(creada.id);
      expect(data1.consultas[0]?.notasAdmin).toBeNull();

      const resPatch = await patchAdminConsultasPro(
        reqCtx("http://x/api/admin/consultas-pro", {
          method: "PATCH",
          headers: { cookie: cookieAdmin },
          body: { id: creada.id, estado: "contactada", notas_admin: "Llamar el martes con propuesta" },
        }),
      );
      expect(resPatch.status).toBe(200);
      const patchData = (await resPatch.json()) as { consulta: { id: string; estado: string; notasAdmin: string | null } };
      expect(patchData.consulta.estado).toBe("contactada");
      expect(patchData.consulta.notasAdmin).toBe("Llamar el martes con propuesta");

      const resGet2 = await getAdminConsultasPro(
        reqCtx("http://x/api/admin/consultas-pro", {
          method: "GET",
          headers: { cookie: cookieAdmin },
        }),
      );
      expect(resGet2.status).toBe(200);
      const data2 = (await resGet2.json()) as { consultas: Array<{ id: string; estado: string; notasAdmin: string | null }> };
      expect(data2.consultas[0]?.estado).toBe("contactada");
      expect(data2.consultas[0]?.notasAdmin).toBe("Llamar el martes con propuesta");

      const adminAstro = readFileSync("src/pages/admin.astro", "utf8");
      expect(adminAstro).toContain("notas_admin");
      expect(adminAstro).toContain("data-consulta-notas");
    } finally {
      if (prevAllow === undefined) delete process.env.ADMIN_ALLOWLIST_SUBS;
      else process.env.ADMIN_ALLOWLIST_SUBS = prevAllow;
    }
  });
});
