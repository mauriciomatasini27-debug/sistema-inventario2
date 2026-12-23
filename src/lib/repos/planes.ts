import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  COSTO_MENSAJE_WA_AR_CENTAVOS,
  COSTO_OCR_TRIAL_USD_CENTAVOS,
  costoContabilidadBotConsultaUsdCentavos,
  CUPO_TRIAL_ASISTENTE_IA,
  CUPO_TRIAL_OCR,
  CUPO_TRIAL_WHATSAPP,
  PLANES_ARS,
  planDe,
  resolverCatalogo,
  TARIFA_META_USD_FIJADA_EN_PRODUCTO,
  TECHO_COSTO_TRIAL_USD_CENTAVOS,
  type Catalogo,
  type Feature,
  type PlanCatalogo,
  type PlanId,
} from "../../modules/planes/catalogo.js";
import {
  actualizarMontoPreaprobacionMp,
  crearPreaprobacionMercadoPago,
  crearPreaprobacionSuscripcionMp,
  type CrearSuscripcionArgs,
  type EstadoPreapprovalMp,
  type ProveedorCobro,
  type ResultadoActualizacionMp,
  type ResultadoPreaprobacionMp,
  type ResultadoSuscripcionMp,
  type Suscripcion,
} from "../../modules/planes/proveedor.js";
import { finDeCicloMensual, inicioDiaAR, planVigenteDe } from "../../modules/planes/ciclo.js";
import { mpPreapprovalTenants } from "../../db/schema.js";
import {
  normalizarEstadoCobro,
  normalizarOrigen,
  ORIGENES_SUSCRIPCION,
  planFeatures,
  plans,
  subscriptions,
  usageCounters,
  type EstadoCobroSuscripcion,
  type OrigenSuscripcion,
} from "../../db/schema-planes.js";
import { getSharedDbPlataforma } from "../db.js";
import { leerVarEntorno } from "../env.js";
import { dbVivaTenant, type TenantDb } from "../server-db.js";
import { conTenant, esModoShared } from "../tenant-mode.js";
import { listarProspectosPendientesPreapproval } from "./prospectos.js";
import {
  crearAlmacenPreapprovalTenants,
  crearAlmacenSuscripciones,
  crearAlmacenUsoPlanes,
  type SuscripcionPlanes,
} from "./_almacen.js";
import { contarConsultasBotDelMes, contarConsultasBotTotales } from "./bot-consultas.js";
import { leerCostoIaAcumuladoMemoriaCentavos } from "./ia-uso.js";
import { fechaAR, mesAR, type FechaAR } from "../fecha-ar.js";

function primerDiaMesSiguienteAR(hoy: FechaAR): FechaAR {
  const anio = Number(hoy.slice(0, 4));
  const mes = Number(hoy.slice(5, 7));
  const proximoAnio = mes === 12 ? anio + 1 : anio;
  const proximoMes = mes === 12 ? 1 : mes + 1;
  return `${proximoAnio}-${String(proximoMes).padStart(2, "0")}-01` as FechaAR;
}

function diaMesTextoAR(fecha: FechaAR): string {
  return `${Number(fecha.slice(8, 10))}/${Number(fecha.slice(5, 7))}`;
}

// PLAN-S1/S10 (PRD-PLAN-01, ADR-0047): planes, suscripciones y contadores de
// uso. DB primero via dbVivaTenant(); solo en single sin base usa la memoria
// del corte 19. En multi sin base dbVivaTenant lanza BaseNoDisponible y se
// propaga (la ruta responde 503). El tenantId siempre lo da el llamador (la
// sesión); nunca sale de un cuerpo pedido por el usuario.

const ORDEN_PLANES: ReadonlyArray<PlanId> = ["basico", "plus", "pro"];

const FEATURES: ReadonlyArray<Feature> = [
  "nucleo",
  "alertas_email",
  "bot_consulta",
  "alertas_whatsapp",
  "bot_rubro",
  "asistente_ia",
  "facturacion_arca",
];

// PRD-PLAN-01 [tenant]: módulos de pago se apagan tras 7 días de cobro rechazado (núcleo sigue).
export const MORA_COBRO_DIAS = 7 as const;
const MS_POR_DIA = 86_400_000;

const FEATURES_MODULOS_PAGO: ReadonlySet<Feature> = new Set([
  "alertas_email",
  "bot_consulta",
  "alertas_whatsapp",
  "bot_rubro",
  "asistente_ia",
  "facturacion_arca",
]);

export type ActualizadorPreaprobacionMp = (args: {
  readonly preapprovalId: string;
  readonly planId: PlanId;
  readonly montoArs: number;
}) => Promise<ResultadoActualizacionMp>;

const actualizadorPorDefecto: ActualizadorPreaprobacionMp = (args) => actualizarMontoPreaprobacionMp(args);
let actualizadorMpActual: ActualizadorPreaprobacionMp = actualizadorPorDefecto;

export function usarActualizadorPreaprobacionMp(fn: ActualizadorPreaprobacionMp): void {
  actualizadorMpActual = fn;
}

export function reiniciarActualizadorPreaprobacionMp(): void {
  actualizadorMpActual = actualizadorPorDefecto;
}

export function olvidarMoraCobroEnMemoria(): void {
  crearAlmacenPreapprovalTenants().mapaVivo().clear();
  reiniciarActualizadorPreaprobacionMp();
}

const COLUMNAS_ESTADO_COBRO = ["estado_cobro", "proximo_cobro", "fecha_primer_rechazo", "motivo_rechazo"] as const;

