import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { fechaAR } from "../src/lib/fecha-ar.js";
import { PLANES_ARS, PLANES_EJEMPLO } from "../src/modules/planes/catalogo.js";
import { CUPO_ASISTENTE_POR_DEFECTO } from "../src/modules/ia/asistente.js";
import {
  ETIQUETAS_FEATURE,
  ORDEN_FEATURES,
  accionPlanDestino,
  avisoPruebaPanel,
  errorCambioPlan,
  estadoPrueba,
  estadoRetornoMp,
  formatearPrecioArs,
  mensajeErrorSuscripcionMp,
  vistaPlan,
} from "../src/lib/plan-panel.js";

const hoy = fechaAR(Date.parse("2026-10-17T12:00:00Z"));

function vista(planId: "basico" | "plus" | "pro" | null, usado: number) {
  return vistaPlan({ planId, catalogo: PLANES_EJEMPLO, consultasAsistenteMes: usado, hoy });
}

describe("plan-panel: cupo efectivo del asistente", () => {
  it("el tope por defecto es el mismo que usa crearAsistente", () => {
    expect(CUPO_ASISTENTE_POR_DEFECTO).toBe(100);
  });

  it("Plus incluye el asistente con cupo null y usa el tope por defecto", () => {
    const v = vista("plus", 37);
    expect(v.plan_id).toBe("plus");
    expect(v.nombre).toBe("Plus");
    expect(v.es_catalogo_ejemplo).toBe(true);
    expect(v.asistente).toMatchObject({
      incluido: true,
      usado: 37,
      cupo: CUPO_ASISTENTE_POR_DEFECTO,
      restante: 63,
      agotado: false,
      porcentaje: 37,
      reinicia_el: "2026-11-01",
    });
  });

  it("agotado cuando usado llega al cupo, restante 0 y porcentaje 100", () => {
    const v = vista("pro", CUPO_ASISTENTE_POR_DEFECTO);
    expect(v.asistente.agotado).toBe(true);
    expect(v.asistente.restante).toBe(0);
    expect(v.asistente.porcentaje).toBe(100);
    expect(v.asistente.explicacion).toContain("Llegaste al cupo del mes");
    expect(v.asistente.explicacion).toContain("1/11");
  });

  it("usado por encima del cupo: restante nunca negativo y porcentaje tope 100", () => {
    const v = vista("plus", CUPO_ASISTENTE_POR_DEFECTO + 25);
    expect(v.asistente.usado).toBe(125);
    expect(v.asistente.restante).toBe(0);
    expect(v.asistente.agotado).toBe(true);
    expect(v.asistente.porcentaje).toBe(100);
  });

  it("porcentaje redondea a entero", () => {
    const catalogo = PLANES_EJEMPLO.map((p) =>
      p.id === "plus" ? { ...p, cupos: { ...p.cupos, asistente_ia: 3 } } : p,
    );
    const v = vistaPlan({ planId: "plus", catalogo, consultasAsistenteMes: 1, hoy });
    expect(v.asistente.cupo).toBe(3);
    expect(v.asistente.porcentaje).toBe(33);
  });

  it("un cupo numérico del plan pisa el tope por defecto", () => {
    const catalogo = PLANES_EJEMPLO.map((p) =>
      p.id === "plus" ? { ...p, cupos: { ...p.cupos, asistente_ia: 50 } } : p,
    );
    const v = vistaPlan({ planId: "plus", catalogo, consultasAsistenteMes: 10, hoy });
    expect(v.asistente.cupo).toBe(50);
    expect(v.asistente.restante).toBe(40);
  });

  it("sin plan activo: nombre, no incluido y explicación", () => {
    const v = vista(null, 0);
    expect(v.plan_id).toBeNull();
    expect(v.nombre).toBe("Sin plan activo");
    expect(v.es_catalogo_ejemplo).toBe(false);
    expect(v.asistente.incluido).toBe(false);
    expect(v.asistente.cupo).toBe(0);
    expect(v.asistente.explicacion).toContain("Sin plan activo");
  });

  it("plan que no incluye el asistente: incluido false y explicación con el plan", () => {
    const v = vista("basico", 0);
    expect(v.nombre).toBe("Básico");
    expect(v.asistente.incluido).toBe(false);
    expect(v.asistente.cupo).toBe(0);
    expect(v.asistente.explicacion).toContain("Básico");
    expect(v.asistente.explicacion).toContain("no incluye");
  });
});

