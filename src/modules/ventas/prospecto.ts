import type { PlanId } from "../planes/catalogo.js";

export const ESTADOS_PROSPECTO = [
  "nuevo",
  "demo_vista",
  "link_mp_enviado",
  "prueba_iniciada",
  "convertido",
  "perdido",
] as const;

export type EstadoProspecto = (typeof ESTADOS_PROSPECTO)[number];

export const PASOS_BOT_VENTAS = [
  "inicio",
  "esperando_nombre",
  "esperando_rubro",
  "esperando_demo_resumen",
  "demo_completada",
  "esperando_email",
  "email_capturado",
  "link_mp_enviado",
  "consulta_pro_enviada",
] as const;

export type PasoBotVentas = (typeof PASOS_BOT_VENTAS)[number];

export interface AnuncioMetadatos {
  readonly sourceUrl: string | null;
  readonly sourceId: string | null;
  readonly sourceType: string | null;
  readonly headline: string | null;
  readonly body: string | null;
  readonly mediaType: string | null;
  readonly imageUrl: string | null;
  readonly videoUrl: string | null;
  readonly thumbnailUrl: string | null;
}

export interface AtribucionProspecto {
  readonly ctwaClid: string | null;
  readonly anuncioMetadatos: AnuncioMetadatos | null;
  readonly utmSource: string | null;
  readonly utmMedium: string | null;
  readonly utmCampaign: string | null;
  readonly utmContent: string | null;
  readonly utmTerm: string | null;
  readonly gclid: string | null;
  readonly fbclid: string | null;
}

export interface Prospecto extends AtribucionProspecto {
  readonly id: string;
  readonly telefonoE164: string;
  readonly estado: EstadoProspecto;
  readonly nombre: string | null;
  readonly rubro: string | null;
  readonly planElegido: PlanId | null;
  readonly email: string | null;
  readonly consultaProId: string | null;
  readonly preapprovalId: string | null;
  readonly preapprovalInitPoint: string | null;
  readonly tenantId: string | null;
  readonly pasoBot: PasoBotVentas;
  readonly demoVistaEn: string | null;
  readonly primerContactoEn: string;
  readonly ultimoContactoEn: string;
}

export interface ParcheProspectoBot {
  readonly nombre?: string | null;
  readonly rubro?: string | null;
  readonly planElegido?: PlanId | null;
  readonly email?: string | null;
  readonly consultaProId?: string | null;
  readonly preapprovalId?: string | null;
  readonly preapprovalInitPoint?: string | null;
  readonly tenantId?: string | null;
  readonly pasoBot?: PasoBotVentas;
  readonly estado?: EstadoProspecto;
  readonly demoVistaEn?: string | null;
}

export function textoOpcional(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpio = valor.trim();
  return limpio.length > 0 ? limpio : null;
}

export function atribucionVacia(): AtribucionProspecto {
  return {
    ctwaClid: null,
    anuncioMetadatos: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    utmContent: null,
    utmTerm: null,
    gclid: null,
    fbclid: null,
  };
}

export function aplicarAtribucionSinSobrescribir(
  previa: AtribucionProspecto,
  entrante?: Partial<AtribucionProspecto>,
): AtribucionProspecto {
  if (!entrante) return previa;
  const ctwaPrevio = textoOpcional(previa.ctwaClid);
  const ctwaEntrante = textoOpcional(entrante.ctwaClid);
  const ctwaClid = ctwaPrevio ?? ctwaEntrante;
  const anuncioMetadatos = ctwaPrevio
    ? previa.anuncioMetadatos
    : (previa.anuncioMetadatos ?? entrante.anuncioMetadatos ?? null);

  return {
    ctwaClid,
    anuncioMetadatos,
    utmSource: textoOpcional(previa.utmSource) ?? textoOpcional(entrante.utmSource),
    utmMedium: textoOpcional(previa.utmMedium) ?? textoOpcional(entrante.utmMedium),
    utmCampaign: textoOpcional(previa.utmCampaign) ?? textoOpcional(entrante.utmCampaign),
    utmContent: textoOpcional(previa.utmContent) ?? textoOpcional(entrante.utmContent),
    utmTerm: textoOpcional(previa.utmTerm) ?? textoOpcional(entrante.utmTerm),
    gclid: textoOpcional(previa.gclid) ?? textoOpcional(entrante.gclid),
    fbclid: textoOpcional(previa.fbclid) ?? textoOpcional(entrante.fbclid),
  };
}