function esColumnaFaltantePg(err: unknown, columnas: ReadonlyArray<string>): boolean {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur; i++) {
    if (typeof (cur as { code?: unknown }).code === "string" && (cur as { code: string }).code === "42703") {
      return true;
    }
    const msg = cur instanceof Error ? cur.message : String(cur);
    if (columnas.some((col) => msg.includes(col))) {
      return true;
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

function suscripcionAMemoria(sub: Suscripcion): SuscripcionPlanes {
  return {
    id: sub.id,
    tenantId: sub.tenantId,
    planId: sub.planId,
    estado: sub.estado,
    desde: sub.desde ?? null,
    hasta: sub.hasta ?? null,
    planProgramado: sub.planProgramado ?? null,
    proveedor: sub.origen ?? "manual",
    proveedorRef: sub.proveedorRef ?? null,
    estadoCobro: sub.estadoCobro ?? (sub.estado === "cancelada" ? "cancelada" : "activa"),
    proximoCobro: sub.proximoCobro ?? null,
    fechaPrimerRechazo: sub.fechaPrimerRechazo ?? null,
    ...(sub.motivoRechazo != null ? { motivoRechazo: sub.motivoRechazo } : {}),
    ...(sub.avisoRechazoEnviado ? { avisoRechazoEnviado: true } : {}),
    ...(sub.precioMensualArsCustom != null ? { precioMensualArsCustom: sub.precioMensualArsCustom } : {}),
    ...(sub.cupoEmpleadosCustom != null ? { cupoEmpleadosCustom: sub.cupoEmpleadosCustom } : {}),
    ...(sub.mpInitPointPendiente != null ? { mpInitPointPendiente: sub.mpInitPointPendiente } : {}),
  };
}

const RX_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function dbPreapprovalVinculo(): TenantDb | null {
  if (esModoShared() && leerVarEntorno("TENANT_DATABASE_URL")) return getSharedDbPlataforma();
  return dbVivaTenant();
}

function normalizarPlanIdOpcional(valor: string | null | undefined): PlanId | null {
  if (valor === "basico" || valor === "plus" || valor === "pro") return valor;
  return null;
}

async function persistirVinculoPreaprobacionDb(
  preapprovalId: string,
  tenantId: string,
  planId?: PlanId,
): Promise<void> {
  if (!RX_UUID.test(tenantId)) return;
  const db = dbPreapprovalVinculo();
  if (!db) return;
  const intentarSinPlanId = async () => {
    await db.execute(sql`
      INSERT INTO mp_preapproval_tenants (preapproval_id, tenant_id)
      VALUES (${preapprovalId}, ${tenantId})
      ON CONFLICT (preapproval_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id
    `);
  };
  try {
    if (planId) {
      await db
        .insert(mpPreapprovalTenants)
        .values({ preapprovalId, tenantId, planId })
        .onConflictDoUpdate({
          target: mpPreapprovalTenants.preapprovalId,
          set: { tenantId, planId },
        });
    } else {
      await intentarSinPlanId();
    }
  } catch (e) {
    if (planId && esColumnaFaltantePg(e, ["plan_id"])) {
      try {
        await intentarSinPlanId();
      } catch {
        // Sin base o schema viejo: el mapa en memoria sigue siendo el respaldo del proceso.
      }
    }
  }
}

export function vincularPreaprobacionTenant(
  preapprovalId: string,
  tenantId: string,
  planId?: PlanId,
): void {
  const almacen = crearAlmacenPreapprovalTenants();
  const previo = almacen.obtener(preapprovalId);
  almacen.guardar(preapprovalId, {
    tenantId,
    planId: planId ?? previo?.planId ?? null,
  });
  void persistirVinculoPreaprobacionDb(preapprovalId, tenantId, planId);
}

async function vinculoDePreapproval(
  preapprovalId: string,
): Promise<{ readonly tenantId: string; readonly planId: PlanId | null } | undefined> {
  const almacen = crearAlmacenPreapprovalTenants();
  const mem = almacen.obtener(preapprovalId);
  if (mem) return { tenantId: mem.tenantId, planId: normalizarPlanIdOpcional(mem.planId) };
  const db = dbPreapprovalVinculo();
  if (!db) return undefined;
  try {
    const filas = await db
      .select({ tenantId: mpPreapprovalTenants.tenantId, planId: mpPreapprovalTenants.planId })
      .from(mpPreapprovalTenants)
      .where(eq(mpPreapprovalTenants.preapprovalId, preapprovalId))
      .limit(1);
    const f = filas[0];
    if (!f) return undefined;
    const planId = normalizarPlanIdOpcional(f.planId);
    almacen.guardar(preapprovalId, { tenantId: f.tenantId, planId });
    return { tenantId: f.tenantId, planId };
  } catch (e) {
    if (!esColumnaFaltantePg(e, ["plan_id"])) return undefined;
    try {
      const filas = await db
        .select({ tenantId: mpPreapprovalTenants.tenantId })
        .from(mpPreapprovalTenants)
        .where(eq(mpPreapprovalTenants.preapprovalId, preapprovalId))
        .limit(1);
      const tid = filas[0]?.tenantId;
      if (!tid) return undefined;
      almacen.guardar(preapprovalId, { tenantId: tid, planId: null });
      return { tenantId: tid, planId: null };
    } catch {
      return undefined;
    }
  }
}

// P1-74: memoria del proceso y fila en mp_preapproval_tenants (migración 0044).
export async function tenantIdDePreapproval(preapprovalId: string): Promise<string | undefined> {
  return (await vinculoDePreapproval(preapprovalId))?.tenantId;
}

export async function planIdDePreapproval(preapprovalId: string): Promise<PlanId | null> {
  return (await vinculoDePreapproval(preapprovalId))?.planId ?? null;
}

function tenantIdEnEspejoPorPreapproval(preapprovalId: string): string | undefined {
  for (const s of crearAlmacenSuscripciones().comoMapaSoloLectura().values()) {
    if (s.estado === "activa" && s.proveedorRef === preapprovalId) return s.tenantId;
  }
  return undefined;
}

export interface ResultadoEstadoCobroMp {
  readonly tenantId: string;
  readonly planId: PlanId | null;
  readonly estadoCobro: EstadoCobroSuscripcion;
  readonly anteriorEstadoCobro: EstadoCobroSuscripcion | null;
  readonly avisoRechazoYaEnviado?: boolean;
}

function aplicarEstadoCobroEnMemoria(
  tenantId: string,
  estado: "activo" | "gracia" | "suspendido",
  ahora: Date,
  motivoRechazo?: string | null,
): {
  readonly estadoCobro: EstadoCobroSuscripcion;
  readonly fechaPrimerRechazo: Date | null;
  readonly motivoRechazo: string | null;
  readonly avisoRechazoYaEnviado: boolean;
  readonly planId: PlanId | null;
  readonly anteriorEstadoCobro: EstadoCobroSuscripcion | null;
  readonly habiaActiva: boolean;
} {
  const mapa = crearAlmacenSuscripciones();
  const actual = activaEnMemoria(tenantId);
  const anteriorEstadoCobro = actual?.estadoCobro ?? null;
  const planId = actual?.planId ?? null;
  if (estado === "activo") {
    if (actual) {
      const proximoCobro = inicioDiaAR(finDeCicloMensual(actual.desde ?? ahora, ahora));
      mapa.guardar(
        actual.id,
        suscripcionAMemoria({
          ...actual,
          estadoCobro: "activa",
          fechaPrimerRechazo: null,
          motivoRechazo: null,
          avisoRechazoEnviado: false,
          proximoCobro,
        }),
      );
    }
    return {
      estadoCobro: "activa",
      fechaPrimerRechazo: null,
      motivoRechazo: null,
      avisoRechazoYaEnviado: false,
      planId,
      anteriorEstadoCobro,
      habiaActiva: Boolean(actual),
    };
  }
  const fechaPrimerRechazo = actual?.fechaPrimerRechazo ?? ahora;
  const motivoResuelto = motivoRechazo ?? actual?.motivoRechazo ?? null;
  const enMora =
    estado === "suspendido" || ahora.getTime() - fechaPrimerRechazo.getTime() >= MORA_COBRO_DIAS * MS_POR_DIA;
  const estadoCobro: EstadoCobroSuscripcion = enMora ? "mora" : "gracia";
  if (actual) {
    mapa.guardar(
      actual.id,
      suscripcionAMemoria({
        ...actual,
        estadoCobro,
        fechaPrimerRechazo,
        motivoRechazo: motivoResuelto,
      }),
    );
  }
  return {
    estadoCobro,
    fechaPrimerRechazo,
    motivoRechazo: motivoResuelto,
    avisoRechazoYaEnviado: Boolean(actual?.avisoRechazoEnviado),
    planId,
    anteriorEstadoCobro,
    habiaActiva: Boolean(actual),
  };
}

async function persistirEstadoCobroEnDb(
  tenantId: string,
  estado: "activo" | "gracia" | "suspendido",
  ahora: Date,
  motivoRechazo?: string | null,
): Promise<ResultadoEstadoCobroMp | null> {
  const db = dbVivaTenant();
  if (!db) return null;
  try {
    const filas = await db
      .select({
        id: subscriptions.id,
        planId: subscriptions.planId,
        desde: subscriptions.desde,
        estadoCobro: subscriptions.estadoCobro,
        fechaPrimerRechazo: subscriptions.fechaPrimerRechazo,
        motivoRechazo: subscriptions.motivoRechazo,
      })
      .from(subscriptions)
      .where(and(eq(subscriptions.tenantId, tenantId), eq(subscriptions.estado, "activa")))
      .limit(1);
    const f = filas[0];
    if (!f) return null;
    const planId = esPlanConocido(f.planId) ? (f.planId as PlanId) : null;
    const anteriorEstadoCobro = normalizarEstadoCobro(f.estadoCobro, "activa");
    if (estado === "activo") {
      const proximoCobro = inicioDiaAR(finDeCicloMensual(f.desde ?? ahora, ahora));
      await db
        .update(subscriptions)
        .set({ estadoCobro: "activa", fechaPrimerRechazo: null, motivoRechazo: null, proximoCobro })
        .where(eq(subscriptions.id, f.id));
      return { tenantId, planId, estadoCobro: "activa", anteriorEstadoCobro };
    }
    const fechaPrimerRechazo = f.fechaPrimerRechazo ?? ahora;
    const motivoResuelto = motivoRechazo ?? f.motivoRechazo ?? null;
    const enMora =
      estado === "suspendido" || ahora.getTime() - fechaPrimerRechazo.getTime() >= MORA_COBRO_DIAS * MS_POR_DIA;
    const estadoCobro: EstadoCobroSuscripcion = enMora ? "mora" : "gracia";
    await db
      .update(subscriptions)
      .set({ estadoCobro, fechaPrimerRechazo, motivoRechazo: motivoResuelto })
      .where(eq(subscriptions.id, f.id));
    return { tenantId, planId, estadoCobro, anteriorEstadoCobro };
  } catch (e) {
    if (!esColumnaFaltantePg(e, COLUMNAS_ESTADO_COBRO)) crearAlmacenSuscripciones().anteFalloPersistencia(e);
    return null;
  }
}

export async function registrarEstadoCobroMp(args: {
  readonly preapprovalId: string;
  readonly estado: "activo" | "gracia" | "suspendido";
  readonly occurredAt?: string | undefined;
  readonly motivoRechazo?: string | null | undefined;
}): Promise<ResultadoEstadoCobroMp | null> {
  const tenantId =
    crearAlmacenPreapprovalTenants().obtener(args.preapprovalId)?.tenantId ??
    tenantIdEnEspejoPorPreapproval(args.preapprovalId);
  if (!tenantId) return null;
  const ahora = args.occurredAt ? new Date(args.occurredAt) : new Date();
  const mem = aplicarEstadoCobroEnMemoria(tenantId, args.estado, ahora, args.motivoRechazo);
  const dbRes = await persistirEstadoCobroEnDb(tenantId, args.estado, ahora, args.motivoRechazo);
  if (dbRes) {
    return { ...dbRes, avisoRechazoYaEnviado: mem.avisoRechazoYaEnviado };
  }
  if (!mem.habiaActiva) return null;
  return {
    tenantId,
    planId: mem.planId,
    estadoCobro: mem.estadoCobro,
    anteriorEstadoCobro: mem.anteriorEstadoCobro,
    avisoRechazoYaEnviado: mem.avisoRechazoYaEnviado,
  };
}

// P1-91: el pago rechazado llega con el preapproval_id del GET, que puede
// estar solo en la base. Se resuelve el comercio antes de marcar la mora.
export async function registrarCobroMpPorPreapproval(args: {
  readonly preapprovalId: string;
  readonly estado: "activo" | "gracia" | "suspendido";
  readonly occurredAt?: string | undefined;
  readonly motivoRechazo?: string | null | undefined;
}): Promise<ResultadoEstadoCobroMp | null> {
  const tenantId =
    crearAlmacenPreapprovalTenants().obtener(args.preapprovalId)?.tenantId ??
    tenantIdEnEspejoPorPreapproval(args.preapprovalId) ??
    (await tenantIdDePreapproval(args.preapprovalId));
  if (!tenantId) return null;
  const almacen = crearAlmacenPreapprovalTenants();
  if (!almacen.obtener(args.preapprovalId)) {
    almacen.guardar(args.preapprovalId, { tenantId, planId: null });
  }
  return registrarEstadoCobroMp(args);
}

export function marcarAvisoRechazoEnviado(tenantId: string): void {
  const actual = activaEnMemoria(tenantId);
  if (!actual) return;
  crearAlmacenSuscripciones().guardar(
    actual.id,
    suscripcionAMemoria({ ...actual, avisoRechazoEnviado: true }),
  );
}

export async function evaluarGraciasVencidas(ahora = new Date()): Promise<string[]> {
  const ahoraMs = ahora.getTime();
  const vencidos = new Set<string>();
  const mapa = crearAlmacenSuscripciones();
  for (const s of mapa.comoMapaSoloLectura().values()) {
    const sub = memoriaASuscripcion(s);
    if (sub.estadoCobro !== "gracia") continue;
    const ev = evaluarEstadoCobro(sub, ahoraMs);
    if (!ev.pasoAMora) continue;
    mapa.guardar(sub.id, suscripcionAMemoria(ev.sub));
    vencidos.add(sub.tenantId);
  }
  const db = dbVivaTenant();
  if (db) {
    try {
      const filas = await db
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.estado, "activa"), eq(subscriptions.estadoCobro, "gracia")));
      for (const f of filas) {
        const sub = filaASuscripcion(f);
        const ev = evaluarEstadoCobro(sub, ahoraMs);
        if (!ev.pasoAMora) continue;
        await db.update(subscriptions).set({ estadoCobro: "mora" }).where(eq(subscriptions.id, sub.id));
        vencidos.add(sub.tenantId);
      }
    } catch (e) {
      if (!esColumnaFaltantePg(e, COLUMNAS_ESTADO_COBRO)) mapa.anteFalloPersistencia(e);
    }
  }
  return [...vencidos];
}