describe("plan-panel: features legibles", () => {
  it("lista todas las features del catálogo con etiqueta en español", () => {
    const v = vista("plus", 0);
    expect(v.features.map((f) => f.clave)).toEqual([...ORDEN_FEATURES]);
    for (const f of v.features) {
      expect(f.etiqueta, f.clave).toBe(ETIQUETAS_FEATURE[f.clave]);
      expect(f.etiqueta.length, f.clave).toBeGreaterThan(0);
    }
  });

  it("Básico no incluye asistente_ia pero sí nucleo; Plus incluye asistente_ia", () => {
    const basico = vista("basico", 0);
    expect(basico.features.find((f) => f.clave === "asistente_ia")?.incluida).toBe(false);
    expect(basico.features.find((f) => f.clave === "nucleo")?.incluida).toBe(true);
    const plus = vista("plus", 0);
    expect(plus.features.find((f) => f.clave === "asistente_ia")?.incluida).toBe(true);
  });
});

describe("plan-panel: reinicio de mes en hora Argentina", () => {
  it("reinicia el día 1 del mes siguiente", () => {
    expect(vistaPlan({ planId: "plus", catalogo: PLANES_EJEMPLO, consultasAsistenteMes: 0, hoy: fechaAR(Date.parse("2026-10-01T12:00:00Z")) }).asistente.reinicia_el).toBe("2026-11-01");
    expect(vistaPlan({ planId: "plus", catalogo: PLANES_EJEMPLO, consultasAsistenteMes: 0, hoy: fechaAR(Date.parse("2026-10-31T12:00:00Z")) }).asistente.reinicia_el).toBe("2026-11-01");
  });

  it("cruza el año desde diciembre", () => {
    const v = vistaPlan({ planId: "plus", catalogo: PLANES_EJEMPLO, consultasAsistenteMes: 0, hoy: fechaAR(Date.parse("2026-12-15T12:00:00Z")) });
    expect(v.asistente.reinicia_el).toBe("2027-01-01");
  });
});

describe("plan-panel: precios ARS y acción de suscripción/cambio", () => {
  it("formatea Pesos argentinos enteros con separador de miles", () => {
    expect(formatearPrecioArs(20000)).toBe("$ 20.000");
    expect(formatearPrecioArs(30000)).toBe("$ 30.000");
    expect(formatearPrecioArs(40000)).toBe("$ 40.000");
  });

  it("sin plan activo ofrece suscribirse vía MP con precio en ARS", () => {
    const accion = accionPlanDestino({
      planActualId: null,
      precioActualArs: null,
      destino: { id: "plus", nombre: "Plus", precio_mensual_ars: 30000 },
    });
    expect(accion).toEqual({
      tipo: "suscribir",
      etiqueta: "Suscribirse a Plus ($ 30.000/mes)",
    });
  });

  it("subir de plan ofrece suscripción vía MP; bajar ofrece cambio programado", () => {
    const subida = accionPlanDestino({
      planActualId: "basico",
      precioActualArs: 20000,
      destino: { id: "pro", nombre: "Pro", precio_mensual_ars: 40000 },
    });
    expect(subida).toEqual({
      tipo: "suscribir",
      etiqueta: "Subir a Pro ($ 40.000/mes)",
    });

    const bajada = accionPlanDestino({
      planActualId: "pro",
      precioActualArs: 40000,
      destino: { id: "basico", nombre: "Básico", precio_mensual_ars: 20000 },
    });
    expect(bajada).toEqual({
      tipo: "cambiar",
      etiqueta: "Cambiar a Básico ($ 20.000/mes)",
    });
  });

  it("traduce errores 503 y 502 de POST /api/plan/suscribir a mensajes claros", () => {
    expect(mensajeErrorSuscripcionMp("mp_sin_credenciales", 503)).toContain("Mercado Pago no está configurado");
    expect(mensajeErrorSuscripcionMp("mp_no_disponible", 502)).toContain("Mercado Pago");
    expect(mensajeErrorSuscripcionMp("base_no_disponible", 503)).toContain("base de datos");
    expect(mensajeErrorSuscripcionMp("Falta el email del Dueño para el cobro.", 422)).toBe(
      "Falta el email del Dueño para el cobro.",
    );
  });

  it("interpreta los parámetros de retorno de back_url de Mercado Pago", () => {
    expect(estadoRetornoMp("?seccion=plan")).toBeNull();
    expect(estadoRetornoMp("?seccion=plan&preapproval_id=pre-123")).toMatchObject({
      tipo: "confirmando",
      preapprovalId: "pre-123",
    });
    expect(estadoRetornoMp("?seccion=plan&preapproval_id=pre-123&status=authorized")).toMatchObject({
      tipo: "confirmando",
      preapprovalId: "pre-123",
    });
    expect(estadoRetornoMp("?seccion=plan&preapproval_id=pre-123&status=pending")).toMatchObject({
      tipo: "pendiente",
      preapprovalId: "pre-123",
    });
    expect(estadoRetornoMp("?seccion=plan&status=cancelled")).toMatchObject({
      tipo: "error",
      preapprovalId: null,
    });
    expect(estadoRetornoMp("?seccion=plan&preapproval_id=pre-123&status=rejected")).toMatchObject({
      tipo: "error",
      preapprovalId: "pre-123",
    });
  });
});

