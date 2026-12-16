import type { ControlTenant } from "../../lib/store.js";
import type { AtribucionWeb } from "../ventas/atribucion-web.js";
import {
  ESTADOS_PROSPECTO,
  textoOpcional,
  type AtribucionProspecto,
  type EstadoProspecto,
  type Prospecto,
} from "../ventas/prospecto.js";
import { urlWhatsAppDueno } from "./pestanas.js";

const MS_POR_MINUTO = 60_000;

export const CANALES_ADQUISICION = [
  "click_to_whatsapp",
  "google_ads",
  "google_business_profile",
  "meta_ads",
  "web_utm",
  "directo",
] as const;

export type CanalAdquisicion = (typeof CANALES_ADQUISICION)[number];

export const ETIQUETA_CANAL_ADQUISICION: Record<CanalAdquisicion, string> = {
  click_to_whatsapp: "Click-to-WhatsApp",
  google_ads: "Google Ads",
  google_business_profile: "Google Business Profile",
  meta_ads: "Meta Ads",
  web_utm: "Web UTM",
  directo: "Directo",
};

export const ETIQUETA_ESTADO_PROSPECTO: Record<EstadoProspecto, string> = {
  nuevo: "Nuevo",
  demo_vista: "Demo vista",
  link_mp_enviado: "Link MP enviado",
  prueba_iniciada: "Prueba iniciada",
  convertido: "Convertido",
  perdido: "Perdido",
};

export const ESTADOS_PROSPECTO_CALIENTE = ["demo_vista", "link_mp_enviado"] as const;
export type EstadoProspectoCaliente = (typeof ESTADOS_PROSPECTO_CALIENTE)[number];

export interface DesgloseOrigenItem {
  readonly canal: CanalAdquisicion;
  readonly utm_source: string | null;
  readonly utm_campaign: string | null;
  readonly prospectos: number;
  readonly comercios: number;
  readonly por_etapa: Record<EstadoProspecto, number>;
}

export interface ProspectoCalienteItem {
  readonly id: string;
  readonly nombre: string | null;
  readonly rubro: string | null;
  readonly estado: EstadoProspectoCaliente;
  readonly canal: CanalAdquisicion;
  readonly utm_source: string | null;
  readonly utm_campaign: string | null;
  readonly origen_etiqueta: string;
  readonly ultimo_contacto_en: string;
  readonly minutos_desde_ultima_interaccion: number;
  readonly tiempo_desde_ultima_interaccion: string;
  readonly telefono_e164: string;
  readonly whatsapp_url: string | null;
}

export interface ResumenEmbudoAdmin {
  readonly filtros: {
    readonly origen: string | null;
    readonly estado: EstadoProspecto | null;
  };
  readonly total_prospectos: number;
  readonly total_comercios: number;
  readonly etapas: Record<EstadoProspecto, number>;
  readonly por_origen: ReadonlyArray<DesgloseOrigenItem>;
  readonly prospectos_calientes: ReadonlyArray<ProspectoCalienteItem>;
}

export interface CalcularEmbudoInput {
  readonly prospectos: ReadonlyArray<Prospecto>;
  readonly tenants: ReadonlyArray<ControlTenant>;
  readonly tenantsSuscriptos?: ReadonlySet<string>;
  readonly filtroOrigen?: string | null;
  readonly filtroEstado?: EstadoProspecto | null;
  readonly ahora?: Date;
}

type AtribucionBase = Partial<AtribucionProspecto> & Partial<AtribucionWeb>;

const FUENTES_GBP: ReadonlySet<string> = new Set([
  "gbp",
  "google_business_profile",
  "google-business-profile",
  "google_maps",
  "google-maps",
  "googlemaps",
]);

const MEDIOS_GBP: ReadonlySet<string> = new Set(["gbp", "local", "maps", "profile"]);

const FUENTES_GOOGLE_ADS: ReadonlySet<string> = new Set(["google_ads", "google-ads", "googleads", "adwords"]);
const MEDIOS_PAGOS: ReadonlySet<string> = new Set(["cpc", "ppc", "paid", "paid_search", "ads"]);
const FUENTES_META: ReadonlySet<string> = new Set(["meta", "facebook", "instagram", "fb", "ig"]);

