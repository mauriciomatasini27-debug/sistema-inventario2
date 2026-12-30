import { randomUUID } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { mpWebhookEvents } from "../../db/schema.js";
import { redactarDetalleError, type ErrorWebhookMp } from "../../modules/admin/salud-tecnica.js";
import { crearAlmacenMpWebhookErrores } from "./_almacen.js";
import { getSharedDbPlataforma, getTenantDb } from "../db.js";
import { leerVarEntorno } from "../env.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import { conTenant, esModoShared } from "../tenant-mode.js";
import { filaConTenant, TENANT_PLATAFORMA_SHARED } from "../tenant-scope.js";
import { tenantIdDePreapproval } from "./planes.js";

// P0-5: reclamo durable del webhook de Mercado Pago. DB primero vía
// dbVivaTenant(); solo en single sin base usa el Set en memoria. En multi sin
// base dbVivaTenant lanza BaseNoDisponible y se propaga (la ruta responde 503).
// P1-73 shared: resuelve tenant desde preapproval antes de abrir DB; sin mapa
// usa getSharedDbPlataforma (tenant_id null), no exige conTenant en la ruta.
const vistos = new Set<string>();

function aBaseNoDisponible(e: unknown): BaseNoDisponible {
  return e instanceof BaseNoDisponible ? e : new BaseNoDisponible();
}

function propagarSiMulti(e: unknown): void {
  if (leerVarEntorno("TENANT_MODE") === "multi") throw aBaseNoDisponible(e);
}

function esChoqueDeClave(e: unknown): boolean {
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur; i++) {
    if (typeof (cur as { code?: unknown }).code === "string" && (cur as { code: string }).code === "23505") return true;
    const msg = cur instanceof Error ? cur.message : String(cur);
    if (msg.includes("mp_webhook_events_pkey")) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

export function olvidarEventosMpEnMemoria(): void {
  vistos.clear();
  crearAlmacenMpWebhookErrores().mapaVivo().clear();
}

export async function liberarReclamoEventoMp(clave: string): Promise<void> {
  vistos.delete(clave);
  try {
    if (esModoShared() && leerVarEntorno("TENANT_DATABASE_URL")) {
      await getSharedDbPlataforma().delete(mpWebhookEvents).where(eq(mpWebhookEvents.clave, clave));
      return;
    }
    const db = dbVivaTenant();
    if (db) {
      await db.delete(mpWebhookEvents).where(eq(mpWebhookEvents.clave, clave));
    }
  } catch (e) {
    console.warn("[mp-webhooks] no se pudo liberar reclamo en DB tras 503", e);
  }
}

const ESTADOS_ERROR_MP_DB = [
  "error",
  "rechazado",
  "fallido",
  "mp_no_disponible",
  "base_no_disponible",
  "firma_invalida",
] as const;

async function persistirErrorWebhookMpBestEffort(registro: ErrorWebhookMp): Promise<void> {
  try {
    const valores = filaConTenant({
      clave: registro.clave,
      preapprovalId: registro.preapprovalId ?? "sin_preapproval",
      estado: registro.estado,
      detalle: registro.detalle,
      tenantId: registro.tenantId ?? TENANT_PLATAFORMA_SHARED,
    });
    if (esModoShared()) {
      await getSharedDbPlataforma().insert(mpWebhookEvents).values(valores).onConflictDoNothing();
      return;
    }
    const db = dbVivaTenant();
    if (db) {
      await db.insert(mpWebhookEvents).values(valores).onConflictDoNothing();
    }
  } catch {
    return;
  }
}

export function registrarErrorWebhookMp(input: {
  readonly clave: string;
  readonly preapprovalId?: string | null;
  readonly tenantId?: string | null;
  readonly estado: string;
  readonly detalle: string;
  readonly ocurridoEn?: string;
}): ErrorWebhookMp {
  const id = randomUUID();
  const registro: ErrorWebhookMp = {
    id,
    clave: input.clave,
    preapprovalId: input.preapprovalId ?? null,
    tenantId: input.tenantId ?? null,
    estado: input.estado,
    detalle: redactarDetalleError(input.detalle),
    ocurridoEn: input.ocurridoEn ?? new Date().toISOString(),
  };
  crearAlmacenMpWebhookErrores().guardar(id, registro);
  void persistirErrorWebhookMpBestEffort(registro);
  return registro;
}

export async function listarErroresWebhookMp(limite = 50): Promise<readonly ErrorWebhookMp[]> {
  const salida: ErrorWebhookMp[] = [...crearAlmacenMpWebhookErrores().comoMapaSoloLectura().values()];
  const vistosClave = new Set(salida.map((e) => e.clave));

  const leerDb = async (db: TenantDb): Promise<void> => {
    const filas = await db
      .select()
      .from(mpWebhookEvents)
      .where(inArray(mpWebhookEvents.estado, [...ESTADOS_ERROR_MP_DB]))
      .orderBy(desc(mpWebhookEvents.creadoEn))
      .limit(limite);
    for (const f of filas) {
      if (vistosClave.has(f.clave)) continue;
      vistosClave.add(f.clave);
      salida.push({
        id: f.clave,
        clave: f.clave,
        preapprovalId: f.preapprovalId,
        tenantId: f.tenantId,
        estado: f.estado,
        detalle: f.detalle ? redactarDetalleError(f.detalle) : `Webhook MP ${f.estado}`,
        ocurridoEn: f.creadoEn.toISOString(),
      });
    }
  };

  try {
    if (esModoShared()) {
      await leerDb(getSharedDbPlataforma());
    } else {
      const db = dbVivaTenant();
      if (db) await leerDb(db);
    }
  } catch {
    return salida.slice(0, Math.max(0, limite));
  }

  salida.sort((a, b) => b.ocurridoEn.localeCompare(a.ocurridoEn));
  return salida.slice(0, Math.max(0, limite));
}

async function reclamarEventoMpEnDb(
  db: TenantDb,
  clave: string,
  preapprovalId: string,
  estado: string,
  tenantId?: string,
): Promise<boolean> {
  try {
    await db
      .insert(mpWebhookEvents)
      .values(
        filaConTenant({
          clave,
          preapprovalId,
          estado,
          ...(tenantId ? { tenantId } : {}),
        }),
      );
    vistos.add(clave);
    return true;
  } catch (e) {
    if (esChoqueDeClave(e)) {
      vistos.add(clave);
      return false;
    }
    propagarSiMulti(e);
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  }
}

export async function reclamarEventoMp(
  clave: string,
  preapprovalId: string,
  estado: string,
  tenantIdResuelto?: string,
): Promise<boolean> {
  // P1-91: los eventos reales traen el comercio en el GET a MP; si viene
  // resuelto se usa tal cual y no se busca por preapproval_id (payment id).
  const tenantId = tenantIdResuelto ?? (await tenantIdDePreapproval(preapprovalId));

  if (esModoShared() && leerVarEntorno("TENANT_DATABASE_URL")) {
    if (tenantId) {
      return conTenant(tenantId, () =>
        reclamarEventoMpEnDb(getTenantDb(tenantId), clave, preapprovalId, estado, tenantId),
      );
    }
    return reclamarEventoMpEnDb(getSharedDbPlataforma(), clave, preapprovalId, estado, TENANT_PLATAFORMA_SHARED);
  }

  const db = dbVivaTenant();
  if (!db) {
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  }
  return reclamarEventoMpEnDb(db, clave, preapprovalId, estado, tenantId);
}