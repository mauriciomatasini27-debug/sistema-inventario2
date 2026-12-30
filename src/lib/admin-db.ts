//
// adminStore sigue siendo la fuente de verdad en monoproceso; esto solo
// agrega copia durable cuando hay CONTROL_DATABASE_URL viva. Nunca lanza:
// sin env/tabla/conexión el caller sigue con memoria.

import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getControlDb } from "./db.js";
import { leerVarEntorno } from "./env.js";
import type { ActoAdmin } from "../modules/admin/actos.js";
import type { ErrorWebhookMp } from "../modules/admin/salud-tecnica.js";
import type { EventoOutboxConversion } from "../modules/ventas/outbox-conversiones.js";
import {
  listarConversionesOutbox,
  obtenerConversionOutboxPorId,
} from "./repos/conversiones-outbox.js";
import { listarErroresWebhookMp } from "./repos/mp-webhooks.js";
import { leerUsoMensualWhatsappPorTenant } from "./repos/salud-tecnica-wa.js";
import {
  adminAuditLog,
  billingLedgerEntries,
  dunningPolicies,
  migrationRollouts,
  platformAdmins,
  tenantDailyUsage,
  tenantFeatureOverrides,
  tenantHealthSignals,
  tenantLifecycleEvents,
} from "../db/schema-admin.js";
import {
  normalizarEstadoCobro,
  normalizarOrigen,
  subscriptions,
  tenantBotModules,
  usageCounters,
  type EstadoCobroSuscripcion,
  type OrigenSuscripcion,
} from "../db/schema-planes.js";
import type { PlanId } from "../modules/planes/catalogo.js";
import { planVigenteDe } from "../modules/planes/ciclo.js";
import {
  adminStore,
  type AdminActoMem,
  type AdminAsientoMem,
  type AdminEventoVidaMem,
  type AdminHealthMem,
  type AdminOverrideMem,
} from "./admin-store.js";
import { fechaAR } from "./fecha-ar.js";
import {
  crearAlmacenBotModulos,
  crearAlmacenPreapprovalTenants,
  crearAlmacenSuscripciones,
  crearAlmacenUsoPlanes,
  type SuscripcionPlanes,
} from "./repos/_almacen.js";
import { listarProspectos } from "./repos/prospectos.js";
import {
  enteroNoNegativoOpcional,
  type TelemetriaRetencionTenant,
} from "../modules/admin/retencion.js";
import type { Prospecto } from "../modules/ventas/prospecto.js";
import { control, type ControlTenant } from "./store.js";
import {
  estimarMargen,
  guardarUsoDiario,
  type UsoDiarioContadores,
} from "../modules/admin/uso-margen.js";

type AdminDb = ReturnType<typeof getControlDb>;

async function intentarAdmin(fn: (db: AdminDb) => Promise<unknown>): Promise<boolean> {
  try {
    await fn(getControlDb());
    return true;
  } catch {
    return false;
  }
}

export function persistirActoAdmin(a: {
  actorGoogleSub: string;
  actoKind: string;
  tenantId: string | null;
  detalle: ActoAdmin;
  prevHash: string | null;
  hash: string;
  origen: string;
}): Promise<boolean> {
  return intentarAdmin((db) =>
    db.insert(adminAuditLog).values({
      actorGoogleSub: a.actorGoogleSub,
      actoKind: a.actoKind,
      tenantId: a.tenantId,
      detalle: a.detalle,
      prevHash: a.prevHash,
      hash: a.hash,
      origen: a.origen,
    }),
  );
}

export function persistirHealthAdmin(h: {
  tenantId: string;
  plan: string;
  estadoVisto: string;
  ticketsHoy: number;
  demosPurgadas: number;
  cobrosCentavos: bigint;
  ultimaSenalEn: string | null;
}): Promise<boolean> {
  return intentarAdmin((db) =>
    db
      .insert(tenantHealthSignals)
      .values({
        tenantId: h.tenantId,
        plan: h.plan,
        estadoVisto: h.estadoVisto,
        ticketsHoy: h.ticketsHoy,
        demosPurgadas: h.demosPurgadas,
        cobrosCentavos: h.cobrosCentavos,
        ultimaSenalEn: h.ultimaSenalEn ? new Date(h.ultimaSenalEn) : null,
      })
      .onConflictDoUpdate({
        target: tenantHealthSignals.tenantId,
        set: {
          plan: h.plan,
          estadoVisto: h.estadoVisto,
          ticketsHoy: h.ticketsHoy,
          demosPurgadas: h.demosPurgadas,
          cobrosCentavos: h.cobrosCentavos,
          ultimaSenalEn: h.ultimaSenalEn ? new Date(h.ultimaSenalEn) : null,
          actualizadoEn: new Date(),
        },
      }),
  );
}

export function persistirAsientoAdmin(a: {
  tenantId: string;
  montoCentavos: bigint;
  medio: string;
  referenciaExterna: string;
  idempotencyKey: string;
  asientoCompensatorioDe?: string | undefined;
  creadoPor: string;
}): Promise<boolean> {
  return intentarAdmin((db) =>
    db
      .insert(billingLedgerEntries)
      .values({
        tenantId: a.tenantId,
        montoCentavos: a.montoCentavos,
        medio: a.medio,
        referenciaExterna: a.referenciaExterna,
        idempotencyKey: a.idempotencyKey,
        asientoCompensatorioDe: a.asientoCompensatorioDe ?? null,
        creadoPor: a.creadoPor,
      })
      .onConflictDoNothing(),
  );
}