function normalizarToken(valor: string | null | undefined): string {
  return (textoOpcional(valor) ?? "").toLowerCase();
}

export function clasificarCanalAdquisicion(atribucion: AtribucionBase | null | undefined): CanalAdquisicion {
  if (!atribucion) return "directo";
  if (textoOpcional(atribucion.ctwaClid)) return "click_to_whatsapp";

  const source = normalizarToken(atribucion.utmSource);
  const medium = normalizarToken(atribucion.utmMedium);
  const campaign = normalizarToken(atribucion.utmCampaign);

  if (
    FUENTES_GBP.has(source) ||
    (source === "google" && (MEDIOS_GBP.has(medium) || campaign.includes("gbp")))
  ) {
    return "google_business_profile";
  }

  if (
    textoOpcional(atribucion.gclid) ||
    FUENTES_GOOGLE_ADS.has(source) ||
    (source === "google" && MEDIOS_PAGOS.has(medium))
  ) {
    return "google_ads";
  }

  if (textoOpcional(atribucion.fbclid) || FUENTES_META.has(source)) {
    return "meta_ads";
  }

  if (source || medium || campaign) {
    return "web_utm";
  }

  return "directo";
}

function etapasVacias(): Record<EstadoProspecto, number> {
  return {
    nuevo: 0,
    demo_vista: 0,
    link_mp_enviado: 0,
    prueba_iniciada: 0,
    convertido: 0,
    perdido: 0,
  };
}

export function esEstadoProspecto(valor: string | null | undefined): valor is EstadoProspecto {
  return typeof valor === "string" && (ESTADOS_PROSPECTO as readonly string[]).includes(valor);
}

interface ClaveOrigen {
  readonly key: string;
  readonly canal: CanalAdquisicion;
  readonly utm_source: string | null;
  readonly utm_campaign: string | null;
}

type GrupoOrigenMutable = {
  -readonly [K in keyof DesgloseOrigenItem]: DesgloseOrigenItem[K];
};

function origenDe(atribucion: AtribucionBase | null | undefined): ClaveOrigen {
  const canal = clasificarCanalAdquisicion(atribucion);
  const utm_source = textoOpcional(atribucion?.utmSource);
  const utm_campaign = textoOpcional(atribucion?.utmCampaign);
  return {
    key: `${canal}|${(utm_source ?? "").toLowerCase()}|${(utm_campaign ?? "").toLowerCase()}`,
    canal,
    utm_source,
    utm_campaign,
  };
}

function esEstadoProspectoCaliente(estado: EstadoProspecto): estado is EstadoProspectoCaliente {
  return (ESTADOS_PROSPECTO_CALIENTE as readonly string[]).includes(estado);
}

function formatearTiempoRelativo(minutos: number): string {
  if (minutos < 1) return "ahora";
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;
  const dias = Math.floor(horas / 24);
  return `hace ${dias} d`;
}

function etiquetaOrigen(origen: ClaveOrigen): string {
  const base = ETIQUETA_CANAL_ADQUISICION[origen.canal];
  const detalle = origen.utm_campaign ?? (origen.canal === "web_utm" ? origen.utm_source : null);
  return detalle ? `${base} · ${detalle}` : base;
}

function timestampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

function coincideOrigen(orig: ClaveOrigen, filtro: string | null): boolean {
  if (!filtro) return true;
  const f = filtro.toLowerCase();
  if (orig.canal === f) return true;
  if (orig.utm_source && orig.utm_source.toLowerCase() === f) return true;
  if (orig.utm_campaign && orig.utm_campaign.toLowerCase() === f) return true;
  return false;
}

