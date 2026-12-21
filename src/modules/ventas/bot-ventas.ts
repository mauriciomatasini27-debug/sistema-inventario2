import { planDe, resolverCatalogo, type PlanId } from "../planes/catalogo.js";
import { construir_botones, construir_texto, type PayloadEnvio } from "../whatsapp/envio.js";
import {
  textoOpcional,
  type ParcheProspectoBot,
  type PasoBotVentas,
  type Prospecto,
} from "./prospecto.js";

export const PREFIJO_BOTON_VENTAS = "ventas:" as const;

export const RUBROS_DEMO = ["kiosco", "ferreteria", "otro"] as const;
export type RubroDemo = (typeof RUBROS_DEMO)[number];

export const BOTONES_RUBRO = [
  { id: "ventas:rubro:kiosco", titulo: "Kiosco / Almacén" },
  { id: "ventas:rubro:ferreteria", titulo: "Ferretería" },
  { id: "ventas:rubro:otro", titulo: "Otro rubro" },
] as const;

export const BOTON_DEMO_RESUMEN = { id: "ventas:demo:resumen", titulo: "Ver resumen ventas" } as const;

export const BOTONES_PLAN: ReadonlyArray<{ readonly id: `ventas:plan:${PlanId}`; readonly titulo: string }> = [
  { id: "ventas:plan:basico", titulo: "Básico" },
  { id: "ventas:plan:plus", titulo: "Plus" },
  { id: "ventas:plan:pro", titulo: "Pro (a medida)" },
];