export function persistirEventoVidaAdmin(e: {
  tenantId: string;
  deEstado: string;
  aEstado: string;
  motivo: string;
  actor: string;
  idempotencyKey: string;
}): Promise<boolean> {
  return intentarAdmin((db) =>
    db
      .insert(tenantLifecycleEvents)
      .values({
        tenantId: e.tenantId,
        deEstado: e.deEstado,
        aEstado: e.aEstado,
        motivo: e.motivo,
        actor: e.actor,
        idempotencyKey: e.idempotencyKey,
      })
      .onConflictDoNothing(),
  );
}

export function persistirOverrideAdmin(o: {
  tenantId: string;
  flag: string;
  valor: boolean;
  motivo: string;
  expiraEn: string | null;
  creadoPor?: string | undefined;
}): Promise<boolean> {
  return intentarAdmin((db) =>
    db
      .insert(tenantFeatureOverrides)
      .values({
        tenantId: o.tenantId,
        flag: o.flag,
        valor: o.valor,
        motivo: o.motivo,
        expiraEn: o.expiraEn ? new Date(o.expiraEn) : null,
        creadoPor: o.creadoPor ?? null,
      })
      .onConflictDoUpdate({
        target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flag],
        set: {
          valor: o.valor,
          motivo: o.motivo,
          expiraEn: o.expiraEn ? new Date(o.expiraEn) : null,
          creadoPor: o.creadoPor ?? null,
          creadoEn: new Date(),
        },
      }),
  );
}

export async function leerActosAdmin(limite = 50): Promise<
  Array<{ hash: string; actoKind: string; tenantId: string | null; actorGoogleSub: string; creadoEn: Date }>
> {
  try {
    const filas = await getControlDb()
      .select({
        hash: adminAuditLog.hash,
        actoKind: adminAuditLog.actoKind,
        tenantId: adminAuditLog.tenantId,
        actorGoogleSub: adminAuditLog.actorGoogleSub,
        creadoEn: adminAuditLog.creadoEn,
      })
      .from(adminAuditLog)
      .orderBy(desc(adminAuditLog.creadoEn))
      .limit(limite);
    return filas;
  } catch {
    return [];
  }
}

export async function contarHealthAdmin(): Promise<{
  tenants: number;
  suspendidosVistos: number;
} | null> {
  try {
    const filas = await getControlDb()
      .select({ estadoVisto: tenantHealthSignals.estadoVisto })
      .from(tenantHealthSignals);
    return {
      tenants: filas.length,
      suspendidosVistos: filas.filter((f) => f.estadoVisto === "suspendido").length,
    };
  } catch {
    return null;
  }
}

// P10-17: un sub de la allowlist que usa el panel queda registrado como
// admin de plataforma (google_sub es la clave, nunca el email).
export function persistirAdminPlataforma(googleSub: string): Promise<boolean> {
  return intentarAdmin((db) =>
    db.insert(platformAdmins).values({ googleSub, estado: "activo" }).onConflictDoNothing(),
  );
}

// P10-17: cada reintentar es un intento nuevo (id propio, la fila guarda el
// snap de estado e intentos del momento).
export function persistirRolloutAdmin(r: {
  tenantId: string;
  estado: string;
  intentos: number;
}): Promise<boolean> {
  return intentarAdmin((db) =>
    db.insert(migrationRollouts).values({
      tenantId: r.tenantId,
      estado: r.estado,
      intentos: r.intentos,
    }),
  );
}

export async function leerRolloutsAdmin(): Promise<
  Array<{ id: string; tenantId: string; estado: string; intentos: number }>
> {
  try {
    const filas = await getControlDb()
      .select()
      .from(migrationRollouts)
      .orderBy(migrationRollouts.creadoEn);
    return filas.map((f) => ({
      id: f.id,
      tenantId: f.tenantId,
      estado: f.estado,
      intentos: f.intentos,
    }));
  } catch {
    return [];
  }
}

const FEATURE_BOT = "bot_consulta";
const FEATURE_ASISTENTE = "asistente_ia";
const RX_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function claveContadorUso(tenantId: string, mes: string, feature: string): string {
  return `${tenantId}|${mes}|${feature}`;
}

function leerContadorMemoria(tenantId: string, mes: string, feature: string): { usado: number; costoCentavos: bigint } {
  const v = crearAlmacenUsoPlanes().obtener(claveContadorUso(tenantId, mes, feature));
  return { usado: v?.usado ?? 0, costoCentavos: v?.costoCentavos ?? 0n };
}

async function leerContadorDb(
  tenantId: string,
  mes: string,
  feature: string,
): Promise<{ usado: number; costoCentavos: bigint } | null> {
  try {
    const [fila] = await getControlDb()
      .select({ usado: usageCounters.usado, costoCentavos: usageCounters.costoCentavos })
      .from(usageCounters)
      .where(
        and(
          eq(usageCounters.tenantId, tenantId),
          eq(usageCounters.mes, mes),
          eq(usageCounters.feature, feature),
        ),
      )
      .limit(1);
    if (!fila) return null;
    return { usado: fila.usado, costoCentavos: fila.costoCentavos };
  } catch {
    return null;
  }
}

