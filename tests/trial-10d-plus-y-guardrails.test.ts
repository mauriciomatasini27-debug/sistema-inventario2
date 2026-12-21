import { beforeEach, describe, expect, it } from "vitest";
import { DIAS_PRUEBA_GRATIS } from "../src/modules/tenants/aprovisionar.js";
import { DIAS_PRUEBA_GRATIS_MP } from "../src/modules/ventas/bot-ventas.js";
import {
  COSTO_OCR_TRIAL_USD_CENTAVOS,
  CUPO_TRIAL_ASISTENTE_IA,
  CUPO_TRIAL_OCR,
  CUPO_TRIAL_WHATSAPP,
  cupoEmpleadosEfectivo,
  PLANES_ARS,
  TECHO_COSTO_TRIAL_USD_CENTAVOS,
} from "../src/modules/planes/catalogo.js";
import { COSTO_PLANTILLA_CENTAVOS as COSTO_ENVIO } from "../src/modules/whatsapp/envio.js";
import { COSTO_PLANTILLA_CENTAVOS as COSTO_TICKET } from "../src/modules/sales/ticket_share.js";
import {
  crearProveedorCobro,
  evaluarCupoConsultaBot,
  evaluarCupoOcrTrial,
  olvidarPlanesEnMemoria,
  planIncluye,
  registrarUsoOcrTrial,
  sumarCostoTecnicoTrialCentavos,
} from "../src/lib/repos/planes.js";
import { registrarConsultaBot } from "../src/lib/repos/bot-consultas.js";
import { crearAlmacenBotConsultas } from "../src/lib/repos/_almacen.js";
import { crearAsistente } from "../src/modules/ia/asistente.js";
import { ProveedorLLMFake } from "../src/modules/ia/proveedor.js";
import { RegistroUsoIAMemoria } from "../src/modules/ia/registro.js";
import { decidirAceptacion } from "../src/modules/tenants/invitaciones.js";
import type { FechaAR } from "../src/lib/fecha-ar.js";
import { vistaPlan } from "../src/lib/plan-panel.js";