export function calcularResumenEmbudoAdmin(input: CalcularEmbudoInput): ResumenEmbudoAdmin {
  const ahoraMs = (input.ahora ?? new Date()).getTime();
  const origenFiltro = textoOpcional(input.filtroOrigen);
  const estadoFiltro = input.filtroEstado ?? null;
  const tenantsSuscriptos = input.tenantsSuscriptos ?? new Set<string>();

  const prospectoPorTenant = new Map<string, Prospecto>();
  for (const p of input.prospectos) {
    if (p.tenantId && !prospectoPorTenant.has(p.tenantId)) {
      prospectoPorTenant.set(p.tenantId, p);
    }
  }

  const tenantsReales = input.tenants.filter((t) => !t.esDemo);

  const etapas = etapasVacias();
  const grupos = new Map<string, GrupoOrigenMutable>();

  const obtenerGrupo = (o: ClaveOrigen): GrupoOrigenMutable => {
    let g = grupos.get(o.key);
    if (!g) {
      g = {
        canal: o.canal,
        utm_source: o.utm_source,
        utm_campaign: o.utm_campaign,
        prospectos: 0,
        comercios: 0,
        por_etapa: etapasVacias(),
      };
      grupos.set(o.key, g);
    }
    return g;
  };

  let totalProspectos = 0;
  let totalComercios = 0;
  const calientes: Array<{ readonly ms: number; readonly primerMs: number; readonly item: ProspectoCalienteItem }> = [];

  for (const p of input.prospectos) {
    const orig = origenDe(p);
    if (!coincideOrigen(orig, origenFiltro)) continue;
    etapas[p.estado] += 1;

    if (estadoFiltro && p.estado !== estadoFiltro) continue;

    totalProspectos += 1;
    const g = obtenerGrupo(orig);
    g.prospectos += 1;
    g.por_etapa[p.estado] += 1;

    const yaSuscripto = p.tenantId !== null && tenantsSuscriptos.has(p.tenantId);
    if (!yaSuscripto && esEstadoProspectoCaliente(p.estado)) {
      const ultimoMs = timestampMs(p.ultimoContactoEn);
      const minutos = Math.max(0, Math.floor((ahoraMs - ultimoMs) / MS_POR_MINUTO));
      calientes.push({
        ms: ultimoMs,
        primerMs: timestampMs(p.primerContactoEn),
        item: {
          id: p.id,
          nombre: p.nombre,
          rubro: p.rubro,
          estado: p.estado,
          canal: orig.canal,
          utm_source: orig.utm_source,
          utm_campaign: orig.utm_campaign,
          origen_etiqueta: etiquetaOrigen(orig),
          ultimo_contacto_en: p.ultimoContactoEn,
          minutos_desde_ultima_interaccion: minutos,
          tiempo_desde_ultima_interaccion: formatearTiempoRelativo(minutos),
          telefono_e164: p.telefonoE164,
          whatsapp_url: urlWhatsAppDueno(p.telefonoE164),
        },
      });
    }
  }

  for (const t of tenantsReales) {
    const atrib = t.atribucion ?? prospectoPorTenant.get(t.id) ?? null;
    const orig = origenDe(atrib);
    if (!coincideOrigen(orig, origenFiltro)) continue;
    if (!estadoFiltro || estadoFiltro === "convertido") {
      totalComercios += 1;
      const g = obtenerGrupo(orig);
      g.comercios += 1;
    }
  }

  const porOrigen: DesgloseOrigenItem[] = [...grupos.values()]
    .filter((g) => (estadoFiltro ? g.prospectos > 0 || (estadoFiltro === "convertido" && g.comercios > 0) : true))
    .sort((a, b) => {
      const totalA = a.prospectos + a.comercios;
      const totalB = b.prospectos + b.comercios;
      if (totalA !== totalB) return totalB - totalA;
      if (a.comercios !== b.comercios) return b.comercios - a.comercios;
      if (a.canal !== b.canal) return a.canal.localeCompare(b.canal, "es");
      const srcCmp = (a.utm_source ?? "").localeCompare(b.utm_source ?? "", "es");
      if (srcCmp !== 0) return srcCmp;
      return (a.utm_campaign ?? "").localeCompare(b.utm_campaign ?? "", "es");
    });

  const prospectosCalientes = calientes
    .sort((a, b) => {
      if (a.ms !== b.ms) return b.ms - a.ms;
      if (a.primerMs !== b.primerMs) return b.primerMs - a.primerMs;
      return a.item.id.localeCompare(b.item.id, "es");
    })
    .map((entry) => entry.item);

  return {
    filtros: { origen: origenFiltro, estado: estadoFiltro },
    total_prospectos: totalProspectos,
    total_comercios: totalComercios,
    etapas,
    por_origen: porOrigen,
    prospectos_calientes: prospectosCalientes,
  };
}