async function leerContadorPlanes(
  tenantId: string,
  mes: string,
  feature: string,
): Promise<{ usado: number; costoCentavos: bigint }> {
  const memoria = leerContadorMemoria(tenantId, mes, feature);
  const db = await leerContadorDb(tenantId, mes, feature);
  if (!db) return memoria;
  if (db.usado > memoria.usado || db.costoCentavos > memoria.costoCentavos) return db;
  return memoria;
}

function persistirUsoWaDiario(tenantId: string, dia: string, usoWa: number): Promise<boolean> {
  if (!RX_UUID.test(tenantId)) return Promise.resolve(false);
  return intentarAdmin((db) =>
    db
      .insert(tenantDailyUsage)
      .values({ tenantId, dia, tickets: 0, usoWa })
      .onConflictDoUpdate({
        target: [tenantDailyUsage.tenantId, tenantDailyUsage.dia],
        set: { usoWa },
      }),
  );
}

// P10-17 / PLAN-S12: usage_counters ya acumula bot y asistente; acá se
// proyecta a adminStore.usoDiario y, si el id es uuid, a tenant_daily_usage.
export async function sincronizarUsoDiarioDesdeContadores(dia: string = fechaAR()): Promise<void> {
  const mes = dia.slice(0, 7);
  await Promise.all(
    [...control.tenants.values()].map(async (t) => {
      const [bot, llm] = await Promise.all([
        leerContadorPlanes(t.id, mes, FEATURE_BOT),
        leerContadorPlanes(t.id, mes, FEATURE_ASISTENTE),
      ]);
      const uso: UsoDiarioContadores = {
        tenantId: t.id,
        dia,
        mensajesWa: bot.usado,
        consultasLlm: llm.usado,
        costoWaCentavos: bot.costoCentavos,
        costoLlmCentavos: llm.costoCentavos,
      };
      guardarUsoDiario(adminStore.usoDiario, uso);
      await persistirUsoWaDiario(t.id, dia, bot.usado);
    }),
  );
}

export function resumenUsoEnListadoTenants(
  tenantId: string,
  plan: string,
  dia: string = fechaAR(),
): { uso_wa: number; costo_alto: boolean } {
  const usos = [...adminStore.usoDiario.values()];
  const fila = usos.find((u) => u.tenantId === tenantId && u.dia === dia);
  const mes = dia.slice(0, 7);
  const marcado = estimarMargen({ tenantId, plan, mes, usos }).marcado;
  return { uso_wa: fila?.mensajesWa ?? 0, costo_alto: marcado };
}

export type DunningPolicyMem = {
  plan: string;
  diasGracia: number;
  diasASuspension: number;
  diasABaja: number;
  activa: boolean;
};

const TOPE_HIDRATAR = 500;

