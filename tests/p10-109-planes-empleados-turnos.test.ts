import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cupoEmpleadosEfectivo, normalizarPlanId } from "../src/modules/planes/catalogo.js";
import { crearInvitacion, decidirAceptacion } from "../src/modules/tenants/invitaciones.js";
import { invitarEmpleado } from "../src/modules/tenants/invitar-empleado.js";
import { calcular_checklist } from "../src/modules/onboarding/checklist.js";
import { limpiarConsultasProMemoria, crearConsultaPro, listarConsultasPro, actualizarConsultaPro } from "../src/lib/consultas-pro.js";
import { POST as postConsultaPro, resetRateLimitConsultasPro } from "../src/pages/api/consultas-pro.js";
import { GET as getAdminConsultasPro, PATCH as patchAdminConsultasPro } from "../src/pages/api/admin/consultas-pro.js";
import { POST as postRevocarEmpleado } from "../src/pages/api/invitations/revocar-empleado.js";
import { POST as postCambiarPlan } from "../src/pages/api/plan/cambiar.js";
import { GET as getResumenPlan } from "../src/pages/api/plan/resumen.js";
import { GET as getInvitations, POST as postInvitar, DELETE as deleteInvitations } from "../src/pages/api/invitations/index.js";
import { POST as postAdminTenantPlan } from "../src/pages/api/admin/tenants/plan.js";
import { POST as postAceptarInvitacion } from "../src/pages/api/invitations/accept.js";
import { leerSuscripcionActiva } from "../src/lib/repos/planes.js";
import { ctx } from "./helpers/ctx.js";
import { control } from "../src/lib/store.js";
import { contarEmpleadosActivos } from "../src/lib/control.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { abrirTurno, listarTurnosPendientes } from "../src/lib/repos/caja.js";
import { crearAlmacenSuscripciones, crearAlmacenTurnos } from "../src/lib/repos/_almacen.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { gateTenantDatos, MENSAJE_SUSPENDIDO, MENSAJE_SUSPENDIDO_NEUTRO, tenantPorDefecto } from "../src/lib/tenant-context.js";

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
    const bad = await postConsultaPro(ctx("http://x/api/consultas-pro", { body: { nombre: "Ana", comercio: "K", mensaje: "hola mundo" } }));
    expect(bad.status).toBe(422);

    const ok = await postConsultaPro(
      ctx("http://x/api/consultas-pro", {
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
      ctx("http://x/api/invitations/revocar-empleado", {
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
      const res = await postConsultaPro(ctx("http://x/api/consultas-pro", { headers: ip1, body }));
      expect(res.status).toBe(201);
    }
    const bloqueada = await postConsultaPro(ctx("http://x/api/consultas-pro", { headers: ip1, body }));
    expect(bloqueada.status).toBe(429);
    const err = (await bloqueada.json()) as { error?: string };
    expect(err.error).toBeTruthy();

    // Otra IP no queda bloqueada por el cupo de ip1.
    const otraIp = await postConsultaPro(
      ctx("http://x/api/consultas-pro", { headers: { "x-forwarded-for": "203.0.113.11" }, body }),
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
      ctx("http://x/api/plan/cambiar", {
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
        ctx("http://x/api/admin/consultas-pro", {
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
        ctx("http://x/api/admin/consultas-pro", {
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
        ctx("http://x/api/admin/consultas-pro", {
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
        ctx("http://x/api/admin/consultas-pro", {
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
    expect(activaIlimitada?.cupoEmpleadosCustom ?? null).toBeNull();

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

  it("contarEmpleadosActivos cuenta solo empleados activos del tenant indicado", () => {
    control.memberships.set("m1", { id: "m1", tenantId: "t1", googleSub: "s1", rol: "dueno", permisos: [], estado: "activo", puedeUsarBot: true });
    control.memberships.set("m2", { id: "m2", tenantId: "t1", googleSub: "s2", rol: "empleado", permisos: [], estado: "activo", puedeUsarBot: true });
    control.memberships.set("m3", { id: "m3", tenantId: "t1", googleSub: "s3", rol: "empleado", permisos: [], estado: "activo", puedeUsarBot: true });
    control.memberships.set("m4", { id: "m4", tenantId: "t1", googleSub: "s4", rol: "empleado", permisos: [], estado: "revocado", puedeUsarBot: true });
    control.memberships.set("m5", { id: "m5", tenantId: "t2", googleSub: "s5", rol: "empleado", permisos: [], estado: "activo", puedeUsarBot: true });

    expect(contarEmpleadosActivos("t1")).toBe(2);
    expect(contarEmpleadosActivos("t2")).toBe(1);
    expect(contarEmpleadosActivos("t-inexistente")).toBe(0);
  });

  it("dos llamadas concurrentes a POST /api/invitations/accept con el mismo token devuelven 201 y 410 (solo 1 membership)", async () => {
    const tenantId = "t-conc-1";
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Comercio Concurrente",
      slug: "comercio-concurrente",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-conc",
      esDemo: false,
    });
    control.memberships.set("m-dueno-conc", {
      id: "m-dueno-conc",
      tenantId,
      googleSub: "sub-dueno-conc",
      rol: "dueno",
      permisos: [],
      estado: "activo",
    });

    const { registro, tokenPlano } = crearInvitacion({
      tenantId,
      email: null,
      rol: "empleado",
      ahora: new Date(),
    });
    control.invitations.set(registro.tokenHash, { ...registro });

    const ahoraIso = new Date().toISOString();
    control.users.set("sub-conc-a", { googleSub: "sub-conc-a", email: "empa@test.com", emailVerificado: true });
    control.users.set("sub-conc-b", { googleSub: "sub-conc-b", email: "empb@test.com", emailVerificado: true });

    const sesA = crearSesion({ googleSub: "sub-conc-a", tenantId: null });
    const sesB = crearSesion({ googleSub: "sub-conc-b", tenantId: null });
    control.sessions.set(sesA.registro.idHash, { ...sesA.registro, lastSeenAt: ahoraIso });
    control.sessions.set(sesB.registro.idHash, { ...sesB.registro, lastSeenAt: ahoraIso });

    const [resA, resB] = await Promise.all([
      postAceptarInvitacion(
        ctx("http://x/api/invitations/accept", {
          method: "POST",
          headers: { cookie: `__Host-sesion=${sesA.idPlano}` },
          body: { token: tokenPlano },
        }),
      ),
      postAceptarInvitacion(
        ctx("http://x/api/invitations/accept", {
          method: "POST",
          headers: { cookie: `__Host-sesion=${sesB.idPlano}` },
          body: { token: tokenPlano },
        }),
      ),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 410]);
    expect(contarEmpleadosActivos(tenantId)).toBe(1);
  });

  it("src/pages/panel/ajustes.astro muestra la etiqueta 'Panel empleados' manteniendo ?seccion=usuarios", () => {
    const ajustes = readFileSync(resolve(process.cwd(), "src/pages/panel/ajustes.astro"), "utf8");
    expect(ajustes).toContain('etiqueta: "Panel empleados"');
    expect(ajustes).toContain("/panel/ajustes?seccion=usuarios");
  });

  it("GET /api/plan/resumen expone mp_init_point_pendiente al Dueño solo si estadoCobro=pendiente y devuelve 403 a Empleado", async () => {
    const tenantId = tenantPorDefecto();
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Comercio Pro MP",
      slug: "comercio-pro-mp",
      estado: "activo",
      plan: "pro",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-mp",
      esDemo: false,
    });
    control.users.set("sub-dueno-mp", { googleSub: "sub-dueno-mp", email: "dueno@mp.test", emailVerificado: true });
    control.memberships.set("m-dueno-mp", {
      id: "m-dueno-mp",
      tenantId,
      googleSub: "sub-dueno-mp",
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    control.users.set("sub-emp-mp", { googleSub: "sub-emp-mp", email: "emp@mp.test", emailVerificado: true });
    control.memberships.set("m-emp-mp", {
      id: "m-emp-mp",
      tenantId,
      googleSub: "sub-emp-mp",
      rol: "empleado",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });

    const ahoraIso = new Date().toISOString();
    const sesDueno = crearSesion({ googleSub: "sub-dueno-mp", tenantId });
    control.sessions.set(sesDueno.registro.idHash, { ...sesDueno.registro, lastSeenAt: ahoraIso });
    const sesEmp = crearSesion({ googleSub: "sub-emp-mp", tenantId });
    control.sessions.set(sesEmp.registro.idHash, { ...sesEmp.registro, lastSeenAt: ahoraIso });

    crearAlmacenSuscripciones().guardar("sub-pro-pend", {
      id: "sub-pro-pend",
      tenantId,
      planId: "pro",
      estado: "activa",
      estadoCobro: "pendiente",
      proveedor: "mercadopago",
      precioMensualArsCustom: 90000,
      cupoEmpleadosCustom: 5,
      mpInitPointPendiente: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_plan_id=pro-123",
      desde: new Date("2026-12-01T00:00:00Z"),
    });

    const resPendiente = (await getResumenPlan(
      ctx("http://x/api/plan/resumen", { headers: { cookie: `__Host-sesion=${sesDueno.idPlano}` } }),
    )) as Response;
    expect(resPendiente.status).toBe(200);
    const bodyPendiente = (await resPendiente.json()) as { mp_init_point_pendiente?: string };
    expect(bodyPendiente.mp_init_point_pendiente).toBe(
      "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_plan_id=pro-123",
    );

    const resEmpleado = (await getResumenPlan(
      ctx("http://x/api/plan/resumen", { headers: { cookie: `__Host-sesion=${sesEmp.idPlano}` } }),
    )) as Response;
    expect(resEmpleado.status).toBe(403);

    crearAlmacenSuscripciones().guardar("sub-pro-pend", {
      id: "sub-pro-pend",
      tenantId,
      planId: "pro",
      estado: "activa",
      estadoCobro: "activa",
      proveedor: "mercadopago",
      precioMensualArsCustom: 90000,
      cupoEmpleadosCustom: 5,
      mpInitPointPendiente: "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_plan_id=pro-123",
      desde: new Date("2026-12-01T00:00:00Z"),
    });

    const resActiva = (await getResumenPlan(
      ctx("http://x/api/plan/resumen", { headers: { cookie: `__Host-sesion=${sesDueno.idPlano}` } }),
    )) as Response;
    expect(resActiva.status).toBe(200);
    const bodyActiva = (await resActiva.json()) as Record<string, unknown>;
    expect(bodyActiva.mp_init_point_pendiente).toBeUndefined();
    expect("mp_init_point_pendiente" in bodyActiva).toBe(false);
  });

  it("AjustesPlan.astro cablea mp_init_point_pendiente con el botón 'Completar suscripción Plan Pro en Mercado Pago'", () => {
    const astro = readFileSync(resolve(process.cwd(), "src/pages/panel/_secciones/AjustesPlan.astro"), "utf8");
    expect(astro).toContain("mp_init_point_pendiente");
    expect(astro).toContain("Completar suscripción Plan Pro en Mercado Pago");
  });

  it("Borde aislamiento entre tenants: Dueño de Tenant A recibe 404 al revocar empleado o cancelar invitación de Tenant B", async () => {
    const tenantA = tenantPorDefecto();
    control.tenants.set(tenantA, {
      id: tenantA,
      nombreComercio: "Comercio A",
      slug: "comercio-a",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-a",
      esDemo: false,
    });
    control.tenants.set("t-iso-b", {
      id: "t-iso-b",
      nombreComercio: "Comercio B",
      slug: "comercio-b",
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-b",
      esDemo: false,
    });
    control.memberships.set("m-dueno-a", {
      id: "m-dueno-a",
      tenantId: tenantA,
      googleSub: "sub-dueno-a",
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    control.memberships.set("m-emp-b", {
      id: "m-emp-b",
      tenantId: "t-iso-b",
      googleSub: "sub-emp-b",
      rol: "empleado",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    control.invitations.set("hash-inv-b", {
      tokenHash: "hash-inv-b",
      tenantId: "t-iso-b",
      email: "otro@b.test",
      rol: "empleado",
      permisos: [],
      estado: "pendiente",
      expiraAt: "2026-12-20T00:00:00.000Z",
    });

    const sesDuenoA = crearSesion({ googleSub: "sub-dueno-a", tenantId: tenantA });
    control.sessions.set(sesDuenoA.registro.idHash, { ...sesDuenoA.registro, lastSeenAt: new Date().toISOString() });
    const cookieA = `__Host-sesion=${sesDuenoA.idPlano}`;

    const resRevocar = (await postRevocarEmpleado(
      ctx("http://x/api/invitations/revocar-empleado", {
        method: "POST",
        headers: { cookie: cookieA },
        body: { google_sub: "sub-emp-b" },
      }),
    )) as Response;
    expect(resRevocar.status).toBe(404);
    expect(control.memberships.get("m-emp-b")?.estado).toBe("activo");

    const resCancelar = (await deleteInvitations(
      ctx("http://x/api/invitations", {
        method: "DELETE",
        headers: { cookie: cookieA },
        body: { token_hash: "hash-inv-b" },
      }),
    )) as Response;
    expect(resCancelar.status).toBe(404);
    expect(control.invitations.get("hash-inv-b")?.estado).toBe("pendiente");
  });

  it("Borde permisos por rol: Empleado recibe 403 en revocar/cancelar y texto neutro en gateTenantDatos con mora", async () => {
    const tenantId = tenantPorDefecto();
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: "Comercio Mora",
      slug: "comercio-mora",
      estado: "suspendido",
      suspensionTipo: "mora",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-rol",
      esDemo: false,
    });
    control.memberships.set("m-d-rol", {
      id: "m-d-rol",
      tenantId,
      googleSub: "sub-dueno-rol",
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    control.memberships.set("m-e-rol", {
      id: "m-e-rol",
      tenantId,
      googleSub: "sub-emp-rol",
      rol: "empleado",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });

    const ahoraIso = new Date().toISOString();
    const sesDueno = crearSesion({ googleSub: "sub-dueno-rol", tenantId });
    control.sessions.set(sesDueno.registro.idHash, { ...sesDueno.registro, lastSeenAt: ahoraIso });
    const sesEmp = crearSesion({ googleSub: "sub-emp-rol", tenantId });
    control.sessions.set(sesEmp.registro.idHash, { ...sesEmp.registro, lastSeenAt: ahoraIso });

    const cookieEmp = `__Host-sesion=${sesEmp.idPlano}`;
    const cookieDueno = `__Host-sesion=${sesDueno.idPlano}`;

    const resRevocarEmp = (await postRevocarEmpleado(
      ctx("http://x/api/invitations/revocar-empleado", {
        method: "POST",
        headers: { cookie: cookieEmp },
        body: { google_sub: "sub-emp-rol" },
      }),
    )) as Response;
    expect(resRevocarEmp.status).toBe(403);

    const resCancelarEmp = (await deleteInvitations(
      ctx("http://x/api/invitations", {
        method: "DELETE",
        headers: { cookie: cookieEmp },
        body: { token_hash: "hash-cualquiera" },
      }),
    )) as Response;
    expect(resCancelarEmp.status).toBe(403);

    const gateEmp = gateTenantDatos(
      new Request("http://x/api/panel", { method: "POST", headers: { cookie: cookieEmp } }),
      "/api/panel",
    );
    expect(gateEmp?.ok).toBe(false);
    if (gateEmp && !gateEmp.ok) {
      expect(gateEmp.respuesta.status).toBe(403);
      const bodyEmp = (await gateEmp.respuesta.json()) as { error: string };
      expect(bodyEmp.error).toBe(MENSAJE_SUSPENDIDO_NEUTRO);
      expect(bodyEmp.error.toLowerCase()).not.toContain("falta de pago");
    }

    const gateDueno = gateTenantDatos(
      new Request("http://x/api/panel", { method: "POST", headers: { cookie: cookieDueno } }),
      "/api/panel",
    );
    expect(gateDueno?.ok).toBe(false);
    if (gateDueno && !gateDueno.ok) {
      expect(gateDueno.respuesta.status).toBe(403);
      const bodyDueno = (await gateDueno.respuesta.json()) as { error: string };
      expect(bodyDueno.error).toBe(MENSAJE_SUSPENDIDO);
    }
  });

  it("Borde estado vacío: GET /api/admin/consultas-pro y GET /api/invitations devuelven listas vacías", async () => {
    const prevAllow = process.env.ADMIN_ALLOWLIST_SUBS;
    process.env.ADMIN_ALLOWLIST_SUBS = "admin-vacio-1";
    try {
      const ahoraIso = new Date().toISOString();
      const sesAdmin = crearSesion({ googleSub: "admin-vacio-1", tenantId: null });
      control.sessions.set(sesAdmin.registro.idHash, { ...sesAdmin.registro, lastSeenAt: ahoraIso, reauthAt: ahoraIso });

      const resConsultas = (await getAdminConsultasPro(
        ctx("http://x/api/admin/consultas-pro", {
          method: "GET",
          headers: { cookie: `__Host-sesion=${sesAdmin.idPlano}` },
        }),
      )) as Response;
      expect(resConsultas.status).toBe(200);
      expect(await resConsultas.json()).toEqual({ consultas: [] });

      const tenantId = tenantPorDefecto();
      control.tenants.set(tenantId, {
        id: tenantId,
        nombreComercio: "Comercio Vacío",
        slug: "comercio-vacio",
        estado: "activo",
        plan: "plus",
        moneda: "ARS",
        ownerGoogleSub: "sub-dueno-vacio",
        esDemo: false,
      });
      control.memberships.set("m-d-vacio", {
        id: "m-d-vacio",
        tenantId,
        googleSub: "sub-dueno-vacio",
        rol: "dueno",
        permisos: [],
        estado: "activo",
        puedeUsarBot: true,
      });
      const sesDueno = crearSesion({ googleSub: "sub-dueno-vacio", tenantId });
      control.sessions.set(sesDueno.registro.idHash, { ...sesDueno.registro, lastSeenAt: ahoraIso });

      const resInv = (await getInvitations(
        ctx("http://x/api/invitations", {
          method: "GET",
          headers: { cookie: `__Host-sesion=${sesDueno.idPlano}` },
        }),
      )) as Response;
      expect(resInv.status).toBe(200);
      const bodyInv = (await resInv.json()) as { turnos_activos: unknown[] };
      expect(bodyInv.turnos_activos).toEqual([]);
    } finally {
      if (prevAllow === undefined) delete process.env.ADMIN_ALLOWLIST_SUBS;
      else process.env.ADMIN_ALLOWLIST_SUBS = prevAllow;
    }
  });

  it("Borde fallo 502 de proveedor externo: POST /api/admin/tenants/plan con MP fallando devuelve 502 sin mutar el plan", async () => {
    const prevAllow = process.env.ADMIN_ALLOWLIST_SUBS;
    const prevMpToken = process.env.MP_ACCESS_TOKEN;
    process.env.ADMIN_ALLOWLIST_SUBS = "admin-mp-502";
    process.env.MP_ACCESS_TOKEN = "mp-test-token";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "upstream error" }), { status: 500 })),
    );

    try {
      const tenantId = "t-mp-502";
      control.tenants.set(tenantId, {
        id: tenantId,
        nombreComercio: "Comercio MP 502",
        slug: "comercio-mp-502",
        estado: "activo",
        plan: "basico",
        moneda: "ARS",
        ownerGoogleSub: "sub-dueno-502",
        esDemo: false,
      });
      control.users.set("sub-dueno-502", { googleSub: "sub-dueno-502", email: "dueno502@test.com", emailVerificado: true });

      const ahoraIso = new Date().toISOString();
      const sesAdmin = crearSesion({ googleSub: "admin-mp-502", tenantId: null });
      control.sessions.set(sesAdmin.registro.idHash, { ...sesAdmin.registro, lastSeenAt: ahoraIso, reauthAt: ahoraIso });

      const res = (await postAdminTenantPlan(
        ctx("http://x/api/admin/tenants/plan", {
          method: "POST",
          headers: { cookie: `__Host-sesion=${sesAdmin.idPlano}` },
          body: {
            tenant_id: tenantId,
            plan: "pro",
            origen: "mercadopago",
            precio_mensual_ars_custom: 50000,
          },
        }),
      )) as Response;

      expect(res.status).toBe(502);
      expect(control.tenants.get(tenantId)?.plan).toBe("basico");
    } finally {
      vi.unstubAllGlobals();
      if (prevAllow === undefined) delete process.env.ADMIN_ALLOWLIST_SUBS;
      else process.env.ADMIN_ALLOWLIST_SUBS = prevAllow;
      if (prevMpToken === undefined) delete process.env.MP_ACCESS_TOKEN;
      else process.env.MP_ACCESS_TOKEN = prevMpToken;
    }
  });
});
