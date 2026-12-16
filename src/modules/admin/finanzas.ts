import type { EstadoCobroSuscripcion } from "../../db/schema-planes.js";
import type { AdminAsientoMem } from "../../lib/admin-store.js";
import { mesAR } from "../../lib/fecha-ar.js";
import type { ControlTenant } from "../../lib/store.js";
import { PRECIOS_MENSUALES_ARS, type PlanId } from "../planes/catalogo.js";
import { planCatalogoDe } from "../tenants/planes-admin.js";
import { sumaNetaCentavosAsientos } from "./ledger.js";
import { POLITICA_DEFECTO } from "./mora.js";
import { urlWhatsAppDueno } from "./pestanas.js";

const MS_POR_DIA = 86_400_000;
const DIAS_PRUEBA = 14;

export interface SuscripcionFinanzas {
  readonly planId: string;
  readonly estado: "activa" | "cancelada";
  readonly estadoCobro?: EstadoCobroSuscripcion | undefined;
  readonly fechaPrimerRechazo?: Date | null | undefined;
  readonly motivoRechazo?: string | null | undefined;
  readonly precioMensualArsCustom?: number | null | undefined;
}

export interface ConversionVentana {
  readonly dias: 30 | 60;
  readonly total_pruebas: number;
  readonly convertidos: number;
  readonly tasa_pct: number;
}

export interface ColaRechazoItem {
  readonly tenant_id: string;
  readonly nombre: string;
  readonly slug: string;
  readonly plan: PlanId;
  readonly estado_cobro: Extract<EstadoCobroSuscripcion, "gracia" | "mora">;
  readonly motivo_rechazo: string | null;
  readonly fecha_primer_rechazo: string | null;
  readonly dias_restantes_baja: number;
  readonly telefono_whatsapp_e164: string | null;
  readonly whatsapp_url: string | null;
}

export interface ResumenFinanzasAdmin {
  readonly mes_ar: string;
  readonly mrr_proyectado_ars: number;
  readonly mrr_cobrado_real_ars: number;
  readonly conversion_30d: ConversionVentana;
  readonly conversion_60d: ConversionVentana;
  readonly cola_rechazados: ReadonlyArray<ColaRechazoItem>;
}

export interface CalcularFinanzasInput {
  readonly tenants: ReadonlyArray<ControlTenant>;
  readonly suscripciones: ReadonlyMap<string, SuscripcionFinanzas>;
  readonly asientos: ReadonlyArray<AdminAsientoMem>;
  readonly telefonosDueno: ReadonlyMap<string, string>;
  readonly diasABajaPorPlan?: ReadonlyMap<PlanId, number>;
  readonly ahora?: Date;
}

function precioMensualVigenteArs(tenant: ControlTenant, sub: SuscripcionFinanzas | undefined): number {
  if (sub?.precioMensualArsCustom != null && Number.isFinite(sub.precioMensualArsCustom)) {
    return Math.max(0, sub.precioMensualArsCustom);
  }
  const planId: PlanId = planCatalogoDe(sub?.planId ?? tenant.plan);
  return PRECIOS_MENSUALES_ARS[planId];
}

function estadoCobroEfectivo(tenant: ControlTenant, sub: SuscripcionFinanzas | undefined): EstadoCobroSuscripcion {
  if (sub) {
    return sub.estado === "cancelada" ? "cancelada" : (sub.estadoCobro ?? "activa");
  }
  if (tenant.estado === "baja") return "cancelada";
  if (tenant.estado === "suspendido" && tenant.suspensionTipo === "mora") return "mora";
  if (tenant.plan === "prueba" || tenant.plan === "demo") return "prueba";
  return "activa";
}

function inicioPruebaMs(tenant: ControlTenant): number | null {
  if (tenant.creadoEn) {
    const ms = Date.parse(tenant.creadoEn);
    if (!Number.isNaN(ms)) return ms;
  }
  if (tenant.trialHasta) {
    const hastaMs = Date.parse(tenant.trialHasta);
    if (!Number.isNaN(hastaMs)) return hastaMs - DIAS_PRUEBA * MS_POR_DIA;
  }
  return null;
}

function calcularMrrProyectado(
  tenantsReales: ReadonlyArray<ControlTenant>,
  suscripciones: ReadonlyMap<string, SuscripcionFinanzas>,
): number {
  let total = 0;
  for (const t of tenantsReales) {
    if (t.estado === "baja" || t.estado === "suspendido") continue;
    const sub = suscripciones.get(t.id);
    const estadoCobro = estadoCobroEfectivo(t, sub);
    if (estadoCobro === "activa" || estadoCobro === "gracia") {
      total += precioMensualVigenteArs(t, sub);
    }
  }
  return total;
}

function diasRestantesParaBaja(
  fechaPrimerRechazo: Date | null | undefined,
  diasABaja: number,
  ahoraMs: number,
): number {
  if (!fechaPrimerRechazo) return diasABaja;
  const transcurridos = Math.max(0, Math.floor((ahoraMs - fechaPrimerRechazo.getTime()) / MS_POR_DIA));
  return Math.max(0, diasABaja - transcurridos);
}