function isoFecha(d: Date | null | undefined): string | null {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export async function leerActosAdminMem(limite = TOPE_HIDRATAR): Promise<AdminActoMem[]> {
  try {
    const filas = await getControlDb()
      .select()
      .from(adminAuditLog)
      .orderBy(asc(adminAuditLog.creadoEn))
      .limit(limite);
    const salida: AdminActoMem[] = [];
    for (const f of filas) {
      const creadoEn = isoFecha(f.creadoEn);
      if (!creadoEn || typeof f.hash !== "string" || !f.detalle) continue;
      salida.push({
        id: f.hash,
        actorGoogleSub: f.actorGoogleSub,
        actoKind: f.actoKind,
        tenantId: f.tenantId,
        detalle: f.detalle,
        prevHash: f.prevHash,
        hash: f.hash,
        origen: f.origen,
        creadoEn,
      });
    }
    return salida;
  } catch {
    return [];
  }
}

export async function leerHealthAdminBatch(): Promise<AdminHealthMem[]> {
  try {
    const filas = await getControlDb().select().from(tenantHealthSignals);
    const salida: AdminHealthMem[] = [];
    for (const f of filas) {
      const actualizadoEn = isoFecha(f.actualizadoEn);
      if (!actualizadoEn || typeof f.tenantId !== "string" || typeof f.plan !== "string") continue;
      salida.push({
        tenantId: f.tenantId,
        plan: f.plan,
        estadoVisto: f.estadoVisto,
        ticketsHoy: f.ticketsHoy,
        demosPurgadas: f.demosPurgadas,
        cobrosCentavos: f.cobrosCentavos,
        ultimaSenalEn: isoFecha(f.ultimaSenalEn),
        actualizadoEn,
      });
    }
    return salida;
  } catch {
    return [];
  }
}

export async function leerAsientosAdminBatch(limite = TOPE_HIDRATAR): Promise<AdminAsientoMem[]> {
  try {
    const filas = await getControlDb()
      .select()
      .from(billingLedgerEntries)
      .orderBy(asc(billingLedgerEntries.creadoEn))
      .limit(limite);
    const salida: AdminAsientoMem[] = [];
    for (const f of filas) {
      const creadoEn = isoFecha(f.creadoEn);
      if (!creadoEn || typeof f.id !== "string" || typeof f.idempotencyKey !== "string") continue;
      salida.push({
        id: f.id,
        tenantId: f.tenantId,
        montoCentavos: f.montoCentavos,
        medio: f.medio,
        referenciaExterna: f.referenciaExterna,
        idempotencyKey: f.idempotencyKey,
        asientoCompensatorioDe: f.asientoCompensatorioDe ?? undefined,
        creadoPor: f.creadoPor,
        creadoEn,
      });
    }
    return salida;
  } catch {
    return [];
  }
}

export async function leerAsientosRecientesAdminBatch(limite = 5000): Promise<AdminAsientoMem[]> {
  try {
    const filas = await getControlDb()
      .select()
      .from(billingLedgerEntries)
      .orderBy(desc(billingLedgerEntries.creadoEn))
      .limit(limite);
    const salida: AdminAsientoMem[] = [];
    for (const f of filas) {
      const creadoEn = isoFecha(f.creadoEn);
      if (!creadoEn || typeof f.id !== "string" || typeof f.idempotencyKey !== "string") continue;
      salida.push({
        id: f.id,
        tenantId: f.tenantId,
        montoCentavos: f.montoCentavos,
        medio: f.medio,
        referenciaExterna: f.referenciaExterna,
        idempotencyKey: f.idempotencyKey,
        asientoCompensatorioDe: f.asientoCompensatorioDe ?? undefined,
        creadoPor: f.creadoPor,
        creadoEn,
      });
    }
    return salida;
  } catch {
    return [];
  }
}

export async function leerEventosVidaAdminBatch(limite = TOPE_HIDRATAR): Promise<AdminEventoVidaMem[]> {
  try {
    const filas = await getControlDb()
      .select()
      .from(tenantLifecycleEvents)
      .orderBy(asc(tenantLifecycleEvents.creadoEn))
      .limit(limite);
    const salida: AdminEventoVidaMem[] = [];
    for (const f of filas) {
      const creadoEn = isoFecha(f.creadoEn);
      if (!creadoEn || typeof f.id !== "string") continue;
      salida.push({
        id: f.id,
        tenantId: f.tenantId,
        deEstado: f.deEstado,
        aEstado: f.aEstado,
        motivo: f.motivo,
        actor: f.actor,
        idempotencyKey: f.idempotencyKey || f.id,
        creadoEn,
      });
    }
    return salida;
  } catch {
    return [];
  }
}

const UUID_OVERRIDE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function leerOverrideAdmin(
  tenantId: string,
  flag: string,
): Promise<{ ok: true; override: AdminOverrideMem | null } | { ok: false }> {
  if (!UUID_OVERRIDE_RE.test(tenantId) || !leerVarEntorno("CONTROL_DATABASE_URL")) {
    return { ok: false };
  }
  try {
    const filas = await getControlDb()
      .select()
      .from(tenantFeatureOverrides)
      .where(
        and(
          eq(tenantFeatureOverrides.tenantId, tenantId),
          eq(tenantFeatureOverrides.flag, flag),
        ),
      )
      .limit(1);
    const f = filas[0];
    if (!f) return { ok: true, override: null };
    const creadoEn = isoFecha(f.creadoEn) ?? new Date().toISOString();
    const override: AdminOverrideMem = {
      tenantId: f.tenantId,
      flag: f.flag,
      valor: f.valor,
      motivo: f.motivo,
      expiraEn: isoFecha(f.expiraEn),
      ...(f.creadoPor ? { creadoPor: f.creadoPor } : {}),
      creadoEn,
    };
    adminStore.overrides.set(`${tenantId}:${flag}`, override);
    return { ok: true, override };
  } catch (err) {
    console.warn("[admin-db] leerOverrideAdmin falló, usando memoria", err);
    return { ok: false };
  }
}

export async function leerOverridesAdminBatch(): Promise<AdminOverrideMem[]> {
  try {
    const filas = await getControlDb().select().from(tenantFeatureOverrides);
    const salida: AdminOverrideMem[] = [];
    for (const f of filas) {
      const creadoEn = isoFecha(f.creadoEn);
      if (!creadoEn || typeof f.tenantId !== "string" || typeof f.flag !== "string") continue;
      salida.push({
        tenantId: f.tenantId,
        flag: f.flag,
        valor: f.valor,
        motivo: f.motivo,
        expiraEn: isoFecha(f.expiraEn),
        creadoPor: f.creadoPor ?? undefined,
        creadoEn,
      });
    }
    return salida;
  } catch {
    return [];
  }
}

export async function leerPoliciesMoraAdminBatch(): Promise<Map<string, DunningPolicyMem>> {
  const salida = new Map<string, DunningPolicyMem>();
  try {
    const filas = await getControlDb().select().from(dunningPolicies);
    for (const f of filas) {
      if (typeof f.plan !== "string") continue;
      if (![f.diasGracia, f.diasASuspension, f.diasABaja].every((n) => Number.isInteger(n))) continue;
      salida.set(f.plan, {
        plan: f.plan,
        diasGracia: f.diasGracia,
        diasASuspension: f.diasASuspension,
        diasABaja: f.diasABaja,
        activa: f.activa,
      });
    }
  } catch {
    return new Map();
  }
  return salida;
}

export type PlanSuscripcionAdmin = PlanId | "prueba";

export interface ResumenSuscripcionAdmin {
  readonly plan: PlanSuscripcionAdmin;
  readonly estado_cobro: EstadoCobroSuscripcion;
  readonly origen: OrigenSuscripcion;
  readonly proximo_cobro: string | null;
  readonly plan_programado: PlanId | null;
  readonly fecha_cambio: string | null;
  readonly proveedor_ref: string | null;
  readonly precio_mensual_ars_custom: number | null;
  readonly cupo_empleados_custom: number | null;
  readonly mp_init_point_pendiente: string | null;
}

const PLANES_CATALOGO: ReadonlySet<string> = new Set<PlanId>(["basico", "plus", "pro"]);

function esPlanCatalogo(valor: string | null | undefined): valor is PlanId {
  return typeof valor === "string" && PLANES_CATALOGO.has(valor);
}

function planCanonicoDeTenant(t: Pick<ControlTenant, "plan" | "esDemo">): PlanSuscripcionAdmin {
  if (t.esDemo || t.plan === "demo" || t.plan === "prueba") return "prueba";
  if (t.plan === "plus") return "plus";
  if (t.plan === "pro") return "pro";
  return "basico";
}

export async function leerSuscripcionesAdminBatch(): Promise<Map<string, SuscripcionPlanes>> {
  const salida = new Map<string, SuscripcionPlanes>();
  const guardarPreferida = (s: SuscripcionPlanes) => {
    const previa = salida.get(s.tenantId);
    if (!previa || (previa.estado !== "activa" && s.estado === "activa")) {
      salida.set(s.tenantId, s);
    }
  };
  for (const s of crearAlmacenSuscripciones().comoMapaSoloLectura().values()) {
    guardarPreferida(s);
  }
  try {
    const filas = await getControlDb().select().from(subscriptions);
    for (const f of filas) {
      if (typeof f.tenantId !== "string" || typeof f.planId !== "string") continue;
      const estado = f.estado === "cancelada" ? "cancelada" : "activa";
      const sub: SuscripcionPlanes = {
        id: f.id,
        tenantId: f.tenantId,
        planId: f.planId,
        estado,
        desde: f.desde ?? null,
        hasta: f.hasta ?? null,
        planProgramado: f.planProgramado ?? null,
        proveedor: normalizarOrigen(f.proveedor),
        proveedorRef: f.proveedorRef ?? null,
        estadoCobro: normalizarEstadoCobro(f.estadoCobro, estado),
        proximoCobro: f.proximoCobro ?? null,
        fechaPrimerRechazo: f.fechaPrimerRechazo ?? null,
        motivoRechazo: f.motivoRechazo ?? null,
        precioMensualArsCustom: f.precioMensualArsCustom ?? null,
        cupoEmpleadosCustom: f.cupoEmpleadosCustom ?? null,
        mpInitPointPendiente: f.mpInitPointPendiente ?? null,
      };
      guardarPreferida(sub);
    }
  } catch {
    // Fallback al espejo en memoria.
  }
  return salida;
}

export function resumenSuscripcionTenant(
  tenant: Pick<ControlTenant, "id" | "plan" | "esDemo" | "estado" | "suspensionTipo"> & { trialHasta?: string | undefined },
  sub: SuscripcionPlanes | undefined,
  ahora: Date = new Date(),
): ResumenSuscripcionAdmin {
  if (!sub) {
    const plan = planCanonicoDeTenant(tenant);
    let estado_cobro: EstadoCobroSuscripcion = "activa";
    if (plan === "prueba") estado_cobro = "prueba";
    else if (tenant.estado === "baja") estado_cobro = "cancelada";
    else if (tenant.estado === "suspendido" && tenant.suspensionTipo === "mora") estado_cobro = "mora";
    return {
      plan,
      estado_cobro,
      origen: "manual",
      proximo_cobro: tenant.trialHasta ?? null,
      plan_programado: null,
      fecha_cambio: null,
      proveedor_ref: null,
      precio_mensual_ars_custom: null,
      cupo_empleados_custom: null,
      mp_init_point_pendiente: null,
    };
  }
  const planBase: PlanId = esPlanCatalogo(sub.planId) ? sub.planId : "basico";
  const programadoBase: PlanId | null = esPlanCatalogo(sub.planProgramado) ? sub.planProgramado : null;
  const vigente = planVigenteDe({
    planId: planBase,
    planProgramado: programadoBase,
    hasta: sub.hasta ?? null,
    ahora,
  });
  const estado_cobro =
    sub.estado === "cancelada"
      ? "cancelada"
      : normalizarEstadoCobro(sub.estadoCobro, sub.estado);
  return {
    plan: vigente.planId,
    estado_cobro,
    origen: normalizarOrigen(sub.proveedor),
    proximo_cobro: sub.proximoCobro
      ? sub.proximoCobro.toISOString()
      : estado_cobro === "prueba"
        ? (tenant.trialHasta ?? null)
        : null,
    plan_programado: vigente.planProgramado,
    fecha_cambio: vigente.planProgramado && sub.hasta ? sub.hasta.toISOString() : null,
    proveedor_ref: sub.proveedorRef ?? null,
    precio_mensual_ars_custom: sub.precioMensualArsCustom ?? null,
    cupo_empleados_custom: sub.cupoEmpleadosCustom ?? null,
    mp_init_point_pendiente: sub.mpInitPointPendiente ?? null,
  };
}

async function buscarSuscripcionActivaAdmin(tenantId: string): Promise<SuscripcionPlanes | undefined> {
  const mapa = crearAlmacenSuscripciones();
  const limpiarEspejoTenant = () => {
    const vivo = mapa.mapaVivo();
    for (const [k, s] of vivo.entries()) {
      if (s.tenantId === tenantId) vivo.delete(k);
    }
  };
  try {
    const filas = await getControlDb()
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.tenantId, tenantId));
    const f = filas.find((row) => row.estado === "activa");
    if (f && typeof f.planId === "string") {
      const fresca: SuscripcionPlanes = {
        id: f.id,
        tenantId: f.tenantId,
        planId: f.planId,
        estado: "activa",
        desde: f.desde ?? null,
        hasta: f.hasta ?? null,
        planProgramado: f.planProgramado ?? null,
        proveedor: normalizarOrigen(f.proveedor),
        proveedorRef: f.proveedorRef ?? null,
        estadoCobro: normalizarEstadoCobro(f.estadoCobro, "activa"),
        proximoCobro: f.proximoCobro ?? null,
        fechaPrimerRechazo: f.fechaPrimerRechazo ?? null,
        motivoRechazo: f.motivoRechazo ?? null,
        precioMensualArsCustom: f.precioMensualArsCustom ?? null,
        cupoEmpleadosCustom: f.cupoEmpleadosCustom ?? null,
        mpInitPointPendiente: f.mpInitPointPendiente ?? null,
      };
      limpiarEspejoTenant();
      mapa.guardar(fresca.id, fresca);
      return fresca;
    }
    if (filas.length > 0) {
      limpiarEspejoTenant();
      return undefined;
    }
  } catch (e) {
    if (e instanceof Error && !e.message.includes("CONTROL_DATABASE_URL")) {
      console.warn("[admin-db] buscarSuscripcionActivaAdmin", e);
    }
  }
  for (const s of mapa.comoMapaSoloLectura().values()) {
    if (s.tenantId === tenantId && s.estado === "activa") return s;
  }
  return undefined;
}

