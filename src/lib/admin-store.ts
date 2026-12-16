//
// Fuente de verdad en monoproceso; admin-db agrega copia durable best-effort
// cuando hay CONTROL_DATABASE_URL viva. Solo gestión, nunca negocio.

import type { ActoAdmin } from "../modules/admin/actos.js";
import type { UsoDiarioContadores } from "../modules/admin/uso-margen.js";

export interface AdminActoMem {
  id: string;
  actorGoogleSub: string;
  actoKind: string;
  tenantId: string | null;
  detalle: ActoAdmin;
  prevHash: string | null;
  hash: string;
  origen: string;
  creadoEn: string;
}

export interface AdminHealthMem {
  tenantId: string;
  plan: string;
  estadoVisto: string;
  ticketsHoy: number;
  demosPurgadas: number;
  cobrosCentavos: bigint;
  ultimaSenalEn: string | null;
  actualizadoEn: string;
}

export interface AdminAsientoMem {
  id: string;
  tenantId: string;
  montoCentavos: bigint;
  medio: string;
  referenciaExterna: string;
  idempotencyKey: string;
  asientoCompensatorioDe?: string | undefined;
  creadoPor: string;
  creadoEn: string;
}

export interface AdminEventoVidaMem {
  id: string;
  tenantId: string;
  deEstado: string;
  aEstado: string;
  motivo: string;
  actor: string;
  idempotencyKey: string;
  creadoEn: string;
}

export interface AdminOverrideMem {
  tenantId: string;
  flag: string;
  valor: boolean;
  motivo: string;
  expiraEn: string | null;
  creadoPor?: string | undefined;
  creadoEn: string;
}

export interface AlertaCertificadoAdminMem {
  fiscalComputerId: string;
  ambiente: string;
  alias: string;
  diasRestantes: number;
  severidad: string;
  umbralActivo: number | null;
  actualizadoEn: string;
}

export interface AdminTelemetriaRetencionMem {
  tenantId: string;
  ultimaActividadAt: string | null;
  cantidadProductos: number;
  botsActivos?: number | undefined;
}

export const adminStore = {
  actos: [] as AdminActoMem[],
  health: new Map<string, AdminHealthMem>(),
  asientos: new Map<string, AdminAsientoMem>(),
  eventosVida: [] as AdminEventoVidaMem[],
  overrides: new Map<string, AdminOverrideMem>(),
  // Políticas de mora en memoria (seed PA7; la verdad vive en dunning_policies).
  policies: new Map<string, { plan: string; diasGracia: number; diasASuspension: number; diasABaja: number; activa: boolean }>([
    ["demo", { plan: "demo", diasGracia: 14, diasASuspension: 15, diasABaja: 45, activa: true }],
    ["base", { plan: "base", diasGracia: 14, diasASuspension: 15, diasABaja: 45, activa: true }],
    ["plus", { plan: "plus", diasGracia: 14, diasASuspension: 15, diasABaja: 45, activa: true }],
  ]),
  auditoriaSana: true,
  moraRuns: new Map<string, { fecha: string; aplicados: string[]; corridoEn: string }>(),
  // ADMIN-USO-DIARIO: espejo en memoria de contadores técnicos por día.
  // No guarda montos de venta ni abre la base del comercio.
  usoDiario: new Map<string, UsoDiarioContadores>(),
  telemetriaRetencion: new Map<string, AdminTelemetriaRetencionMem>(),
  alertasCertificadoFiscal: [] as AlertaCertificadoAdminMem[],
};

export function ultimoHashAdmin(): string | null {
  const n = adminStore.actos.length;
  return n === 0 ? null : (adminStore.actos[n - 1]?.hash ?? null);
}

export function resetAdmin(): void {
  adminStore.actos = [];
  adminStore.health.clear();
  adminStore.asientos.clear();
  adminStore.eventosVida = [];
  adminStore.overrides.clear();
  adminStore.moraRuns.clear();
  adminStore.usoDiario = new Map<string, UsoDiarioContadores>();
  adminStore.telemetriaRetencion = new Map<string, AdminTelemetriaRetencionMem>();
  adminStore.alertasCertificadoFiscal = [];
  adminStore.auditoriaSana = true;
}