describe("plan-panel: estado de prueba gratis y avisos en /panel", () => {
  it("calcula prueba activa, último día, vencida, sin fecha y con suscripción activa", () => {
    expect(
      estadoPrueba({
        trialHasta: "2026-10-31T15:00:00.000Z",
        tieneSuscripcionActiva: false,
        hoy,
      }),
    ).toEqual({
      en_prueba: true,
      dias_restantes: 14,
      prueba_vencida: false,
      hasta: "2026-10-31",
    });

    expect(
      estadoPrueba({
        trialHasta: "2026-10-17T15:00:00.000Z",
        tieneSuscripcionActiva: false,
        hoy,
      }),
    ).toEqual({
      en_prueba: true,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: "2026-10-17",
    });

    expect(
      estadoPrueba({
        trialHasta: "2026-10-16T15:00:00.000Z",
        tieneSuscripcionActiva: false,
        hoy,
      }),
    ).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: true,
      hasta: "2026-10-16",
    });

    expect(
      estadoPrueba({
        trialHasta: "2026-10-10T15:00:00.000Z",
        tieneSuscripcionActiva: true,
        hoy,
      }),
    ).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: null,
    });

    expect(
      estadoPrueba({
        trialHasta: null,
        tieneSuscripcionActiva: false,
        hoy,
      }),
    ).toEqual({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: null,
    });
  });

  it("vistaPlan incluye el estado de prueba derivado", () => {
    const enPrueba = vistaPlan({
      planId: null,
      catalogo: PLANES_EJEMPLO,
      consultasAsistenteMes: 0,
      hoy,
      trialHasta: "2026-10-25T15:00:00.000Z",
      tieneSuscripcionActiva: false,
    });
    expect(enPrueba.prueba).toEqual({
      en_prueba: true,
      dias_restantes: 8,
      prueba_vencida: false,
      hasta: "2026-10-25",
    });
  });

  it("genera aviso discreto durante la prueba, guía de pago al vencer y null cuando no aplica", () => {
    const varios = avisoPruebaPanel({
      en_prueba: true,
      dias_restantes: 5,
      prueba_vencida: false,
      hasta: "2026-10-22" as ReturnType<typeof fechaAR>,
    });
    expect(varios).toMatchObject({
      tipo: "activa",
      href: "/panel/ajustes?seccion=plan",
    });
    expect(varios?.mensaje).toContain("5 días");

    const uno = avisoPruebaPanel({
      en_prueba: true,
      dias_restantes: 1,
      prueba_vencida: false,
      hasta: "2026-10-18" as ReturnType<typeof fechaAR>,
    });
    expect(uno?.mensaje).toContain("1 día");

    const ultimo = avisoPruebaPanel({
      en_prueba: true,
      dias_restantes: 0,
      prueba_vencida: false,
      hasta: hoy,
    });
    expect(ultimo?.mensaje).toContain("Hoy vence");

    const vencida = avisoPruebaPanel({
      en_prueba: false,
      dias_restantes: 0,
      prueba_vencida: true,
      hasta: "2026-10-16" as ReturnType<typeof fechaAR>,
    });
    expect(vencida).toMatchObject({
      tipo: "vencida",
      href: "/panel/ajustes?seccion=plan",
    });
    expect(vencida?.mensaje).toContain("Mercado Pago");
    expect(vencida?.mensaje.toLowerCase()).toContain("datos");

    expect(
      avisoPruebaPanel({
        en_prueba: false,
        dias_restantes: 0,
        prueba_vencida: false,
        hasta: null,
      }),
    ).toBeNull();
  });

  it("vistaPlan expone mp_init_point_pendiente solo cuando recibe un link no vacío", () => {
    const conLink = vistaPlan({
      planId: "pro",
      catalogo: PLANES_EJEMPLO,
      consultasAsistenteMes: 0,
      hoy,
      mpInitPointPendiente: "https://mp.test/init/pro",
    });
    expect(conLink.mp_init_point_pendiente).toBe("https://mp.test/init/pro");

    const sinLink = vistaPlan({
      planId: "pro",
      catalogo: PLANES_EJEMPLO,
      consultasAsistenteMes: 0,
      hoy,
      mpInitPointPendiente: null,
    });
    expect(sinLink.mp_init_point_pendiente).toBeUndefined();
    expect("mp_init_point_pendiente" in sinLink).toBe(false);
  });
});