export async function tieneSuscripcionMercadopagoActiva(tenantId: string): Promise<boolean> {
  const activa = await buscarSuscripcionActivaAdmin(tenantId);
  return activa?.proveedor === "mercadopago";
}

export async function leerCupoEmpleadosCustomAdmin(tenantId: string): Promise<number | null> {
  const activa = await buscarSuscripcionActivaAdmin(tenantId);
  return activa?.cupoEmpleadosCustom ?? null;
}

export async function leerEnPruebaAdmin(tenantId: string): Promise<boolean> {
  const activa = await buscarSuscripcionActivaAdmin(tenantId);
  return activa?.estadoCobro === "prueba";
}

export function registrarPreapprovalAdmin(preapprovalId: string, tenantId: string, planId: PlanId): void {
  crearAlmacenPreapprovalTenants().guardar(preapprovalId, { tenantId, planId });
}

export async function aplicarOverrideManualSuscripcion(
  tenantId: string,
  planId: PlanId,
  opts?: {
    readonly precioMensualArsCustom?: number | null;
    readonly cupoEmpleadosCustom?: number | null;
    readonly origen?: OrigenSuscripcion;
    readonly proveedorRef?: string | null;
    readonly mpInitPointPendiente?: string | null;
  },
): Promise<{ readonly teniaMercadopagoActivo: boolean }> {
  const activa = await buscarSuscripcionActivaAdmin(tenantId);
  const mapa = crearAlmacenSuscripciones();
  const origen: OrigenSuscripcion = opts?.origen ?? "manual";
  const estadoCobro: EstadoCobroSuscripcion =
    origen === "mercadopago" && opts?.mpInitPointPendiente ? "pendiente" : "activa";
  const precioCustom = planId === "pro" ? (opts?.precioMensualArsCustom ?? null) : null;
  const cupoCustom = planId === "pro" ? (opts?.cupoEmpleadosCustom ?? null) : null;
  const mpLink = origen === "mercadopago" ? (opts?.mpInitPointPendiente ?? null) : null;

  if (!activa) {
    if (planId !== "pro" && !opts) return { teniaMercadopagoActivo: false };
    const nuevaId = crypto.randomUUID();
    const ahora = new Date();
    const nueva: SuscripcionPlanes = {
      id: nuevaId,
      tenantId,
      planId,
      estado: "activa",
      desde: ahora,
      hasta: null,
      planProgramado: null,
      proveedor: origen,
      proveedorRef: opts?.proveedorRef ?? null,
      estadoCobro,
      proximoCobro: null,
      fechaPrimerRechazo: null,
      precioMensualArsCustom: precioCustom,
      cupoEmpleadosCustom: cupoCustom,
      mpInitPointPendiente: mpLink,
    };
    mapa.guardar(nuevaId, nueva);
    await intentarAdmin((db) =>
      db.insert(subscriptions).values({
        id: nuevaId,
        tenantId,
        planId,
        estado: "activa",
        estadoCobro,
        desde: ahora,
        proveedor: origen,
        proveedorRef: opts?.proveedorRef ?? null,
        precioMensualArsCustom: precioCustom,
        cupoEmpleadosCustom: cupoCustom,
        mpInitPointPendiente: mpLink,
      }),
    );
    return { teniaMercadopagoActivo: false };
  }

  const teniaMercadopagoActivo = activa.proveedor === "mercadopago";
  const proveedorRef = opts?.proveedorRef !== undefined ? opts.proveedorRef : activa.proveedorRef ?? null;
  const actualizada: SuscripcionPlanes = {
    ...activa,
    planId,
    planProgramado: null,
    proveedor: origen,
    proveedorRef,
    estadoCobro,
    precioMensualArsCustom: precioCustom,
    cupoEmpleadosCustom: cupoCustom,
    mpInitPointPendiente: mpLink,
  };
  mapa.guardar(activa.id, actualizada);
  await intentarAdmin((db) =>
    db
      .update(subscriptions)
      .set({
        planId,
        planProgramado: null,
        proveedor: origen,
        proveedorRef,
        estadoCobro,
        precioMensualArsCustom: precioCustom,
        cupoEmpleadosCustom: cupoCustom,
        mpInitPointPendiente: mpLink,
      })
      .where(and(eq(subscriptions.id, activa.id), eq(subscriptions.tenantId, tenantId))),
  );
  return { teniaMercadopagoActivo };
}

