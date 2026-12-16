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
export const BOTON_DEMO_REINICIAR = { id: "ventas:demo:reiniciar", titulo: "Ver demo de nuevo" } as const;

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
    `Y así recibís el cierre del día en segundos:\n\n${demo.resumenVentas}\n\n¿Querés volver a ver la demo o avanzar con tu comercio?`,
    [BOTON_DEMO_REINICIAR],
  );
}

export interface EntradaBotVentas {
  readonly prospecto: Prospecto;
  readonly texto: string;
  readonly botonId: string | null;
  readonly ahoraIso: string;
}

export interface ResultadoBotVentas {
  readonly payload: PayloadEnvio;
  readonly patch: ParcheProspectoBot;
  readonly etapa: PasoBotVentas;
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
    if (input.botonId === BOTON_DEMO_REINICIAR.id) {
      return {
        payload: payloadAlertaStockDemo(input.prospecto.rubro),
        patch: { pasoBot: "esperando_demo_resumen" },
        etapa: "esperando_demo_resumen",
      };
    }
    const saludo = input.prospecto.nombre ? `¡Hola de nuevo, ${input.prospecto.nombre}!` : "¡Hola de nuevo!";
    return {
      payload: construir_botones(
        `${saludo} Ya recorriste la demo en vivo de ModoOps. Si querés, podés volver a verla ahora.`,
        [BOTON_DEMO_REINICIAR],
      ),
      patch: {},
      etapa: "demo_completada",
    };
  },
};

export function avanzarBotVentas(input: EntradaBotVentas): ResultadoBotVentas {
  return MANEJADORES_PASO[input.prospecto.pasoBot](input);
}
