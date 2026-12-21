import type { EstadoCobroSuscripcion } from "../../db/schema-planes.js";
import { fechaAR, sumarDiasAR, type FechaAR } from "../../lib/fecha-ar.js";
import { documento_papel, pie_links } from "../email/papel.js";
import { aFechaArOpcional, suscripcionHabilitaComercio } from "./prueba.js";

export type HitoAvisoPrueba = "d_menos_3" | "vencimiento" | "d_mas_23";

export interface EntradaHitoPrueba {
  readonly esDemo?: boolean | undefined;
  readonly estado?: string | undefined;
  readonly trialHasta: string | Date | null | undefined;
  readonly estadoCobro?: EstadoCobroSuscripcion | null | undefined;
  readonly hoy?: FechaAR | undefined;
  readonly ahora?: Date | number | undefined;
}

export interface EvaluacionHitoPrueba {
  readonly hito: HitoAvisoPrueba;
  readonly trialHasta: FechaAR;
}

export interface AvisoPruebaEmail {
  readonly key: string;
  readonly plantilla: string;
  readonly asunto: string;
  readonly html: string;
  readonly texto: string;
  readonly vars: Record<string, string>;
}

const DESPLAZAMIENTO_POR_HITO: Readonly<Record<HitoAvisoPrueba, number>> = {
  d_menos_3: -3,
  vencimiento: 1,
  d_mas_23: 24,
};

// PRD-PLAN-01 [tenant]: 30 días post-vencimiento corresponden a trialHasta + 31.
const DESPLAZAMIENTO_BAJA_PRUEBA = 31;

const HITOS_ORDENADOS: readonly HitoAvisoPrueba[] = ["d_menos_3", "vencimiento", "d_mas_23"];

function escaparHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function esCandidatoCicloPrueba(entrada: EntradaHitoPrueba): { hasta: FechaAR; hoy: FechaAR } | null {
  if (entrada.esDemo || entrada.estado === "baja" || suscripcionHabilitaComercio(entrada.estadoCobro)) {
    return null;
  }
  const hasta = aFechaArOpcional(entrada.trialHasta);
  if (!hasta) return null;
  const hoy = entrada.hoy ?? fechaAR(entrada.ahora);
  return { hasta, hoy };
}

export function hitoAvisoPrueba(entrada: EntradaHitoPrueba): EvaluacionHitoPrueba | null {
  const ctx = esCandidatoCicloPrueba(entrada);
  if (!ctx) return null;
  for (const hito of HITOS_ORDENADOS) {
    if (sumarDiasAR(ctx.hasta, DESPLAZAMIENTO_POR_HITO[hito]) === ctx.hoy) {
      return { hito, trialHasta: ctx.hasta };
    }
  }
  return null;
}

export function correspondeBajaPorPruebaVencida(entrada: EntradaHitoPrueba): { readonly trialHasta: FechaAR } | null {
  const ctx = esCandidatoCicloPrueba(entrada);
  if (!ctx) return null;
  if (ctx.hoy < sumarDiasAR(ctx.hasta, DESPLAZAMIENTO_BAJA_PRUEBA)) {
    return null;
  }
  return { trialHasta: ctx.hasta };
}

interface PlantillaHito {
  readonly plantilla: string;
  readonly asunto: (comercio: string) => string;
  readonly cuerpoHtml: (comercioEscapado: string, trialHasta: FechaAR) => string;
  readonly cuerpoTexto: (comercio: string, trialHasta: FechaAR) => string;
}