export async function leerUsoDiarioAdminBatch(dia?: string): Promise<Map<string, UsoDiarioContadores>> {
  const salida = new Map<string, UsoDiarioContadores>();
  try {
    const q = getControlDb().select().from(tenantDailyUsage);
    const filas = dia ? await q.where(eq(tenantDailyUsage.dia, dia)) : await q;
    for (const f of filas) {
      if (typeof f.tenantId !== "string" || typeof f.dia !== "string") continue;
      const uso: UsoDiarioContadores = {
        tenantId: f.tenantId,
        dia: f.dia,
        mensajesWa: f.usoWa,
        consultasLlm: 0,
        costoWaCentavos: 0n,
        costoLlmCentavos: 0n,
      };
      salida.set(`${f.tenantId}|${f.dia}`, uso);
    }
  } catch {
    return new Map();
  }
  return salida;
}

export async function leerProspectosAdminBatch(): Promise<readonly Prospecto[]> {
  return listarProspectos();
}

function isoMasReciente(a: string | null, b: string | null | undefined): string | null {
  if (!b) return a;
  const msB = Date.parse(b);
  if (Number.isNaN(msB)) return a;
  if (!a) return new Date(msB).toISOString();
  const msA = Date.parse(a);
  if (Number.isNaN(msA) || msB > msA) return new Date(msB).toISOString();
  return a;
}