describe("PR 1: Trial 10 días Plus acotado y guardrails de costo", () => {
  beforeEach(() => {
    olvidarPlanesEnMemoria();
    crearAlmacenBotConsultas().mapaVivo().clear();
  });

  it("fija duración base en 10 días, corrige COSTO_PLANTILLA_CENTAVOS a 3n y fija costo OCR en 5n", () => {
    expect(DIAS_PRUEBA_GRATIS).toBe(10);
    expect(DIAS_PRUEBA_GRATIS_MP).toBe(10);
    expect(COSTO_ENVIO).toBe(3n);
    expect(COSTO_TICKET).toBe(3n);
    expect(COSTO_OCR_TRIAL_USD_CENTAVOS).toBe(5n);
  });

  it("habilita allowlist Plus acotado durante estadoCobro=prueba en básico y bloquea ARCA", async () => {
    const tenantId = "t-trial-plus-acotado";
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "basico",
      origen: "manual",
      estadoCobro: "prueba",
    });

    expect(await planIncluye(tenantId, "bot_consulta")).toEqual({
      incluida: true,
      cupo: CUPO_TRIAL_WHATSAPP,
      planId: "basico",
    });
    expect(await planIncluye(tenantId, "asistente_ia")).toEqual({
      incluida: true,
      cupo: CUPO_TRIAL_ASISTENTE_IA,
      planId: "basico",
    });
    expect(await planIncluye(tenantId, "alertas_whatsapp")).toEqual({
      incluida: true,
      cupo: null,
      planId: "basico",
    });
    expect(await planIncluye(tenantId, "facturacion_arca")).toEqual({
      incluida: false,
      cupo: null,
      planId: "basico",
    });
    expect(cupoEmpleadosEfectivo("basico", null, { enPrueba: true })).toBe(2);
    expect(cupoEmpleadosEfectivo("basico")).toBe(0);
  });

  it("permite aceptar invitación de empleado en plan básico durante trial (enPrueba=true) y rechaza fuera de trial", () => {
    const inv = {
      tokenHash: "h1",
      tenantId: "t-emp",
      email: "emp@comercio.com",
      rol: "empleado" as const,
      permisos: [],
      estado: "pendiente" as const,
      expiraAt: "2027-01-01T00:00:00.000Z",
    };
    const ahora = new Date("2026-12-21T12:00:00.000Z");
    expect(
      decidirAceptacion({
        invitacion: inv,
        emailSesion: "emp@comercio.com",
        emailVerificado: true,
        ahora,
        miembrosActivos: 1,
        empleadosActivos: 0,
        plan: "basico",
        enPrueba: true,
      }),
    ).toEqual({ acepta: true });
    expect(
      decidirAceptacion({
        invitacion: inv,
        emailSesion: "emp@comercio.com",
        emailVerificado: true,
        ahora,
        miembrosActivos: 1,
        empleadosActivos: 0,
        plan: "basico",
        enPrueba: false,
      }),
    ).toEqual({ acepta: false, motivo: "cupo_plan" });
  });

  it("en trial cuenta consultas WA acumuladas entre meses distintos y corta en el cupo de 20", async () => {
    const tenantId = "t-trial-wa-cross-month";
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "basico",
      origen: "manual",
      estadoCobro: "prueba",
    });

    const finDiciembre = Date.parse("2026-12-30T15:00:00Z");
    const inicioEnero = Date.parse("2027-01-02T15:00:00Z");

    for (let i = 0; i < 12; i++) {
      await registrarConsultaBot({
        tenantId,
        numeroE164: "+5491155550000",
        wamid: `wamid-dic-${i}`,
        ahoraMs: finDiciembre + i * 1000,
      });
    }
    for (let i = 0; i < 8; i++) {
      await registrarConsultaBot({
        tenantId,
        numeroE164: "+5491155550000",
        wamid: `wamid-ene-${i}`,
        ahoraMs: inicioEnero + i * 1000,
      });
    }

    const res = await evaluarCupoConsultaBot({ tenantId, ahoraMs: inicioEnero + 60_000 });
    expect(res.tipo).toBe("agotado");
    if (res.tipo === "agotado") {
      expect(res.usado).toBe(20);
      expect(res.cupo).toBe(CUPO_TRIAL_WHATSAPP);
    }
  });

  it("en trial el Asistente IA usa usoTotal sin reinicio el día 1 del mes", async () => {
    const registro = new RegistroUsoIAMemoria();
    const tenantId = "t-trial-ia-cross-month";
    for (let i = 0; i < 10; i++) {
      await registro.registrar({
        tenantId,
        mes: "2026-12",
        tokensEntrada: 50,
        tokensSalida: 50,
        costoCentavos: 1,
      });
    }
    for (let i = 0; i < 5; i++) {
      await registro.registrar({
        tenantId,
        mes: "2027-01",
        tokensEntrada: 50,
        tokensSalida: 50,
        costoCentavos: 1,
      });
    }
    const asistente = crearAsistente({
      proveedor: new ProveedorLLMFake(),
      registro,
      cupoConsultasPorMes: CUPO_TRIAL_ASISTENTE_IA,
      mesActual: () => "2027-01",
      enPrueba: true,
    });
    const resp = await asistente.preguntar({ tenantId, rol: "dueno" }, "cuanto vendi hoy");
    expect(resp.rechazada).toBe(true);
    expect(resp.motivo).toBe("sin_cupo");
  });

  it("acota OCR en trial a 5 comprobantes, imputa 5n por OCR y corta por techo técnico de 65n", async () => {
    const tenantId = "t-trial-ocr-cap";
    await crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: "plus",
      origen: "manual",
      estadoCobro: "prueba",
    });

    const ahoraMs = Date.parse("2026-12-21T15:00:00Z");
    for (let i = 0; i < CUPO_TRIAL_OCR; i++) {
      const pre = await evaluarCupoOcrTrial(tenantId);
      expect(pre.permitido).toBe(true);
      await registrarUsoOcrTrial(tenantId, ahoraMs + i * 1000);
    }

    expect(await sumarCostoTecnicoTrialCentavos(tenantId)).toBe(BigInt(CUPO_TRIAL_OCR) * COSTO_OCR_TRIAL_USD_CENTAVOS);
    const bloqueado = await evaluarCupoOcrTrial(tenantId);
    expect(bloqueado.permitido).toBe(false);
    expect(bloqueado.usado).toBe(CUPO_TRIAL_OCR);
    expect(bloqueado.cupo).toBe(CUPO_TRIAL_OCR);
    expect(TECHO_COSTO_TRIAL_USD_CENTAVOS).toBe(65n);
  });

  it("vistaPlan refleja perfil Plus acotado en /panel/plan durante trial activo sobre plan básico", () => {
    const vista = vistaPlan({
      planId: "basico",
      catalogo: PLANES_ARS,
      consultasAsistenteMes: 3,
      mensajesWhatsappMes: 4,
      hoy: "2026-12-21" as FechaAR,
      trialHasta: "2026-12-31T00:00:00.000Z",
      estadoCobro: "prueba",
    });
    expect(vista.whatsapp.incluido).toBe(true);
    expect(vista.whatsapp.cupo).toBe(CUPO_TRIAL_WHATSAPP);
    expect(vista.asistente.incluido).toBe(true);
    expect(vista.asistente.cupo).toBe(CUPO_TRIAL_ASISTENTE_IA);
    expect(vista.features.find((f) => f.clave === "facturacion_arca")?.incluida).toBe(false);
  });
});