const PLANTILLAS_HITO: Readonly<Record<HitoAvisoPrueba, PlantillaHito>> = {
  d_menos_3: {
    plantilla: "prueba_d_menos_3_v1",
    asunto: (comercio) => `Tu prueba gratuita de ${comercio} vence en 3 días`,
    cuerpoHtml: (comercio, hasta) =>
      `<p>Tu prueba gratuita de <strong>${comercio}</strong> finaliza el <strong>${hasta}</strong> (en 3 días).</p>` +
      `<p>Para seguir operando sin cortes, elegí un plan desde Ajustes → Plan.</p>`,
    cuerpoTexto: (comercio, hasta) =>
      `Tu prueba gratuita de ${comercio} finaliza el ${hasta} (en 3 días). Para seguir operando sin cortes, elegí un plan desde Ajustes -> Plan.`,
  },
  vencimiento: {
    plantilla: "prueba_vencimiento_v1",
    asunto: (comercio) => `Finalizó la prueba gratuita de ${comercio}`,
    cuerpoHtml: (comercio, hasta) =>
      `<p>La prueba gratuita de <strong>${comercio}</strong> finalizó el <strong>${hasta}</strong>.</p>` +
      `<p>El comercio quedó en puerta de pago: podés activar tu suscripción desde Ajustes → Plan para retomar la operación.</p>`,
    cuerpoTexto: (comercio, hasta) =>
      `La prueba gratuita de ${comercio} finalizó el ${hasta}. El comercio quedó en puerta de pago: podés activar tu suscripción desde Ajustes -> Plan para retomar la operación.`,
  },
  d_mas_23: {
    plantilla: "prueba_d_mas_23_v1",
    asunto: (comercio) => `Último aviso: ${comercio} se dará de baja en 7 días`,
    cuerpoHtml: (comercio, hasta) =>
      `<p>La prueba de <strong>${comercio}</strong> venció luego del <strong>${hasta}</strong>.</p>` +
      `<p>Si no activás una suscripción dentro de los próximos <strong>7 días</strong>, el comercio pasará a baja automática.</p>`,
    cuerpoTexto: (comercio, hasta) =>
      `La prueba de ${comercio} venció luego del ${hasta}. Si no activás una suscripción dentro de los próximos 7 días, el comercio pasará a baja automática.`,
  },
};

export function construirAvisoPrueba(args: {
  readonly tenantId: string;
  readonly nombreComercio: string;
  readonly hito: HitoAvisoPrueba;
  readonly trialHasta: FechaAR;
}): AvisoPruebaEmail {
  const def = PLANTILLAS_HITO[args.hito];
  const asunto = def.asunto(args.nombreComercio);
  const cuerpoHtml = def.cuerpoHtml(escaparHtml(args.nombreComercio), args.trialHasta);
  const cuerpoTexto = def.cuerpoTexto(args.nombreComercio, args.trialHasta);
  return {
    key:
      args.hito === "d_menos_3"
        ? `prueba-ciclo:${args.tenantId}:${args.hito}`
        : `prueba-ciclo:${args.tenantId}:${args.hito}:${args.trialHasta}`,
    plantilla: def.plantilla,
    asunto,
    html: documento_papel(asunto, `${cuerpoHtml}${pie_links()}`),
    texto: cuerpoTexto,
    vars: {
      comercio: args.nombreComercio,
      hito: args.hito,
      trial_hasta: args.trialHasta,
    },
  };
}

export function construirAvisoBajaPrueba(args: {
  readonly tenantId: string;
  readonly nombreComercio: string;
  readonly trialHasta: FechaAR;
  readonly cerradaEl: FechaAR;
  readonly borradoDesde: FechaAR;
}): AvisoPruebaEmail {
  const asunto = `Cierre automático de ${args.nombreComercio} por prueba vencida`;
  const comercioEsc = escaparHtml(args.nombreComercio);
  const cuerpoHtml =
    `<p>Tu comercio <strong>${comercioEsc}</strong> pasó a baja automática el <strong>${args.cerradaEl}</strong> al cumplirse 30 días desde el vencimiento de la prueba gratuita (${args.trialHasta}).</p>` +
    `<p>Conservamos tus datos durante <strong>90 días</strong> (hasta el <strong>${args.borradoDesde}</strong>) antes del borrado definitivo.</p>`;
  const cuerpoTexto =
    `Tu comercio ${args.nombreComercio} pasó a baja automática el ${args.cerradaEl} al cumplirse 30 días desde el vencimiento de la prueba gratuita (${args.trialHasta}). ` +
    `Conservamos tus datos durante 90 días (hasta el ${args.borradoDesde}) antes del borrado definitivo.`;
  return {
    key: `prueba-ciclo:${args.tenantId}:baja:${args.trialHasta}`,
    plantilla: "prueba_vencida_baja_v1",
    asunto,
    html: documento_papel(asunto, `${cuerpoHtml}${pie_links()}`),
    texto: cuerpoTexto,
    vars: {
      comercio: args.nombreComercio,
      trial_hasta: args.trialHasta,
      cerrada_el: args.cerradaEl,
      borrado_desde: args.borradoDesde,
      dias_retencion: "90",
    },
  };
}