export async function actualizarTelemetriaRetencion(
  tenantId: string,
  patch: {
    readonly ultimaActividadAt?: string | null;
    readonly cantidadProductos?: number;
    readonly incrementarProductos?: number;
    readonly botsActivos?: number;
  },
): Promise<void> {
  if (!tenantId) return;
  const previa = adminStore.telemetriaRetencion.get(tenantId);
  const ultimaActividadAt = isoMasReciente(previa?.ultimaActividadAt ?? null, patch.ultimaActividadAt);
  let cantidadProductos = previa?.cantidadProductos ?? 0;
  const cantidadExplicita = enteroNoNegativoOpcional(patch.cantidadProductos);
  const incremento = enteroNoNegativoOpcional(patch.incrementarProductos);
  if (cantidadExplicita !== undefined) {
    cantidadProductos = cantidadExplicita;
  } else if (incremento !== undefined && incremento > 0) {
    cantidadProductos += incremento;
  }
  const botsExplicito = enteroNoNegativoOpcional(patch.botsActivos);
  const botsActivos = botsExplicito ?? previa?.botsActivos;

  adminStore.telemetriaRetencion.set(tenantId, {
    tenantId,
    ultimaActividadAt,
    cantidadProductos,
    ...(botsActivos !== undefined ? { botsActivos } : {}),
  });

  const fechaPatch = patch.ultimaActividadAt ? new Date(patch.ultimaActividadAt) : null;
  const fechaValida = fechaPatch && !Number.isNaN(fechaPatch.getTime()) ? fechaPatch : null;
  const hayCambiosDb =
    fechaValida !== null ||
    cantidadExplicita !== undefined ||
    (incremento !== undefined && incremento > 0) ||
    botsExplicito !== undefined;

  if (hayCambiosDb) {
    const tenant = control.tenants.get(tenantId);
    const salud = adminStore.health.get(tenantId);
    const fechaInsert = ultimaActividadAt ? new Date(ultimaActividadAt) : null;
    const setUpdate: Record<string, unknown> = { actualizadoEn: new Date() };
    if (fechaValida) {
      const fechaIso = fechaValida.toISOString();
      setUpdate.ultimaActividadAt = sql`GREATEST(COALESCE(${tenantHealthSignals.ultimaActividadAt}, ${fechaIso}::timestamp), ${fechaIso}::timestamp)`;
      setUpdate.ultimaSenalEn = sql`GREATEST(COALESCE(${tenantHealthSignals.ultimaSenalEn}, ${fechaIso}::timestamp), ${fechaIso}::timestamp)`;
    }
    if (cantidadExplicita !== undefined) {
      setUpdate.cantidadProductos = cantidadExplicita;
    } else if (incremento !== undefined && incremento > 0) {
      setUpdate.cantidadProductos = sql`${tenantHealthSignals.cantidadProductos} + ${incremento}`;
    }
    if (botsExplicito !== undefined) {
      setUpdate.botsActivos = botsExplicito;
    }

    await intentarAdmin((db) =>
      db
        .insert(tenantHealthSignals)
        .values({
          tenantId,
          plan: tenant?.plan ?? salud?.plan ?? "basico",
          estadoVisto: tenant?.estado ?? salud?.estadoVisto ?? "activo",
          ticketsHoy: salud?.ticketsHoy ?? 0,
          demosPurgadas: salud?.demosPurgadas ?? 0,
          cobrosCentavos: salud?.cobrosCentavos ?? 0n,
          ultimaSenalEn: fechaInsert,
          ultimaActividadAt: fechaInsert,
          cantidadProductos,
          botsActivos: botsExplicito ?? botsActivos ?? 0,
        })
        .onConflictDoUpdate({
          target: tenantHealthSignals.tenantId,
          set: setUpdate,
        }),
    );
  }
}