function formatearArs(monto: number): string {
  return `$${monto.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

function textoCatalogoPlanes(): string {
  const catalogo = resolverCatalogo();
  const basico = planDe(catalogo, "basico");
  const plus = planDe(catalogo, "plus");
  const pro = planDe(catalogo, "pro");
  return (
    `Elegí tu plan para empezar con ${DIAS_PRUEBA_GRATIS_MP} días gratis:\n` +
    `• ${basico.nombre}: ${formatearArs(basico.precioMensualArs)}/mes\n` +
    `• ${plus.nombre}: ${formatearArs(plus.precioMensualArs)}/mes\n` +
    `• ${pro.nombre}: desde ${formatearArs(pro.precioMensualArs)}/mes (a medida)`
  );
}

interface DemoPorRubro {
  readonly etiqueta: string;
  readonly alertaStock: string;
  readonly resumenVentas: string;
}

const DEMO_POR_RUBRO: Record<RubroDemo, DemoPorRubro> = {
  kiosco: {
    etiqueta: "Kiosco / Almacén",
    alertaStock:
      "Alerta de stock bajo (ejemplo Kiosco / Almacén): Alfajor Triple Chocolate — quedan 3 u. (mínimo 12 u.) · Gaseosa Cola 500ml — quedan 4 u. (mínimo 15 u.).",
    resumenVentas:
      "Resumen de ventas del día (ejemplo Kiosco / Almacén): 42 ventas · $158.400 · Ticket promedio $3.771 · Más vendido: Gaseosa Cola 500ml.",
  },
  ferreteria: {
    etiqueta: "Ferretería",
    alertaStock:
      "Alerta de stock bajo (ejemplo Ferretería): Cinta aisladora 10m — quedan 4 u. (mínimo 15 u.) · Tornillo autoperforante x100 — quedan 2 cajas (mínimo 8).",
    resumenVentas:
      "Resumen de ventas del día (ejemplo Ferretería): 27 ventas · $246.900 · Ticket promedio $9.144 · Más vendido: Disco de corte 115mm.",
  },
  otro: {
    etiqueta: "tu comercio",
    alertaStock:
      "Alerta de stock bajo (ejemplo): Producto estrella — quedan 3 u. (mínimo 10 u.) · Insumo de alta rotación — quedan 2 u. (mínimo 8 u.).",
    resumenVentas:
      "Resumen de ventas del día (ejemplo): 31 ventas · $189.000 · Ticket promedio $6.096 · Margen estimado 32%.",
  },
};

export function esBotonVentas(botonId: string | null): boolean {
  return typeof botonId === "string" && botonId.startsWith(PREFIJO_BOTON_VENTAS);
}

function limpiarNombre(texto: string): string | null {
  const limpio = textoOpcional(texto);
  if (!limpio) return null;
  const sinPrefijo = limpio.replace(/^(?:hola[,!\s]*)?(?:me llamo|mi nombre es|soy)\s+/i, "").trim();
  const resultado = sinPrefijo.length > 0 ? sinPrefijo : limpio;
  return resultado.slice(0, 60);
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function parsearEmail(botonId: string | null, texto: string): string | null {
  if (botonId) return null;
  const limpio = textoOpcional(texto)?.toLowerCase();
  if (!limpio || limpio.length > 254) return null;
  return EMAIL_REGEX.test(limpio) ? limpio : null;
}

function parsearPlanElegido(botonId: string | null, texto: string): PlanId | null {
  if (botonId?.startsWith("ventas:plan:")) {
    const id = botonId.slice("ventas:plan:".length);
    if (id === "basico" || id === "plus" || id === "pro") return id;
    return null;
  }
  if (botonId) return null;
  const limpio = textoOpcional(texto)?.toLowerCase();
  if (!limpio) return null;
  if (limpio === "pro" || /^plan\s+pro$/.test(limpio)) return "pro";
  if (limpio === "plus" || /^plan\s+plus$/.test(limpio)) return "plus";
  if (limpio === "basico" || limpio === "básico" || /^plan\s+b[aá]sico$/.test(limpio)) return "basico";
  return null;
}

function parsearRubro(botonId: string | null, texto: string): string | null {
  if (botonId?.startsWith("ventas:rubro:")) {
    const clave = botonId.slice("ventas:rubro:".length);
    if ((RUBROS_DEMO as readonly string[]).includes(clave)) return clave;
    return null;
  }
  if (botonId) return null;
  const limpio = textoOpcional(texto);
  if (!limpio) return null;
  const lower = limpio.toLowerCase();
  if (lower.includes("kiosco") || lower.includes("almac")) return "kiosco";
  if (lower.includes("ferreter")) return "ferreteria";
  return limpio.slice(0, 60);
}

function plantillaDemoDe(rubro: string | null): DemoPorRubro {
  if (rubro === "kiosco" || rubro === "ferreteria" || rubro === "otro") {
    return DEMO_POR_RUBRO[rubro];
  }
  return DEMO_POR_RUBRO.otro;
}

function payloadPedirRubro(nombre: string): PayloadEnvio {
  return construir_botones(`¡Gusto conocerte, ${nombre}! ¿De qué rubro es tu comercio?`, BOTONES_RUBRO);
}

function payloadAlertaStockDemo(rubro: string | null): PayloadEnvio {
  const demo = plantillaDemoDe(rubro);
  return construir_botones(
    `Así te avisa ModoOps en vivo cuando falta mercadería:\n\n${demo.alertaStock}`,
    [BOTON_DEMO_RESUMEN],
  );
}

function payloadResumenVentasDemo(rubro: string | null): PayloadEnvio {
  const demo = plantillaDemoDe(rubro);
  return construir_botones(
    `Y así recibís el cierre del día en segundos:\n\n${demo.resumenVentas}\n\n${textoCatalogoPlanes()}`,
    BOTONES_PLAN,
  );
}

export interface EntradaBotVentas {
  readonly prospecto: Prospecto;
  readonly texto: string;
  readonly botonId: string | null;
  readonly ahoraIso: string;
}

export const DIAS_PRUEBA_GRATIS_MP = 10 as const;

function planAutoservicioDe(planElegido: PlanId | null): "basico" | "plus" {
  return planElegido === "plus" ? "plus" : "basico";
}

export type EfectoBotVentas =
  | { readonly tipo: "crear_consulta_pro" }
  | { readonly tipo: "crear_preapproval_mp"; readonly email: string; readonly planId: "basico" | "plus" };

export function payloadLinkMercadoPago(args: {
  readonly planNombre: string;
  readonly initPoint: string;
}): PayloadEnvio {
  return construir_texto(
    `¡Listo! Acá tenés tu enlace de Mercado Pago para activar el Plan ${args.planNombre} con ${DIAS_PRUEBA_GRATIS_MP} días sin cargo:\n${args.initPoint}\n\nPodés adherirte con dinero en cuenta de Mercado Pago o con tarjeta de débito.`,
  );
}

export function payloadFalloMercadoPago(args: {
  readonly planNombre: string;
  readonly email: string;
}): PayloadEnvio {
  return construir_texto(
    `Guardamos ${args.email} para tu Plan ${args.planNombre}, pero en este momento no pudimos generar el enlace de Mercado Pago. Por favor, escribinos nuevamente en unos minutos para reintentar.`,
  );
}

export interface ResultadoBotVentas {
  readonly payload: PayloadEnvio;
  readonly patch: ParcheProspectoBot;
  readonly etapa: PasoBotVentas;
  readonly efecto?: EfectoBotVentas;
}

const MANEJADORES_PASO: Record<PasoBotVentas, (input: EntradaBotVentas) => ResultadoBotVentas> = {
  inicio: () => ({
    payload: construir_texto(
      "¡Hola! Soy el asistente de ModoOps. Para mostrarte una demo en vivo de cómo controlás tu stock y ventas por WhatsApp, ¿cómo te llamás?",
    ),
    patch: { pasoBot: "esperando_nombre" },
    etapa: "esperando_nombre",
  }),

  esperando_nombre: (input) => {
    const nombre = input.botonId ? null : limpiarNombre(input.texto);
    if (!nombre) {
      return {
        payload: construir_texto("Para seguir con la demo, decime tu nombre por favor."),
        patch: {},
        etapa: "esperando_nombre",
      };
    }
    return {
      payload: payloadPedirRubro(nombre),
      patch: { nombre, pasoBot: "esperando_rubro" },
      etapa: "esperando_rubro",
    };
  },

  esperando_rubro: (input) => {
    const rubro = parsearRubro(input.botonId, input.texto);
    if (!rubro) {
      return {
        payload: payloadPedirRubro(input.prospecto.nombre ?? "hola"),
        patch: {},
        etapa: "esperando_rubro",
      };
    }
    return {
      payload: payloadAlertaStockDemo(rubro),
      patch: { rubro, pasoBot: "esperando_demo_resumen" },
      etapa: "esperando_demo_resumen",
    };
  },

  esperando_demo_resumen: (input) => {
    const pideResumen =
      input.botonId === BOTON_DEMO_RESUMEN.id ||
      (!input.botonId && /^(?:resumen|ver resumen|siguiente)$/i.test(input.texto.trim()));
    if (!pideResumen) {
      return {
        payload: payloadAlertaStockDemo(input.prospecto.rubro),
        patch: {},
        etapa: "esperando_demo_resumen",
      };
    }
    return {
      payload: payloadResumenVentasDemo(input.prospecto.rubro),
      patch: {
        pasoBot: "demo_completada",
        estado: input.prospecto.estado === "nuevo" ? "demo_vista" : input.prospecto.estado,
        demoVistaEn: input.prospecto.demoVistaEn ?? input.ahoraIso,
      },
      etapa: "demo_completada",
    };
  },

  demo_completada: (input) => {
    const planElegido = parsearPlanElegido(input.botonId, input.texto);
    if (planElegido === "basico" || planElegido === "plus") {
      const plan = planDe(resolverCatalogo(), planElegido);
      return {
        payload: construir_texto(
          `¡Excelente elección! Elegiste el Plan ${plan.nombre} (${formatearArs(plan.precioMensualArs)}/mes con ${DIAS_PRUEBA_GRATIS_MP} días gratis).\n\n` +
            `Para preparar tu suscripción, escribí el email del titular del comercio:`,
        ),
        patch: { planElegido, pasoBot: "esperando_email" },
        etapa: "esperando_email",
      };
    }
    if (planElegido === "pro") {
      const yaTieneConsulta = Boolean(input.prospecto.consultaProId);
      return {
        payload: construir_texto(
          "¡Perfecto! Registramos tu Consulta Pro con tus datos. Un asesor comercial se va a comunicar con vos por este medio para armar un plan a medida de tu comercio.",
        ),
        patch: { planElegido: "pro", pasoBot: "consulta_pro_enviada" },
        etapa: "consulta_pro_enviada",
        ...(yaTieneConsulta ? {} : { efecto: { tipo: "crear_consulta_pro" as const } }),
      };
    }
    const saludo = input.prospecto.nombre ? `¡Hola de nuevo, ${input.prospecto.nombre}!` : "¡Hola de nuevo!";
    return {
      payload: construir_botones(
        `${saludo} Ya recorriste la demo en vivo de ModoOps.\n\n${textoCatalogoPlanes()}`,
        BOTONES_PLAN,
      ),
      patch: {},
      etapa: "demo_completada",
    };
  },

  esperando_email: (input) => {
    const email = parsearEmail(input.botonId, input.texto);
    if (!email) {
      return {
        payload: construir_texto(
          "Ese email no parece válido. Por favor, reintentá escribiendo un email válido (por ejemplo: nombre@comercio.com).",
        ),
        patch: {},
        etapa: "esperando_email",
      };
    }
    const planId = planAutoservicioDe(input.prospecto.planElegido);
    const plan = planDe(resolverCatalogo(), planId);
    return {
      payload: construir_texto(
        `¡Anotado! Guardamos ${email} para tu Plan ${plan.nombre}. En breve te enviamos el enlace para activar tus ${DIAS_PRUEBA_GRATIS_MP} días gratis.`,
      ),
      patch: { email, pasoBot: "email_capturado" },
      etapa: "email_capturado",
      efecto: { tipo: "crear_preapproval_mp", email, planId },
    };
  },

  email_capturado: (input) => {
    const planId = planAutoservicioDe(input.prospecto.planElegido);
    const plan = planDe(resolverCatalogo(), planId);
    const email = input.prospecto.email;
    if (email && !input.prospecto.preapprovalId) {
      return {
        payload: construir_texto(
          `Ya tenemos tu Plan ${plan.nombre} y tu email (${email}) listos para activar tu cuenta.`,
        ),
        patch: {},
        etapa: "email_capturado",
        efecto: { tipo: "crear_preapproval_mp", email, planId },
      };
    }
    return {
      payload: construir_texto(
        `Ya tenemos tu Plan ${plan.nombre} y tu email (${email ?? "registrado"}) listos para activar tu cuenta.`,
      ),
      patch: {},
      etapa: "email_capturado",
    };
  },

  link_mp_enviado: (input) => {
    const plan = planDe(resolverCatalogo(), input.prospecto.planElegido ?? "basico");
    if (input.prospecto.preapprovalInitPoint) {
      return {
        payload: payloadLinkMercadoPago({
          planNombre: plan.nombre,
          initPoint: input.prospecto.preapprovalInitPoint,
        }),
        patch: {},
        etapa: "link_mp_enviado",
      };
    }
    return {
      payload: construir_texto(
        `Ya te enviamos el enlace de Mercado Pago para activar tu Plan ${plan.nombre} con ${DIAS_PRUEBA_GRATIS_MP} días sin cargo.`,
      ),
      patch: {},
      etapa: "link_mp_enviado",
    };
  },

  consulta_pro_enviada: (input) => {
    const nombre = input.prospecto.nombre ? `, ${input.prospecto.nombre}` : "";
    return {
      payload: construir_texto(
        `¡Gracias${nombre}! Tu Consulta Pro ya quedó registrada y nuestro equipo comercial se va a contactar con vos a la brevedad.`,
      ),
      patch: {},
      etapa: "consulta_pro_enviada",
    };
  },
};

export function avanzarBotVentas(input: EntradaBotVentas): ResultadoBotVentas {
  return MANEJADORES_PASO[input.prospecto.pasoBot](input);
}