describe("plan-panel: errorCambioPlan y cableado de AjustesPlan", () => {
  it("409 empleados_activos devuelve el mensaje del servidor y enlace a Panel empleados", () => {
    const res = errorCambioPlan(
      {
        error: "empleados_activos",
        message: "Quitá a tus empleados activos desde Panel empleados antes de pasar al Plan Básico.",
        empleados_activos: 2,
      },
      409,
    );
    expect(res).toEqual({
      mensaje: "Quitá a tus empleados activos desde Panel empleados antes de pasar al Plan Básico.",
      enlace: {
        href: "/panel/ajustes?seccion=usuarios",
        texto: "Ir a Panel empleados",
      },
    });
  });

  it("409 empleados_activos sin message usa texto claro por defecto", () => {
    const res = errorCambioPlan({ error: "empleados_activos" }, 409);
    expect(res.mensaje).toContain("Panel empleados");
    expect(res.enlace).toEqual({
      href: "/panel/ajustes?seccion=usuarios",
      texto: "Ir a Panel empleados",
    });
  });

  it("409 requiere_cobro y otros errores no agregan enlace a Panel empleados", () => {
    expect(errorCambioPlan({ error: "requiere_cobro" }, 409)).toEqual({
      mensaje: "Subir de plan necesita el cobro, que todavía no está disponible.",
    });
    expect(errorCambioPlan({ error: "sin_suscripcion" }, 409)).toEqual({
      mensaje: "sin_suscripcion",
    });
  });

  it("AjustesPlan.astro usa errorCambioPlan y renderiza el enlace en fijarEstadoAccion", () => {
    const astro = readFileSync(resolve(process.cwd(), "src/pages/panel/_secciones/AjustesPlan.astro"), "utf8");
    expect(astro).toContain("errorCambioPlan");
    expect(astro).toContain("document.createElement(\"a\")");
    expect(astro).toContain("a.href = enlace.href");
    expect(astro).toContain("a.textContent = enlace.texto");
  });

  it("Básico en PLANES_ARS muestra WhatsApp como no incluido en medidor y features", () => {
    const v = vistaPlan({
      planId: "basico",
      catalogo: PLANES_ARS,
      consultasAsistenteMes: 0,
      mensajesWhatsappMes: 0,
      hoy,
      estadoCobro: "activa",
    });
    expect(v.whatsapp.incluido).toBe(false);
    expect(v.whatsapp.cupo).toBeNull();
    expect(v.whatsapp.explicacion).toContain("no incluye WhatsApp");
    const featWa = v.features.find((f) => f.clave === "bot_consulta");
    expect(featWa?.incluida).toBe(false);
  });
});

describe("plan-panel: facturacion_arca según estadoCobro", () => {
  const tieneArca = (v: ReturnType<typeof vistaPlan>) =>
    v.features.find((f) => f.clave === "facturacion_arca")?.incluida;

  it("Plus en activa o gracia incluye facturacion_arca; Básico activo no", () => {
    for (const estadoCobro of ["activa", "gracia"] as const) {
      const v = vistaPlan({
        planId: "plus",
        catalogo: PLANES_ARS,
        consultasAsistenteMes: 0,
        hoy,
        estadoCobro,
      });
      expect(tieneArca(v), estadoCobro).toBe(true);
    }
    const basico = vistaPlan({
      planId: "basico",
      catalogo: PLANES_ARS,
      consultasAsistenteMes: 0,
      hoy,
      estadoCobro: "activa",
    });
    expect(tieneArca(basico)).toBe(false);
  });

  it("Plus bloquea facturacion_arca en prueba (activa y vencida), pendiente, mora, cancelada y null", () => {
    const casos = [
      { nombre: "prueba activa", estadoCobro: "prueba" as const, trialHasta: "2026-10-25" },
      { nombre: "prueba vencida", estadoCobro: "prueba" as const, trialHasta: "2026-10-16" },
      { nombre: "pendiente", estadoCobro: "pendiente" as const, trialHasta: null },
      { nombre: "mora", estadoCobro: "mora" as const, trialHasta: null },
      { nombre: "cancelada", estadoCobro: "cancelada" as const, trialHasta: null },
      { nombre: "sin estado", estadoCobro: null, trialHasta: null },
    ];
    for (const c of casos) {
      const v = vistaPlan({
        planId: "plus",
        catalogo: PLANES_ARS,
        consultasAsistenteMes: 0,
        hoy,
        estadoCobro: c.estadoCobro,
        trialHasta: c.trialHasta,
      });
      expect(tieneArca(v), c.nombre).toBe(false);
    }
  });
});