export async function leerTelemetriaRetencionAdminBatch(
  tenantIds: readonly string[],
): Promise<Map<string, TelemetriaRetencionTenant>> {
  const salida = new Map<string, TelemetriaRetencionTenant>();
  const botsDb = new Map<string, number>();
  const healthDb = new Map<
    string,
    { ultimaActividadAt: string | null; cantidadProductos: number; botsActivos: number }
  >();

  try {
    const [filasHealth, filasBots] = await Promise.all([
      getControlDb()
        .select({
          tenantId: tenantHealthSignals.tenantId,
          ultimaSenalEn: tenantHealthSignals.ultimaSenalEn,
          ultimaActividadAt: tenantHealthSignals.ultimaActividadAt,
          cantidadProductos: tenantHealthSignals.cantidadProductos,
          botsActivos: tenantHealthSignals.botsActivos,
        })
        .from(tenantHealthSignals),
      getControlDb()
        .select({ tenantId: tenantBotModules.tenantId, activo: tenantBotModules.activo })
        .from(tenantBotModules),
    ]);
    for (const f of filasHealth) {
      if (typeof f.tenantId !== "string") continue;
      const ultimaActividadAt = isoMasReciente(isoFecha(f.ultimaActividadAt), isoFecha(f.ultimaSenalEn));
      healthDb.set(f.tenantId, {
        ultimaActividadAt,
        cantidadProductos: Number.isFinite(f.cantidadProductos) ? Math.max(0, f.cantidadProductos) : 0,
        botsActivos: Number.isFinite(f.botsActivos) ? Math.max(0, f.botsActivos) : 0,
      });
    }
    for (const f of filasBots) {
      if (typeof f.tenantId !== "string") continue;
      if (!botsDb.has(f.tenantId)) botsDb.set(f.tenantId, 0);
      if (f.activo) botsDb.set(f.tenantId, (botsDb.get(f.tenantId) ?? 0) + 1);
    }
  } catch {
  }

  const botsMem = crearAlmacenBotModulos();
  for (const tenantId of tenantIds) {
    const mem = adminStore.telemetriaRetencion.get(tenantId);
    const dbRow = healthDb.get(tenantId);
    const modulosMem = botsMem.obtener(tenantId);
    const botsActivos =
      mem?.botsActivos ?? modulosMem?.activos.length ?? botsDb.get(tenantId) ?? dbRow?.botsActivos ?? 0;
    const ultimaActividadAt = isoMasReciente(mem?.ultimaActividadAt ?? null, dbRow?.ultimaActividadAt ?? null);
    salida.set(tenantId, {
      tenantId,
      ultimaActividadAt,
      cantidadProductos: mem?.cantidadProductos ?? dbRow?.cantidadProductos ?? 0,
      botsActivos,
    });
  }
  return salida;
}

export async function leerUsoMensualWhatsappAdmin(args: {
  readonly tenantIds: readonly string[];
  readonly mes?: string;
}): Promise<Map<string, number>> {
  return leerUsoMensualWhatsappPorTenant(args);
}

export async function leerErroresWebhookMpAdmin(limite = 50): Promise<readonly ErrorWebhookMp[]> {
  return listarErroresWebhookMp(limite);
}

export async function leerOutboxConversionesAdmin(): Promise<readonly EventoOutboxConversion[]> {
  return listarConversionesOutbox();
}

export async function leerEventoOutboxConversionAdmin(
  id: string,
): Promise<EventoOutboxConversion | null> {
  return obtenerConversionOutboxPorId(id);
}