export interface PreapprovalParaReconciliar {
  readonly preapprovalId: string;
  readonly tenantId: string | null;
}

export async function listarPreapprovalsParaReconciliar(): Promise<PreapprovalParaReconciliar[]> {
  const porId = new Map<string, PreapprovalParaReconciliar>();
  for (const s of crearAlmacenSuscripciones().comoMapaSoloLectura().values()) {
    const sub = memoriaASuscripcion(s);
    if (
      sub.estado === "activa" &&
      (sub.estadoCobro === "pendiente" || sub.estadoCobro === "gracia") &&
      sub.origen === "mercadopago" &&
      sub.proveedorRef
    ) {
      porId.set(sub.proveedorRef, { preapprovalId: sub.proveedorRef, tenantId: sub.tenantId });
    }
  }
  for (const p of await listarProspectosPendientesPreapproval()) {
    if (p.preapprovalId && !porId.has(p.preapprovalId)) {
      porId.set(p.preapprovalId, { preapprovalId: p.preapprovalId, tenantId: null });
    }
  }
  const db = dbVivaTenant();
  if (db) {
    try {
      const filas = await db
        .select({
          tenantId: subscriptions.tenantId,
          proveedorRef: subscriptions.proveedorRef,
        })
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.estado, "activa"),
            eq(subscriptions.proveedor, "mercadopago"),
            inArray(subscriptions.estadoCobro, ["pendiente", "gracia"]),
          ),
        );
      for (const f of filas) {
        if (f.proveedorRef && !porId.has(f.proveedorRef)) {
          porId.set(f.proveedorRef, { preapprovalId: f.proveedorRef, tenantId: f.tenantId });
        }
      }
    } catch (e) {
      if (!esColumnaFaltantePg(e, COLUMNAS_ESTADO_COBRO)) crearAlmacenSuscripciones().anteFalloPersistencia(e);
    }
  }
  const tenantsConCobroResuelto = new Set<string>();
  const refsYaRegistradas = new Set<string>();
  for (const s of crearAlmacenSuscripciones().comoMapaSoloLectura().values()) {
    const sub = memoriaASuscripcion(s);
    if (sub.origen === "mercadopago" && sub.proveedorRef) {
      refsYaRegistradas.add(sub.proveedorRef);
    }
    if (sub.estado === "activa" && (sub.estadoCobro === "activa" || sub.estadoCobro === "prueba")) {
      tenantsConCobroResuelto.add(sub.tenantId);
    }
  }
  for (const [preapprovalId, info] of crearAlmacenPreapprovalTenants().comoMapaSoloLectura().entries()) {
    if (
      !porId.has(preapprovalId) &&
      !refsYaRegistradas.has(preapprovalId) &&
      !tenantsConCobroResuelto.has(info.tenantId)
    ) {
      porId.set(preapprovalId, { preapprovalId, tenantId: info.tenantId });
    }
  }
  const dbVinculo = dbPreapprovalVinculo();
  if (dbVinculo) {
    try {
      const activasDb = await dbVinculo
        .select({ tenantId: subscriptions.tenantId, proveedorRef: subscriptions.proveedorRef })
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.estado, "activa"),
            inArray(subscriptions.estadoCobro, ["activa", "prueba"]),
          ),
        );
      for (const a of activasDb) {
        tenantsConCobroResuelto.add(a.tenantId);
        if (a.proveedorRef) refsYaRegistradas.add(a.proveedorRef);
      }
      const vinculos = await dbVinculo
        .select({
          preapprovalId: mpPreapprovalTenants.preapprovalId,
          tenantId: mpPreapprovalTenants.tenantId,
        })
        .from(mpPreapprovalTenants);
      for (const v of vinculos) {
        if (
          v.preapprovalId &&
          !porId.has(v.preapprovalId) &&
          !refsYaRegistradas.has(v.preapprovalId) &&
          !tenantsConCobroResuelto.has(v.tenantId)
        ) {
          porId.set(v.preapprovalId, { preapprovalId: v.preapprovalId, tenantId: v.tenantId });
        }
      }
    } catch {
      void 0;
    }
  }
  return [...porId.values()];
}

export async function obtenerPreapprovalMpDeTenant(tenantId: string): Promise<string | null> {
  const activa = await leerSuscripcionActiva(tenantId);
  if (activa?.origen === "mercadopago" && activa.proveedorRef) {
    return activa.proveedorRef;
  }
  for (const [preapprovalId, info] of crearAlmacenPreapprovalTenants().comoMapaSoloLectura().entries()) {
    if (info.tenantId === tenantId) return preapprovalId;
  }
  if (RX_UUID.test(tenantId)) {
    const dbVinculo = dbPreapprovalVinculo();
    if (dbVinculo) {
      try {
        const filas = await dbVinculo
          .select({ preapprovalId: mpPreapprovalTenants.preapprovalId })
          .from(mpPreapprovalTenants)
          .where(eq(mpPreapprovalTenants.tenantId, tenantId))
          .limit(1);
        if (filas[0]?.preapprovalId) return filas[0].preapprovalId;
      } catch {
        return null;
      }
    }
  }
  return null;
}

// P1-91: reason es el único campo libre del preapproval sin plan; el alta
// escribe "Plan <id>" y acá se recupera el plan para persistir subscriptions.
export function planIdDeReasonMp(reason: string | undefined): PlanId | null {
  if (!reason) return null;
  const m = reason.toLowerCase().match(/\b(basico|plus|pro)\b/);
  return m ? (m[1] as PlanId) : null;
}

async function marcarProveedorSuscripcionMp(suscripcionId: string, preapprovalId: string): Promise<void> {
  const db = dbVivaTenant();
  if (db) {
    try {
      await db
        .update(subscriptions)
        .set({ proveedor: "mercadopago", proveedorRef: preapprovalId })
        .where(eq(subscriptions.id, suscripcionId));
    } catch (e) {
      crearAlmacenSuscripciones().anteFalloPersistencia(e);
    }
  }
  const mapa = crearAlmacenSuscripciones();
  const actual = mapa.obtener(suscripcionId);
  if (actual) {
    mapa.guardar(suscripcionId, { ...actual, proveedor: "mercadopago", proveedorRef: preapprovalId });
  }
}

async function vinculoProveedorSuscripcion(
  suscripcionId: string,
): Promise<{ readonly proveedor: string | null; readonly proveedorRef: string | null }> {
  const db = dbVivaTenant();
  if (db) {
    try {
      const filas = await db
        .select({ proveedor: subscriptions.proveedor, proveedorRef: subscriptions.proveedorRef })
        .from(subscriptions)
        .where(eq(subscriptions.id, suscripcionId))
        .limit(1);
      const f = filas[0];
      if (f) return { proveedor: f.proveedor, proveedorRef: f.proveedorRef };
    } catch (e) {
      crearAlmacenSuscripciones().anteFalloPersistencia(e);
    }
  }
  const mem = crearAlmacenSuscripciones().obtener(suscripcionId);
  return { proveedor: mem?.proveedor ?? null, proveedorRef: mem?.proveedorRef ?? null };
}

export interface ResultadoAplicarPreapprovalMp {
  readonly suscripcion: Suscripcion | null;
  readonly pasoAActiva: boolean;
  readonly preapprovalAnterior: string | null;
}