function construirColaRechazados(
  tenantsReales: ReadonlyArray<ControlTenant>,
  suscripciones: ReadonlyMap<string, SuscripcionFinanzas>,
  telefonosDueno: ReadonlyMap<string, string>,
  diasABajaPorPlan: ReadonlyMap<PlanId, number> | undefined,
  ahoraMs: number,
): ColaRechazoItem[] {
  const cola: ColaRechazoItem[] = [];
  for (const t of tenantsReales) {
    if (t.estado === "baja") continue;
    const sub = suscripciones.get(t.id);
    const estadoCobro = estadoCobroEfectivo(t, sub);
    if (estadoCobro !== "gracia" && estadoCobro !== "mora") continue;
    const planId = planCatalogoDe(sub?.planId ?? t.plan);
    const diasABaja = diasABajaPorPlan?.get(planId) ?? POLITICA_DEFECTO.diasABaja;
    const fechaRechazo = sub?.fechaPrimerRechazo ?? null;
    const tel = telefonosDueno.get(t.id) ?? null;
    cola.push({
      tenant_id: t.id,
      nombre: t.nombreComercio,
      slug: t.slug,
      plan: planId,
      estado_cobro: estadoCobro,
      motivo_rechazo: sub?.motivoRechazo ?? null,
      fecha_primer_rechazo: fechaRechazo ? fechaRechazo.toISOString() : null,
      dias_restantes_baja: diasRestantesParaBaja(fechaRechazo, diasABaja, ahoraMs),
      telefono_whatsapp_e164: tel,
      whatsapp_url: urlWhatsAppDueno(tel),
    });
  }
  return cola.sort((a, b) => {
    if (a.dias_restantes_baja !== b.dias_restantes_baja) {
      return a.dias_restantes_baja - b.dias_restantes_baja;
    }
    if (a.estado_cobro !== b.estado_cobro) {
      return a.estado_cobro === "mora" ? -1 : 1;
    }
    return a.nombre.localeCompare(b.nombre, "es");
  });
}

function calcularConversionVentana(
  tenantsReales: ReadonlyArray<ControlTenant>,
  netoPorTenant: ReadonlyMap<string, bigint>,
  dias: 30 | 60,
  ahoraMs: number,
): ConversionVentana {
  const corteMs = ahoraMs - dias * MS_POR_DIA;
  let totalPruebas = 0;
  let convertidos = 0;
  for (const t of tenantsReales) {
    const inicio = inicioPruebaMs(t);
    if (inicio === null || inicio < corteMs || inicio > ahoraMs) continue;
    totalPruebas += 1;
    if ((netoPorTenant.get(t.id) ?? 0n) > 0n) {
      convertidos += 1;
    }
  }
  const tasaPct = totalPruebas === 0 ? 0 : Math.round((convertidos / totalPruebas) * 1000) / 10;
  return { dias, total_pruebas: totalPruebas, convertidos, tasa_pct: tasaPct };
}

export function calcularResumenFinanzasAdmin(input: CalcularFinanzasInput): ResumenFinanzasAdmin {
  const ahora = input.ahora ?? new Date();
  const ahoraMs = ahora.getTime();
  const mesActualAr = mesAR(ahora);
  const tenantsReales = input.tenants.filter((t) => !t.esDemo);
  const idsReales = new Set(tenantsReales.map((t) => t.id));
  const asientosReales = input.asientos.filter((a) => idsReales.has(a.tenantId));

  const asientosMes = asientosReales.filter((a) => {
    const fecha = Date.parse(a.creadoEn);
    return !Number.isNaN(fecha) && mesAR(fecha) === mesActualAr;
  });
  const mrrCobradoRealArs = Number(sumaNetaCentavosAsientos(asientosMes)) / 100;

  const asientosPorTenant = new Map<string, AdminAsientoMem[]>();
  for (const a of asientosReales) {
    const lista = asientosPorTenant.get(a.tenantId);
    if (lista) lista.push(a);
    else asientosPorTenant.set(a.tenantId, [a]);
  }
  const netoPorTenant = new Map<string, bigint>();
  for (const [tenantId, lista] of asientosPorTenant) {
    netoPorTenant.set(tenantId, sumaNetaCentavosAsientos(lista));
  }

  return {
    mes_ar: mesActualAr,
    mrr_proyectado_ars: calcularMrrProyectado(tenantsReales, input.suscripciones),
    mrr_cobrado_real_ars: mrrCobradoRealArs,
    conversion_30d: calcularConversionVentana(tenantsReales, netoPorTenant, 30, ahoraMs),
    conversion_60d: calcularConversionVentana(tenantsReales, netoPorTenant, 60, ahoraMs),
    cola_rechazados: construirColaRechazados(
      tenantsReales,
      input.suscripciones,
      input.telefonosDueno,
      input.diasABajaPorPlan,
      ahoraMs,
    ),
  };
}
