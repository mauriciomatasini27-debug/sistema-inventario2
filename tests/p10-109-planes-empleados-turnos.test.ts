import { beforeEach, describe, expect, it } from "vitest";
import { cupoEmpleadosEfectivo, normalizarPlanId } from "../src/modules/planes/catalogo.js";
import { crearInvitacion, decidirAceptacion } from "../src/modules/tenants/invitaciones.js";
import { invitarEmpleado } from "../src/modules/tenants/invitar-empleado.js";
import { calcular_checklist } from "../src/modules/onboarding/checklist.js";
import { limpiarConsultasProMemoria, crearConsultaPro, listarConsultasPro, actualizarConsultaPro } from "../src/lib/consultas-pro.js";
import { POST as postConsultaPro } from "../src/pages/api/consultas-pro.js";
import { POST as postRevocarEmpleado } from "../src/pages/api/invitations/revocar-empleado.js";
import { POST as postCambiarPlan } from "../src/pages/api/plan/cambiar.js";
import { POST as postInvitar } from "../src/pages/api/invitations/index.js";
import { POST as postAceptarInvitacion } from "../src/pages/api/invitations/accept.js";
import { leerSuscripcionActiva } from "../src/lib/repos/planes.js";
import { ctx } from "./helpers/ctx.js";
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
    expect(cupoEmpleadosEfectivo("pro", null)).toBeNull();
    expect(cupoEmpleadosEfectivo("pro", 4)).toBe(4);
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

  it("Plan Pro con cupoEmpleadosCustom=4 se preserva en leerSuscripcionActiva() y limita al 5to empleado; null es ilimitado", async () => {
    const tenantId = tenantPorDefecto();
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Distribuidora Pro",
      slug: "distribuidora-pro",
      estado: "activo",
      plan: "pro",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-pro",
      esDemo: false,
    });
    control.users.set("sub-dueno-pro", { googleSub: "sub-dueno-pro", email: "dueno@pro.test", emailVerificado: true });
    control.memberships.set("m-dueno", {
      id: "m-dueno",
      tenantId,
      googleSub: "sub-dueno-pro",
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    for (let i = 1; i <= 4; i++) {
      const sub = `sub-emp-${i}`;
      control.users.set(sub, { googleSub: sub, email: `emp${i}@pro.test`, emailVerificado: true });
      control.memberships.set(`m-emp-${i}`, {
        id: `m-emp-${i}`,
        tenantId,
        googleSub: sub,
        rol: "empleado",
        permisos: [],
        estado: "activo",
        puedeUsarBot: true,
      });
    }

    crearAlmacenSuscripciones().guardar("sub-pro-4", {
      id: "sub-pro-4",
      tenantId,
      planId: "pro",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "mercadopago",
      precioMensualArsCustom: 85000,
      cupoEmpleadosCustom: 4,
      mpInitPointPendiente: "https://mp.test/init/pro-4",
      desde: new Date("2026-12-01T00:00:00Z"),
    });

    const activa = await leerSuscripcionActiva(tenantId);
    expect(activa?.cupoEmpleadosCustom).toBe(4);
    expect(activa?.precioMensualArsCustom).toBe(85000);
    expect(activa?.mpInitPointPendiente).toBe("https://mp.test/init/pro-4");

    const sesDueno = crearSesion({ googleSub: "sub-dueno-pro", tenantId });
    const ahoraIso = new Date().toISOString();
    control.sessions.set(sesDueno.registro.idHash, {
      ...sesDueno.registro,
      lastSeenAt: ahoraIso,
      reauthAt: ahoraIso,
    });

    // Con 4 empleados activos y cupo=4, invitar un 5to empleado se bloquea (409 cupo_lleno).
    const resInv5 = await postInvitar(
      ctx("http://x/api/invitations", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sesDueno.idPlano}` },
        body: { intencion: "crear" },
      }),
    );
    expect(resInv5.status).toBe(409);
    const bodyInv5 = (await resInv5.json()) as { resultado: string };
    expect(bodyInv5.resultado).toBe("cupo_lleno");

    // Si existiera una invitación abierta previa, aceptar como 5to empleado también se bloquea (403).
    const { registro, tokenPlano } = crearInvitacion({
      tenantId,
      email: null,
      rol: "empleado",
      ahora: new Date(),
    });
    control.invitations.set(registro.tokenHash, { ...registro });
    control.users.set("sub-emp-5", { googleSub: "sub-emp-5", email: "emp5@pro.test", emailVerificado: true });
    const sesEmp5 = crearSesion({ googleSub: "sub-emp-5", tenantId: null });
    control.sessions.set(sesEmp5.registro.idHash, { ...sesEmp5.registro, lastSeenAt: ahoraIso });

    const resAcc5 = await postAceptarInvitacion(
      ctx("http://x/api/invitations/accept", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sesEmp5.idPlano}` },
        body: { token: tokenPlano },
      }),
    );
    expect(resAcc5.status).toBe(403);

    // Con cupoEmpleadosCustom: null (ilimitado), sí permite invitar y aceptar al 5to empleado.
    crearAlmacenSuscripciones().guardar("sub-pro-4", {
      id: "sub-pro-4",
      tenantId,
      planId: "pro",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "manual",
      precioMensualArsCustom: 85000,
      cupoEmpleadosCustom: null,
      mpInitPointPendiente: null,
      desde: new Date("2026-12-01T00:00:00Z"),
    });
    const activaIlimitada = await leerSuscripcionActiva(tenantId);
    expect(activaIlimitada?.cupoEmpleadosCustom).toBeNull();

    const resInvIlim = await postInvitar(
      ctx("http://x/api/invitations", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sesDueno.idPlano}` },
        body: { intencion: "crear" },
      }),
    );
    expect(resInvIlim.status).toBe(201);

    const resAccIlim = await postAceptarInvitacion(
      ctx("http://x/api/invitations/accept", {
        method: "POST",
        headers: { cookie: `__Host-sesion=${sesEmp5.idPlano}` },
        body: { token: tokenPlano },
      }),
    );
    expect(resAccIlim.status).toBe(201);
  });
});