// P1-91: estado real del preapproval → subscriptions. El CHECK de 0025
// solo admite activa|cancelada: authorized enciende, paused y cancelled
// apagan, pending no toca nada porque el cobro aún no ocurrió.
export async function aplicarEstadoPreapprovalMp(args: {
  readonly preapprovalId: string;
  readonly tenantId?: string | undefined;
  readonly planId?: PlanId | null | undefined;
  readonly estado: EstadoPreapprovalMp;
}): Promise<ResultadoAplicarPreapprovalMp> {
  const tenantId = args.tenantId ?? (await tenantIdDePreapproval(args.preapprovalId));
  if (!tenantId) return { suscripcion: null, pasoAActiva: false, preapprovalAnterior: null };
  vincularPreaprobacionTenant(args.preapprovalId, tenantId);
  if (args.estado === "pending") return { suscripcion: null, pasoAActiva: false, preapprovalAnterior: null };
  const estado: Exclude<EstadoPreapprovalMp, "pending"> = args.estado;
  // P1-91: el webhook corre sin middleware: en shared el contexto de comercio lo pone
  // acá el external_reference que devolvió MP.
  const aplicar = () =>
    aplicarEstadoPreapprovalEnTenant(args.preapprovalId, tenantId, args.planId ?? null, estado);
  return esModoShared() ? conTenant(tenantId, aplicar) : aplicar();
}

async function aplicarEstadoPreapprovalEnTenant(
  preapprovalId: string,
  tenantId: string,
  planId: PlanId | null,
  estado: Exclude<EstadoPreapprovalMp, "pending">,
): Promise<ResultadoAplicarPreapprovalMp> {
  if (estado === "authorized") {
    let activa = await leerSuscripcionActiva(tenantId);
    const preapprovalAnterior =
      activa &&
      activa.origen === "mercadopago" &&
      activa.proveedorRef &&
      activa.proveedorRef !== preapprovalId
        ? activa.proveedorRef
        : null;
    let pasoAActiva = false;
    if (!activa) {
      if (!planId) return { suscripcion: null, pasoAActiva: false, preapprovalAnterior: null };
      activa = await crearProveedorCobro().crearSuscripcion({ tenantId, planId });
      pasoAActiva = true;
    } else if (planId && activa.planId !== planId) {
      activa = await aplicarUpgradeInmediato({
        tenantId,
        suscripcionId: activa.id,
        planId,
      });
      pasoAActiva = true;
    } else if (activa.estadoCobro !== "activa") {
      pasoAActiva = true;
    }
    await marcarProveedorSuscripcionMp(activa.id, preapprovalId);
    await registrarEstadoCobroMp({ preapprovalId, estado: "activo" });
    return {
      suscripcion: (await leerSuscripcionActiva(tenantId)) ?? activa,
      pasoAActiva,
      preapprovalAnterior,
    };
  }
  const activa = await leerSuscripcionActiva(tenantId);
  if (!activa) return { suscripcion: null, pasoAActiva: false, preapprovalAnterior: null };
  const vinculo = await vinculoProveedorSuscripcion(activa.id);
  const esDeEstaPreaprobacion =
    vinculo.proveedorRef === preapprovalId ||
    (vinculo.proveedorRef == null && vinculo.proveedor === "mercadopago");
  if (!esDeEstaPreaprobacion) return { suscripcion: null, pasoAActiva: false, preapprovalAnterior: null };
  return {
    suscripcion: await crearProveedorCobro().cancelar(activa.id),
    pasoAActiva: false,
    preapprovalAnterior: null,
  };
}

function evaluarEstadoCobro(
  sub: Suscripcion,
  ahoraMs: number,
): { readonly sub: Suscripcion; readonly pasoAMora: boolean } {
  if (
    sub.estado === "activa" &&
    sub.fechaPrimerRechazo != null &&
    sub.estadoCobro !== "activa" &&
    sub.estadoCobro !== "mora" &&
    ahoraMs - sub.fechaPrimerRechazo.getTime() >= MORA_COBRO_DIAS * MS_POR_DIA
  ) {
    return { sub: { ...sub, estadoCobro: "mora" }, pasoAMora: true };
  }
  return { sub, pasoAMora: false };
}

function modulosPagosEnMora(sub: Suscripcion | null, ahoraMs: number): boolean {
  if (!sub || sub.estado !== "activa") return false;
  if (sub.estadoCobro === "mora") return true;
  if (sub.fechaPrimerRechazo != null && sub.estadoCobro !== "activa") {
    return ahoraMs - sub.fechaPrimerRechazo.getTime() >= MORA_COBRO_DIAS * MS_POR_DIA;
  }
  return false;
}

const RX_MES = /^\d{4}-\d{2}$/;

function esPlanConocido(id: string): id is PlanId {
  return (ORDEN_PLANES as ReadonlyArray<string>).includes(id);
}

function exigirTenant(tenantId: string): void {
  if (!tenantId) throw new Error("tenantId requerido");
}

// El 23505 vive en cause (el driver lo envuelve); el nombre del índice
// distingue la activa duplicada de otro choque único.
function esChoqueUnico(e: unknown, indice: string): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur; i++) {
    if (typeof (cur as { code?: unknown }).code === "string" && (cur as { code: string }).code === "23505") return true;
    const msg = cur instanceof Error ? cur.message : String(cur);
    if (msg.includes(indice)) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

function filaASuscripcion(f: typeof subscriptions.$inferSelect): Suscripcion {
  const estado = f.estado as Suscripcion["estado"];
  return {
    id: f.id,
    tenantId: f.tenantId,
    planId: f.planId as PlanId,
    estado,
    desde: f.desde,
    hasta: f.hasta,
    planProgramado: f.planProgramado != null && esPlanConocido(f.planProgramado) ? (f.planProgramado as PlanId) : null,
    estadoCobro: normalizarEstadoCobro(f.estadoCobro, estado),
    origen: normalizarOrigen(f.proveedor),
    proximoCobro: f.proximoCobro ?? null,
    fechaPrimerRechazo: f.fechaPrimerRechazo ?? null,
    ...(f.motivoRechazo != null ? { motivoRechazo: f.motivoRechazo } : {}),
    proveedorRef: f.proveedorRef ?? null,
    ...(f.precioMensualArsCustom != null ? { precioMensualArsCustom: f.precioMensualArsCustom } : {}),
    ...(f.cupoEmpleadosCustom != null ? { cupoEmpleadosCustom: f.cupoEmpleadosCustom } : {}),
    ...(f.mpInitPointPendiente != null ? { mpInitPointPendiente: f.mpInitPointPendiente } : {}),
  };
}

function memoriaASuscripcion(s: SuscripcionPlanes): Suscripcion {
  return {
    id: s.id,
    tenantId: s.tenantId,
    planId: s.planId as PlanId,
    estado: s.estado,
    desde: s.desde ?? null,
    hasta: s.hasta ?? null,
    planProgramado: s.planProgramado != null && esPlanConocido(s.planProgramado) ? (s.planProgramado as PlanId) : null,
    estadoCobro: normalizarEstadoCobro(s.estadoCobro, s.estado),
    origen: normalizarOrigen(s.proveedor),
    proximoCobro: s.proximoCobro ?? null,
    fechaPrimerRechazo: s.fechaPrimerRechazo ?? null,
    ...(s.motivoRechazo != null ? { motivoRechazo: s.motivoRechazo } : {}),
    ...(s.avisoRechazoEnviado ? { avisoRechazoEnviado: true } : {}),
    proveedorRef: s.proveedorRef ?? null,
    ...(s.precioMensualArsCustom != null ? { precioMensualArsCustom: s.precioMensualArsCustom } : {}),
    ...(s.cupoEmpleadosCustom != null ? { cupoEmpleadosCustom: s.cupoEmpleadosCustom } : {}),
    ...(s.mpInitPointPendiente != null ? { mpInitPointPendiente: s.mpInitPointPendiente } : {}),
  };
}

// Catálogo desde plans+plan_features. Features ausentes quedan como no
// incluidas sin cupo; planes fuera del trio conocido no se publican. Vacío es
// base sin semilla y cae al ejemplo, igual que el modo memoria.
async function catalogoDesdeDb(db: TenantDb): Promise<Catalogo | null> {
  const filasPlanes = await db.select().from(plans);
  const conocidos = filasPlanes.filter((f) => esPlanConocido(f.id));
  if (conocidos.length === 0) return null;
  const filasFeatures = await db.select().from(planFeatures);
  const porPlan = new Map<string, Map<string, (typeof filasFeatures)[number]>>();
  for (const f of filasFeatures) {
    let m = porPlan.get(f.planId);
    if (!m) {
      m = new Map();
      porPlan.set(f.planId, m);
    }
    m.set(f.feature, f);
  }
  const salida: PlanCatalogo[] = [];
  for (const id of ORDEN_PLANES) {
    const f = conocidos.find((p) => p.id === id);
    if (!f) continue;
    const planArs = planDe(PLANES_ARS, id);
    const feats = porPlan.get(id);
    const features = {} as Record<Feature, boolean>;
    const cupos = {} as Record<Feature, number | null>;
    for (const k of FEATURES) {
      features[k] = feats?.get(k)?.incluida ?? planArs.features[k];
      cupos[k] = f.ejemplo && k === "bot_consulta" ? planArs.cupos.bot_consulta : (feats?.get(k)?.cupoMensual ?? null);
    }
    salida.push(
      Object.freeze({
        id,
        nombre: f.nombre,
        precioMensualArs: planArs.precioMensualArs,
        precioMensualUSD: Number(f.precioMensualUsdCentavos) / 100,
        ejemplo: false,
        features: Object.freeze({ ...features }),
        cupos: Object.freeze({ ...cupos }),
        modulosRubro: Object.freeze([...f.modulosRubro]),
      }),
    );
  }
  return Object.freeze(salida);
}

export async function leerCatalogo(): Promise<Catalogo> {
  const db = dbVivaTenant();
  if (!db) return PLANES_ARS;
  try {
    return (await catalogoDesdeDb(db)) ?? PLANES_ARS;
  } catch (e) {
    crearAlmacenSuscripciones().anteFalloPersistencia(e);
    return PLANES_ARS;
  }
}

function activaEnMemoria(tenantId: string): Suscripcion | null {
  for (const s of crearAlmacenSuscripciones().comoMapaSoloLectura().values()) {
    if (s.tenantId === tenantId && s.estado === "activa") return memoriaASuscripcion(s);
  }
  return null;
}

// PLAN-S4: si el cambio programado ya llegó, el plan vigente es el programado
// (el resolvedor rueda sin job; la persistencia del rollover es best-effort).
function aplicarProgramado(sub: Suscripcion, ahora: Date): { readonly sub: Suscripcion; readonly aplico: boolean } {
  const vigente = planVigenteDe({
    planId: sub.planId,
    planProgramado: sub.planProgramado ?? null,
    hasta: sub.hasta ?? null,
    ahora,
  });
  if (vigente.planId === sub.planId) return { sub, aplico: false };
  // El ciclo nuevo arranca el día del cambio.
  return {
    sub: {
      ...sub,
      planId: vigente.planId,
      planProgramado: null,
      desde: sub.hasta ?? null,
      hasta: null,
      ...(vigente.planId !== "pro" ? { precioMensualArsCustom: null, cupoEmpleadosCustom: null } : {}),
    },
    aplico: true,
  };
}

function activaRoladaEnMemoria(
  tenantId: string,
  ahora: Date,
): { readonly sub: Suscripcion; readonly aplico: boolean } | null {
  const sub = activaEnMemoria(tenantId);
  if (!sub) return null;
  const r = aplicarProgramado(sub, ahora);
  const ev = evaluarEstadoCobro(r.sub, ahora.getTime());
  if (r.aplico || ev.pasoAMora) crearAlmacenSuscripciones().guardar(ev.sub.id, suscripcionAMemoria(ev.sub));
  return { sub: ev.sub, aplico: r.aplico };
}

async function actualizarPlanVinculoPreapprovalBestEffort(
  preapprovalId: string,
  tenantId: string,
  planId: PlanId,
): Promise<void> {
  const actual = crearAlmacenPreapprovalTenants().obtener(preapprovalId);
  if (actual && actual.tenantId === tenantId) {
    crearAlmacenPreapprovalTenants().guardar(preapprovalId, { ...actual, planId });
  }
  const db = dbPreapprovalVinculo();
  if (!db || !RX_UUID.test(tenantId)) return;
  try {
    await db
      .update(mpPreapprovalTenants)
      .set({ planId })
      .where(and(eq(mpPreapprovalTenants.preapprovalId, preapprovalId), eq(mpPreapprovalTenants.tenantId, tenantId)));
  } catch {
    void 0;
  }
}

async function notificarBajaProgramadaMpBestEffort(sub: Suscripcion): Promise<void> {
  if (sub.origen !== "mercadopago" || !sub.proveedorRef) return;
  const montoArs = planDe(PLANES_ARS, sub.planId).precioMensualArs;
  try {
    const res = await actualizadorMpActual({
      preapprovalId: sub.proveedorRef,
      planId: sub.planId,
      montoArs,
    });
    if (res.ok) {
      await actualizarPlanVinculoPreapprovalBestEffort(sub.proveedorRef, sub.tenantId, sub.planId);
      return;
    }
    console.error("[mp] actualizar_monto_baja fallo", {
      preapprovalId: sub.proveedorRef,
      planId: sub.planId,
      montoArs,
      motivo: res.motivo,
    });
  } catch (error) {
    console.error("[mp] actualizar_monto_baja error", {
      preapprovalId: sub.proveedorRef,
      planId: sub.planId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function seleccionarSuscripcionEnDb(
  db: TenantDb,
  condicion: ReturnType<typeof and> | ReturnType<typeof eq>,
): Promise<Suscripcion | null> {
  try {
    const filas = await db.select().from(subscriptions).where(condicion).limit(1);
    return filas[0] ? filaASuscripcion(filas[0]) : null;
  } catch (e) {
    if (!esColumnaFaltantePg(e, COLUMNAS_ESTADO_COBRO)) throw e;
    const filas = await db
      .select({
        id: subscriptions.id,
        tenantId: subscriptions.tenantId,
        planId: subscriptions.planId,
        estado: subscriptions.estado,
        desde: subscriptions.desde,
        hasta: subscriptions.hasta,
        planProgramado: subscriptions.planProgramado,
        proveedor: subscriptions.proveedor,
        proveedorRef: subscriptions.proveedorRef,
      })
      .from(subscriptions)
      .where(condicion)
      .limit(1);
    const f = filas[0];
    if (!f) return null;
    const mem = crearAlmacenSuscripciones().obtener(f.id);
    return {
      id: f.id,
      tenantId: f.tenantId,
      planId: f.planId as PlanId,
      estado: f.estado as Suscripcion["estado"],
      desde: f.desde,
      hasta: f.hasta,
      planProgramado: f.planProgramado != null && esPlanConocido(f.planProgramado) ? (f.planProgramado as PlanId) : null,
      estadoCobro: normalizarEstadoCobro(mem?.estadoCobro, f.estado as Suscripcion["estado"]),
      origen: normalizarOrigen(f.proveedor),
      proximoCobro: mem?.proximoCobro ?? null,
      fechaPrimerRechazo: mem?.fechaPrimerRechazo ?? null,
      ...(mem?.motivoRechazo != null ? { motivoRechazo: mem.motivoRechazo } : {}),
      proveedorRef: f.proveedorRef ?? null,
      ...(mem?.precioMensualArsCustom != null ? { precioMensualArsCustom: mem.precioMensualArsCustom } : {}),
      ...(mem?.cupoEmpleadosCustom != null ? { cupoEmpleadosCustom: mem.cupoEmpleadosCustom } : {}),
      ...(mem?.mpInitPointPendiente != null ? { mpInitPointPendiente: mem.mpInitPointPendiente } : {}),
    };
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esUuid(valor: string): boolean {
  return UUID_RE.test(valor);
}

async function seleccionarActivaEnDb(db: TenantDb, tenantId: string): Promise<Suscripcion | null> {
  // P10-110 [tenant]: subscriptions.tenant_id es uuid; un slug no-UUID nunca existe en PG y evitaría 22P02 -> 503.
  if (!esUuid(tenantId)) return null;
  return seleccionarSuscripcionEnDb(db, and(eq(subscriptions.tenantId, tenantId), eq(subscriptions.estado, "activa")));
}

export async function leerSuscripcionActiva(tenantId: string): Promise<Suscripcion | null> {
  exigirTenant(tenantId);
  const ahora = new Date();
  const db = dbVivaTenant();
  if (!db) {
    const res = activaRoladaEnMemoria(tenantId, ahora);
    if (res?.aplico) await notificarBajaProgramadaMpBestEffort(res.sub);
    return res?.sub ?? null;
  }
  try {
    const base = await seleccionarActivaEnDb(db, tenantId);
    if (!base) {
      const res = activaRoladaEnMemoria(tenantId, ahora);
      if (res?.aplico) await notificarBajaProgramadaMpBestEffort(res.sub);
      return res?.sub ?? null;
    }
    const r = aplicarProgramado(base, ahora);
    const ev = evaluarEstadoCobro(r.sub, ahora.getTime());
    if (r.aplico || ev.pasoAMora) {
      const baseSet = {
        ...(r.aplico ? { planId: ev.sub.planId, planProgramado: null, desde: ev.sub.desde ?? new Date(), hasta: null } : {}),
        ...(ev.pasoAMora ? { estadoCobro: "mora" as const } : {}),
      };
      const conCustom =
        r.aplico && ev.sub.planId !== "pro"
          ? { ...baseSet, precioMensualArsCustom: null, cupoEmpleadosCustom: null }
          : baseSet;
      try {
        await db.update(subscriptions).set(conCustom).where(eq(subscriptions.id, ev.sub.id));
      } catch (e) {
        if (esColumnaFaltantePg(e, ["precio_mensual_ars_custom", "cupo_empleados_custom"])) {
          try {
            await db.update(subscriptions).set(baseSet).where(eq(subscriptions.id, ev.sub.id));
          } catch (e2) {
            if (!esColumnaFaltantePg(e2, COLUMNAS_ESTADO_COBRO)) crearAlmacenSuscripciones().anteFalloPersistencia(e2);
          }
        } else if (!esColumnaFaltantePg(e, COLUMNAS_ESTADO_COBRO)) {
          crearAlmacenSuscripciones().anteFalloPersistencia(e);
        }
      }
    }
    crearAlmacenSuscripciones().guardar(ev.sub.id, suscripcionAMemoria(ev.sub));
    if (r.aplico) await notificarBajaProgramadaMpBestEffort(ev.sub);
    return ev.sub;
  } catch (e) {
    crearAlmacenSuscripciones().anteFalloPersistencia(e);
    const res = activaRoladaEnMemoria(tenantId, ahora);
    if (res?.aplico) await notificarBajaProgramadaMpBestEffort(res.sub);
    return res?.sub ?? null;
  }
}

export interface InclusionPlan {
  readonly incluida: boolean;
  readonly cupo: number | null;
  readonly planId: PlanId | null;
}

// Único resolvedor de acceso por plan: sin suscripción activa nada está
// incluido (cierra en falso en vez de regalar módulos).
export async function planIncluye(tenantId: string, feature: Feature): Promise<InclusionPlan> {
  exigirTenant(tenantId);
  const activa = await leerSuscripcionActiva(tenantId);
  if (!activa) return { incluida: false, cupo: null, planId: null };
  const catalogo = await leerCatalogo();
  const plan = catalogo.find((p) => p.id === activa.planId) ?? null;
  if (!plan) return { incluida: false, cupo: null, planId: activa.planId };
  if (activa.estadoCobro === "prueba") {
    if (feature !== "nucleo" && modulosPagosEnMora(activa, Date.now())) {
      return { incluida: false, cupo: null, planId: plan.id };
    }
    if (feature === "facturacion_arca" || !FEATURES_INCLUIDAS_EN_TRIAL.has(feature)) {
      return { incluida: false, cupo: null, planId: plan.id };
    }
    if (feature === "bot_consulta") {
      return { incluida: true, cupo: CUPO_TRIAL_WHATSAPP, planId: plan.id };
    }
    if (feature === "asistente_ia") {
      return { incluida: true, cupo: CUPO_TRIAL_ASISTENTE_IA, planId: plan.id };
    }
    return { incluida: true, cupo: null, planId: plan.id };
  }
  const incluidaPlan = plan.features[feature] === true;
  if (!incluidaPlan) return { incluida: false, cupo: null, planId: plan.id };
  if (
    feature !== "nucleo" &&
    FEATURES_MODULOS_PAGO.has(feature) &&
    modulosPagosEnMora(activa, Date.now())
  ) {
    return { incluida: false, cupo: null, planId: plan.id };
  }
  // P10-110 [fiscal]: la Facturación ARCA no se regala durante la prueba de 14 días ni con cobro cancelado.
  if (
    feature === "facturacion_arca" &&
    activa.estadoCobro !== "activa" &&
    activa.estadoCobro !== "gracia"
  ) {
    return { incluida: false, cupo: null, planId: plan.id };
  }
  return { incluida: true, cupo: plan.cupos[feature] ?? null, planId: plan.id };
}

export type ResultadoCupoConsultaBot =
  | { readonly tipo: "seguir" }
  | { readonly tipo: "aviso"; readonly usado: number; readonly cupo: number }
  | { readonly tipo: "agotado"; readonly mensaje: string; readonly usado: number; readonly cupo: number }
  | { readonly tipo: "suspendida"; readonly mensaje: string };

// WA-CUPO / PLAN-S6: mora suspende antes del techo mensual; PLAN-S11 avisa al
// 80% y corta al 100% sin gastar cupo en el mensaje agotado.
export async function evaluarCupoConsultaBot(args: {
  readonly tenantId: string;
  readonly ahoraMs: number;
}): Promise<ResultadoCupoConsultaBot> {
  exigirTenant(args.tenantId);
  const activa = await leerSuscripcionActiva(args.tenantId);
  if (modulosPagosEnMora(activa, args.ahoraMs)) {
    return {
      tipo: "suspendida",
      mensaje: "La cuenta está suspendida. Regularizá la suscripción para seguir operando.",
    };
  }
  const inc = await planIncluye(args.tenantId, "bot_consulta");
  if (!inc.incluida || inc.cupo === null) return { tipo: "seguir" };
  const enPrueba = activa?.estadoCobro === "prueba";
  const usado = enPrueba
    ? await contarConsultasBotTotales(args.tenantId)
    : await contarConsultasBotDelMes(args.tenantId, args.ahoraMs);
  const cupo = inc.cupo;
  if (enPrueba) {
    const costoTrial = await sumarCostoTecnicoTrialCentavos(args.tenantId);
    if (costoTrial >= TECHO_COSTO_TRIAL_USD_CENTAVOS) {
      return {
        tipo: "agotado",
        mensaje: "Llegaste al límite de uso incluido en tu prueba gratis. Suscribite desde Ajustes → Plan para seguir operando sin cortes.",
        usado,
        cupo,
      };
    }
  }
  if (usado >= cupo) {
    if (enPrueba) {
      return {
        tipo: "agotado",
        mensaje: `Llegaste al cupo de ${cupo} consultas de WhatsApp de tu prueba gratis. Suscribite desde Ajustes → Plan para seguir operando.`,
        usado,
        cupo,
      };
    }
    const reinicia_el = primerDiaMesSiguienteAR(fechaAR(args.ahoraMs));
    const mensaje = `Llegaste al cupo de WhatsApp del mes. Se reinicia el ${diaMesTextoAR(reinicia_el)}.`;
    return { tipo: "agotado", mensaje, usado, cupo };
  }
  const proximo = usado + 1;
  if (proximo * 100 >= cupo * 80) return { tipo: "aviso", usado: proximo, cupo };
  return { tipo: "seguir" };
}

let proximoMem = 1;

function crearEnMemoria(args: CrearSuscripcionArgs): Suscripcion {
  const mapa = crearAlmacenSuscripciones();
  for (const s of mapa.mapaVivo().values()) {
    if (s.tenantId === args.tenantId && s.estado === "activa") {
      mapa.guardar(s.id, { ...s, estado: "cancelada", estadoCobro: "cancelada" });
    }
  }
  const sub: Suscripcion = {
    id: `sub-mem-${proximoMem++}`,
    tenantId: args.tenantId,
    planId: args.planId,
    estado: "activa",
    desde: new Date(),
    hasta: null,
    planProgramado: null,
    estadoCobro: args.estadoCobro ?? "activa",
    origen: args.origen ?? "manual",
    proximoCobro: args.proximoCobro ?? null,
    fechaPrimerRechazo: null,
    proveedorRef: args.proveedorRef ?? null,
    ...(args.mpInitPointPendiente != null ? { mpInitPointPendiente: args.mpInitPointPendiente } : {}),
  };
  mapa.guardar(sub.id, suscripcionAMemoria(sub));
  return sub;
}

function programarEnMemoria(args: {
  readonly tenantId: string;
  readonly suscripcionId: string;
  readonly planProgramado: PlanId | null;
  readonly hasta: Date | null;
}): Suscripcion {
  const mapa = crearAlmacenSuscripciones();
  const actual = mapa.obtener(args.suscripcionId);
  if (!actual || actual.tenantId !== args.tenantId) {
    throw new Error(`suscripción desconocida: ${args.suscripcionId}`);
  }
  const next: SuscripcionPlanes = { ...actual, planProgramado: args.planProgramado, hasta: args.hasta };
  mapa.guardar(args.suscripcionId, next);
  return memoriaASuscripcion(next);
}

function upgradeEnMemoria(args: {
  readonly tenantId: string;
  readonly suscripcionId: string;
  readonly planId: PlanId;
}): Suscripcion {
  const mapa = crearAlmacenSuscripciones();
  const actual = mapa.obtener(args.suscripcionId);
  if (!actual || actual.tenantId !== args.tenantId || actual.estado !== "activa") {
    throw new Error(`suscripción desconocida: ${args.suscripcionId}`);
  }
  const next: SuscripcionPlanes = { ...actual, planId: args.planId, planProgramado: null };
  mapa.guardar(args.suscripcionId, next);
  return memoriaASuscripcion(next);
}

// PLAN-S3: el plan vigente pasa al destino en el acto. La ruta solo lo llama
// con un cobro confirmado. Limpia plan_programado para que una baja agendada
// no pise el upgrade. El update filtra por tenantId.
export async function aplicarUpgradeInmediato(args: {
  readonly tenantId: string;
  readonly suscripcionId: string;
  readonly planId: PlanId;
}): Promise<Suscripcion> {
  exigirTenant(args.tenantId);
  const db = dbVivaTenant();
  if (!db) return upgradeEnMemoria(args);
  try {
    const actual = await seleccionarSuscripcionEnDb(
      db,
      and(eq(subscriptions.id, args.suscripcionId), eq(subscriptions.tenantId, args.tenantId)),
    );
    if (!actual || actual.estado !== "activa") throw new Error(`suscripción desconocida: ${args.suscripcionId}`);
    await db
      .update(subscriptions)
      .set({ planId: args.planId, planProgramado: null })
      .where(and(eq(subscriptions.id, args.suscripcionId), eq(subscriptions.tenantId, args.tenantId)));
    const sub: Suscripcion = { ...actual, planId: args.planId, planProgramado: null };
    crearAlmacenSuscripciones().guardar(sub.id, suscripcionAMemoria(sub));
    return sub;
  } catch (e) {
    if (esErrorPropio(e)) throw e;
    crearAlmacenSuscripciones().anteFalloPersistencia(e);
    return upgradeEnMemoria(args);
  }
}

// PLAN-S4: guarda (o cancela, con null) el cambio de plan programado en la
// suscripción activa junto con `hasta`, la fecha en que rige, para que el
// rollover no dependa de cuándo se lea. DB primero con el mismo patrón
// memoria/DB del resto del repo; no toca el plan vigente.
export async function programarCambioPlan(args: {
  readonly tenantId: string;
  readonly suscripcionId: string;
  readonly planProgramado: PlanId | null;
  readonly hasta: Date | null;
}): Promise<Suscripcion> {
  exigirTenant(args.tenantId);
  const db = dbVivaTenant();
  if (!db) return programarEnMemoria(args);
  try {
    const actual = await seleccionarSuscripcionEnDb(
      db,
      and(eq(subscriptions.id, args.suscripcionId), eq(subscriptions.tenantId, args.tenantId)),
    );
    if (!actual || actual.estado !== "activa") throw new Error(`suscripción desconocida: ${args.suscripcionId}`);
    await db
      .update(subscriptions)
      .set({ planProgramado: args.planProgramado, hasta: args.hasta })
      .where(eq(subscriptions.id, args.suscripcionId));
    const sub: Suscripcion = { ...actual, planProgramado: args.planProgramado, hasta: args.hasta };
    crearAlmacenSuscripciones().guardar(sub.id, suscripcionAMemoria(sub));
    return sub;
  } catch (e) {
    if (esErrorPropio(e)) throw e;
    crearAlmacenSuscripciones().anteFalloPersistencia(e);
    return programarEnMemoria(args);
  }
}

function cancelarEnMemoria(suscripcionId: string): Suscripcion {
  const mapa = crearAlmacenSuscripciones();
  const actual = mapa.obtener(suscripcionId);
  if (!actual) throw new Error(`suscripción desconocida: ${suscripcionId}`);
  const cancelada: SuscripcionPlanes = { ...actual, estado: "cancelada", estadoCobro: "cancelada" };
  mapa.guardar(suscripcionId, cancelada);
  return memoriaASuscripcion(cancelada);
}

function estadoEnMemoria(suscripcionId: string): Suscripcion {
  const actual = crearAlmacenSuscripciones().obtener(suscripcionId);
  if (!actual) throw new Error(`suscripción desconocida: ${suscripcionId}`);
  return memoriaASuscripcion(actual);
}

function esErrorPropio(e: unknown): boolean {
  return (
    e instanceof Error &&
    (e.message.startsWith("plan desconocido") ||
      e.message.startsWith("suscripción desconocida") ||
      e.message.startsWith("el tenant ya tiene"))
  );
}

// Cobro sobre subscriptions. Crear con una activa vigente la reemplaza: en la
// misma transacción cancela la anterior y crea la nueva, así el índice parcial
// subscriptions_tenant_activa_uq nunca ve dos activas. Una carrera entre dos
// altas responde "activa en curso" en la perdedora en vez de duplicar.
export class ProveedorCobroDb implements ProveedorCobro {
  async crearSuscripcion(args: CrearSuscripcionArgs): Promise<Suscripcion> {
    exigirTenant(args.tenantId);
    const db = dbVivaTenant();
    if (!db) {
      planDe(resolverCatalogo(), args.planId);
      return crearEnMemoria(args);
    }
    const origen: OrigenSuscripcion = args.origen ?? "manual";
    const estadoCobro: EstadoCobroSuscripcion = args.estadoCobro ?? "activa";
    const proximoCobro = args.proximoCobro ?? null;
    const proveedorRef = args.proveedorRef ?? null;
    try {
      const catalogo = (await catalogoDesdeDb(db)) ?? resolverCatalogo();
      planDe(catalogo, args.planId);
      const id = randomUUID();
      const insertar = async (conNuevasColumnas: boolean) => {
        await db.transaction(async (tx) => {
          if (conNuevasColumnas) {
            await tx
              .update(subscriptions)
              .set({
                estado: "cancelada",
                hasta: new Date(),
                estadoCobro: "cancelada",
              })
              .where(and(eq(subscriptions.tenantId, args.tenantId), eq(subscriptions.estado, "activa")));
            await tx.insert(subscriptions).values({
              id,
              tenantId: args.tenantId,
              planId: args.planId,
              estado: "activa",
              proveedor: origen,
              proveedorRef,
              estadoCobro,
              proximoCobro,
              fechaPrimerRechazo: null,
              mpInitPointPendiente: args.mpInitPointPendiente ?? null,
            });
          } else {
            await tx.execute(sql`
              UPDATE subscriptions
              SET estado = 'cancelada', hasta = now()
              WHERE tenant_id = ${args.tenantId} AND estado = 'activa'
            `);
            await tx.execute(sql`
              INSERT INTO subscriptions (id, tenant_id, plan_id, estado, proveedor, proveedor_ref)
              VALUES (${id}, ${args.tenantId}, ${args.planId}, 'activa', ${origen}, ${proveedorRef})
            `);
          }
        });
      };
      try {
        await insertar(true);
      } catch (e) {
        if (!esColumnaFaltantePg(e, COLUMNAS_ESTADO_COBRO)) throw e;
        await insertar(false);
      }
      const sub: Suscripcion = {
        id,
        tenantId: args.tenantId,
        planId: args.planId,
        estado: "activa",
        estadoCobro,
        origen,
        proximoCobro,
        fechaPrimerRechazo: null,
        proveedorRef,
        ...(args.mpInitPointPendiente != null ? { mpInitPointPendiente: args.mpInitPointPendiente } : {}),
      };
      crearAlmacenSuscripciones().guardar(id, suscripcionAMemoria(sub));
      return sub;
    } catch (e) {
      if (esErrorPropio(e)) throw e;
      if (esChoqueUnico(e, "subscriptions_tenant_activa_uq")) {
        throw new Error("el tenant ya tiene una suscripción activa en curso");
      }
      crearAlmacenSuscripciones().anteFalloPersistencia(e);
      return crearEnMemoria(args);
    }
  }

  async cancelar(suscripcionId: string): Promise<Suscripcion> {
    const db = dbVivaTenant();
    if (!db) return cancelarEnMemoria(suscripcionId);
    try {
      const actual = await seleccionarSuscripcionEnDb(db, eq(subscriptions.id, suscripcionId));
      if (!actual) throw new Error(`suscripción desconocida: ${suscripcionId}`);
      if (actual.estado !== "cancelada") {
        try {
          await db
            .update(subscriptions)
            .set({ estado: "cancelada", estadoCobro: "cancelada", hasta: new Date() })
            .where(eq(subscriptions.id, suscripcionId));
        } catch (e) {
          if (!esColumnaFaltantePg(e, COLUMNAS_ESTADO_COBRO)) throw e;
          await db
            .update(subscriptions)
            .set({ estado: "cancelada", hasta: new Date() })
            .where(eq(subscriptions.id, suscripcionId));
        }
      }
      const sub: Suscripcion = { ...actual, estado: "cancelada", estadoCobro: "cancelada" };
      crearAlmacenSuscripciones().guardar(sub.id, suscripcionAMemoria(sub));
      return sub;
    } catch (e) {
      if (esErrorPropio(e)) throw e;
      crearAlmacenSuscripciones().anteFalloPersistencia(e);
      return cancelarEnMemoria(suscripcionId);
    }
  }

  async estado(suscripcionId: string): Promise<Suscripcion> {
    const db = dbVivaTenant();
    if (!db) return estadoEnMemoria(suscripcionId);
    try {
      const sub = await seleccionarSuscripcionEnDb(db, eq(subscriptions.id, suscripcionId));
      if (!sub) throw new Error(`suscripción desconocida: ${suscripcionId}`);
      crearAlmacenSuscripciones().guardar(sub.id, suscripcionAMemoria(sub));
      return sub;
    } catch (e) {
      if (esErrorPropio(e)) throw e;
      crearAlmacenSuscripciones().anteFalloPersistencia(e);
      return estadoEnMemoria(suscripcionId);
    }
  }
}

// Puerto ARQ-S4: la elección memoria-vs-DB vive en ProveedorCobroDb; acá solo
// se entrega el puerto. ProveedorCobroFake sigue para tests unitarios sin repo.
export function crearProveedorCobro(): ProveedorCobro {
  dbVivaTenant();
  return new ProveedorCobroDb();
}

// COBRO-EJEMPLO: punto único para alta de preaprobación MP respetando ejemplo.
export async function solicitarPreaprobacionPlan(args: {
  readonly tenantId: string;
  readonly planId: PlanId;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<ResultadoPreaprobacionMp> {
  const catalogo = resolverCatalogo();
  const r = await crearPreaprobacionMercadoPago({
    tenantId: args.tenantId,
    planId: args.planId,
    catalogo,
    fetchImpl: args.fetchImpl,
  });
  if (r.ok) vincularPreaprobacionTenant(r.preapprovalId, args.tenantId, args.planId);
  return r;
}

export async function solicitarSuscripcionPlan(args: {
  readonly tenantId: string;
  readonly planId: PlanId;
  readonly payerEmail: string;
  readonly backUrl: string;
  readonly fetchImpl?: typeof fetch | undefined;
}): Promise<ResultadoSuscripcionMp> {
  const catalogo = await leerCatalogo();
  const plan = planDe(catalogo, args.planId);
  const r = await crearPreaprobacionSuscripcionMp({
    tenantId: args.tenantId,
    planId: args.planId,
    montoArs: plan.precioMensualArs,
    payerEmail: args.payerEmail,
    backUrl: args.backUrl,
    fetchImpl: args.fetchImpl,
  });
  if (r.ok) vincularPreaprobacionTenant(r.preapprovalId, args.tenantId, args.planId);
  return r;
}

export interface UsoEntrada {
  readonly tenantId: string;
  readonly mes: string;
  readonly feature: string;
  readonly cantidad: number;
  readonly costoCentavos: bigint;
}

export interface UsoContado {
  readonly usado: number;
  readonly costoCentavos: bigint;
}

function exigirUso(e: UsoEntrada): void {
  exigirTenant(e.tenantId);
  if (!RX_MES.test(e.mes)) throw new Error("mes inválido: se espera AAAA-MM");
  if (!e.feature) throw new Error("feature requerida");
  if (!Number.isInteger(e.cantidad) || e.cantidad < 0) throw new Error("cantidad inválida");
  if (typeof e.costoCentavos !== "bigint" || e.costoCentavos < 0n) throw new Error("costo inválido");
}

function claveUso(tenantId: string, mes: string, feature: string): string {
  return `${tenantId}|${mes}|${feature}`;
}

function sumarEnMemoria(e: UsoEntrada): UsoContado {
  const mapa = crearAlmacenUsoPlanes();
  const clave = claveUso(e.tenantId, e.mes, e.feature);
  const previo = mapa.obtener(clave) ?? { usado: 0, costoCentavos: 0n };
  const vista = { usado: previo.usado + e.cantidad, costoCentavos: previo.costoCentavos + e.costoCentavos };
  mapa.guardar(clave, vista);
  return vista;
}

// Upsert por (tenant, mes, feature): el choque de PK suma en vez de pisar,
// así dos procesos que miden a la vez no pierden uso.
// TARIFA-META: usage_counters guarda costo en centavos USD; bot_consulta usa 0
// hasta que exista tarifa contractual (no 0.0260 fijo en producto).
export function costoUsoFeatureCentavos(feature: string, costoPedido: bigint): bigint {
  if (feature === "bot_consulta" && !TARIFA_META_USD_FIJADA_EN_PRODUCTO) {
    return costoContabilidadBotConsultaUsdCentavos();
  }
  return costoPedido;
}

export async function registrarUso(e: UsoEntrada): Promise<UsoContado> {
  exigirUso(e);
  const costoCentavos = costoUsoFeatureCentavos(e.feature, e.costoCentavos);
  const entrada = costoCentavos === e.costoCentavos ? e : { ...e, costoCentavos };
  const db = dbVivaTenant();
  if (!db) return sumarEnMemoria(entrada);
  try {
    const filas = await db
      .insert(usageCounters)
      .values({
        tenantId: entrada.tenantId,
        mes: entrada.mes,
        feature: entrada.feature,
        usado: entrada.cantidad,
        costoCentavos: entrada.costoCentavos,
      })
      .onConflictDoUpdate({
        target: [usageCounters.tenantId, usageCounters.mes, usageCounters.feature],
        set: {
          usado: sql`${usageCounters.usado} + ${entrada.cantidad}`,
          costoCentavos: sql`${usageCounters.costoCentavos} + ${entrada.costoCentavos}`,
          updatedAt: new Date(),
        },
      })
      .returning({ usado: usageCounters.usado, costoCentavos: usageCounters.costoCentavos });
    const f = filas[0];
    const vista: UsoContado = {
      usado: f?.usado ?? entrada.cantidad,
      costoCentavos: f?.costoCentavos ?? entrada.costoCentavos,
    };
    crearAlmacenUsoPlanes().guardar(claveUso(entrada.tenantId, entrada.mes, entrada.feature), { ...vista });
    return vista;
  } catch (err) {
    crearAlmacenUsoPlanes().anteFalloPersistencia(err);
    return sumarEnMemoria(entrada);
  }
}

export async function leerUso(args: {
  readonly tenantId: string;
  readonly mes: string;
  readonly feature: string;
}): Promise<UsoContado | null> {
  exigirTenant(args.tenantId);
  const db = dbVivaTenant();
  if (!db) {
    const v = crearAlmacenUsoPlanes().obtener(claveUso(args.tenantId, args.mes, args.feature));
    return v ? { ...v } : null;
  }
  try {
    const filas = await db
      .select({ usado: usageCounters.usado, costoCentavos: usageCounters.costoCentavos })
      .from(usageCounters)
      .where(
        and(
          eq(usageCounters.tenantId, args.tenantId),
          eq(usageCounters.mes, args.mes),
          eq(usageCounters.feature, args.feature),
        ),
      )
      .limit(1);
    const f = filas[0];
    if (!f) return null;
    const vista: UsoContado = { usado: f.usado, costoCentavos: f.costoCentavos };
    crearAlmacenUsoPlanes().guardar(claveUso(args.tenantId, args.mes, args.feature), { ...vista });
    return vista;
  } catch (e) {
    crearAlmacenUsoPlanes().anteFalloPersistencia(e);
    const v = crearAlmacenUsoPlanes().obtener(claveUso(args.tenantId, args.mes, args.feature));
    return v ? { ...v } : null;
  }
}

const FEATURES_INCLUIDAS_EN_TRIAL: ReadonlySet<Feature> = new Set<Feature>([
  "nucleo",
  "alertas_email",
  "bot_consulta",
  "alertas_whatsapp",
  "bot_rubro",
  "asistente_ia",
]);

const FEATURE_OCR_TRIAL = "ocr_trial";

function sumarUsoTotalMemoria(tenantId: string, feature?: string): UsoContado {
  exigirTenant(tenantId);
  let usado = 0;
  let costoCentavos = 0n;
  for (const [clave, valor] of crearAlmacenUsoPlanes().comoMapaSoloLectura().entries()) {
    const [t, , feat] = clave.split("|");
    if (t !== tenantId) continue;
    if (feature && feat !== feature) continue;
    usado += valor.usado;
    costoCentavos += valor.costoCentavos;
  }
  return { usado, costoCentavos };
}

async function leerUsoAcumuladoTenant(tenantId: string, feature?: string): Promise<UsoContado> {
  exigirTenant(tenantId);
  const db = dbVivaTenant();
  if (!db) return sumarUsoTotalMemoria(tenantId, feature);
  try {
    const condicion = feature
      ? and(eq(usageCounters.tenantId, tenantId), eq(usageCounters.feature, feature))
      : eq(usageCounters.tenantId, tenantId);
    const filas = await db
      .select({ usado: usageCounters.usado, costoCentavos: usageCounters.costoCentavos })
      .from(usageCounters)
      .where(condicion);
    let usado = 0;
    let costoCentavos = 0n;
    for (const f of filas) {
      usado += Number(f.usado ?? 0);
      costoCentavos += BigInt(f.costoCentavos ?? 0n);
    }
    return { usado, costoCentavos };
  } catch (e) {
    crearAlmacenUsoPlanes().anteFalloPersistencia(e);
    return sumarUsoTotalMemoria(tenantId, feature);
  }
}

export async function sumarCostoTecnicoTrialCentavos(tenantId: string): Promise<bigint> {
  exigirTenant(tenantId);
  const [totalUso, consultasWa] = await Promise.all([
    leerUsoAcumuladoTenant(tenantId),
    contarConsultasBotTotales(tenantId),
  ]);
  const costoWaExtra = TARIFA_META_USD_FIJADA_EN_PRODUCTO
    ? 0n
    : BigInt(consultasWa) * COSTO_MENSAJE_WA_AR_CENTAVOS;
  const costoIaMemoria = dbVivaTenant() ? 0n : await leerCostoIaAcumuladoMemoriaCentavos(tenantId);
  return totalUso.costoCentavos + costoWaExtra + costoIaMemoria;
}

export interface ResultadoCupoOcrTrial {
  readonly permitido: boolean;
  readonly usado: number;
  readonly cupo: number | null;
  readonly mensaje?: string;
}

export async function evaluarCupoOcrTrial(tenantId: string): Promise<ResultadoCupoOcrTrial> {
  exigirTenant(tenantId);
  const activa = await leerSuscripcionActiva(tenantId);
  if (!activa || activa.estadoCobro !== "prueba") {
    return { permitido: true, usado: 0, cupo: null };
  }
  const [ocrUso, costoTrial] = await Promise.all([
    leerUsoAcumuladoTenant(tenantId, FEATURE_OCR_TRIAL),
    sumarCostoTecnicoTrialCentavos(tenantId),
  ]);
  if (costoTrial >= TECHO_COSTO_TRIAL_USD_CENTAVOS) {
    return {
      permitido: false,
      usado: ocrUso.usado,
      cupo: CUPO_TRIAL_OCR,
      mensaje: "Llegaste al límite de uso incluido en tu prueba gratis. Suscribite desde Ajustes → Plan para seguir cargando comprobantes.",
    };
  }
  if (ocrUso.usado >= CUPO_TRIAL_OCR) {
    return {
      permitido: false,
      usado: ocrUso.usado,
      cupo: CUPO_TRIAL_OCR,
      mensaje: `Llegaste al cupo de ${CUPO_TRIAL_OCR} facturas por foto de tu prueba gratis. Suscribite desde Ajustes → Plan para seguir usando OCR.`,
    };
  }
  return { permitido: true, usado: ocrUso.usado, cupo: CUPO_TRIAL_OCR };
}

export async function registrarUsoOcrTrial(tenantId: string, ahoraMs: number): Promise<void> {
  exigirTenant(tenantId);
  const activa = await leerSuscripcionActiva(tenantId);
  if (!activa || activa.estadoCobro !== "prueba") return;
  await registrarUso({
    tenantId,
    mes: mesAR(ahoraMs),
    feature: FEATURE_OCR_TRIAL,
    cantidad: 1,
    costoCentavos: COSTO_OCR_TRIAL_USD_CENTAVOS,
  });
}

export function olvidarPlanesEnMemoria(): void {
  crearAlmacenSuscripciones().mapaVivo().clear();
  crearAlmacenUsoPlanes().mapaVivo().clear();
  olvidarMoraCobroEnMemoria();
  proximoMem = 1;
}
