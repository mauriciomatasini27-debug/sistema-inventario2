import { createHmac, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, isNull, lt, lte, or, sql } from "drizzle-orm";
import {
  emailInboundJobs,
  emailInboundVerificationCodes,
  emailIngestionDrafts,
  inboundEmailRoutes,
} from "../../db/schema-google.js";
import { utilityBills } from "../../db/schema-servicios.js";
import { getControlDb, getTenantDb } from "../db.js";
import { dondeTenantExplicito } from "../tenant.js";

export const LIMITE_CORREOS_POR_HORA = 60;
const BASE32_SIN_AMBIGUOS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export interface RutaInbound {
  readonly routeId: string;
  readonly tenantId: string;
}

export interface JobInbound {
  readonly id: string;
  readonly tenantId: string;
  readonly routeId: string;
  readonly providerEmailId: string;
  readonly messageId: string;
  readonly intentos: number;
}

function pepperInbound(env: NodeJS.ProcessEnv = process.env): string {
  const valor = env["EMAIL_INBOUND_PEPPER"] ?? "";
  if (!valor) throw new Error("Falta EMAIL_INBOUND_PEPPER");
  return valor;
}

export function hmacDireccionInbound(direccion: string, env: NodeJS.ProcessEnv = process.env): string {
  const normalizada = direccion.trim().toLowerCase();
  return createHmac("sha256", pepperInbound(env)).update(normalizada).digest("hex");
}

// GGL-S13 [tenant]: token opaco de 16 bytes en base32 sin caracteres ambiguos para evitar enumeración.
export function generarTokenDireccion(bytes: Buffer = randomBytes(16)): string {
  let out = "";
  for (const byte of bytes) {
    out += BASE32_SIN_AMBIGUOS[byte % BASE32_SIN_AMBIGUOS.length];
  }
  return out.toLowerCase();
}

export function armarDireccionReenvio(token: string, dominio: string): string {
  return `servicios+${token.trim().toLowerCase()}@${dominio.trim().toLowerCase()}`;
}

export async function resolverRutaInbound(
  direccion: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<RutaInbound | null> {
  const db = getControlDb();
  const [fila] = await db
    .select({ id: inboundEmailRoutes.id, tenantId: inboundEmailRoutes.tenantId })
    .from(inboundEmailRoutes)
    .where(and(eq(inboundEmailRoutes.emailHmac, hmacDireccionInbound(direccion, env)), eq(inboundEmailRoutes.activo, true)))
    .limit(1);
  if (!fila) return null;
  return { routeId: fila.id, tenantId: fila.tenantId };
}

export async function leerEstadoRutaInbound(tenantId: string): Promise<{
  readonly activa: boolean;
  readonly alertaRateLimitAt: Date | null;
}> {
  const db = getControlDb();
  const [fila] = await db
    .select({ activo: inboundEmailRoutes.activo, alertaRateLimitAt: inboundEmailRoutes.alertaRateLimitAt })
    .from(inboundEmailRoutes)
    .where(and(eq(inboundEmailRoutes.tenantId, tenantId), eq(inboundEmailRoutes.activo, true)))
    .limit(1);
  if (!fila) return { activa: false, alertaRateLimitAt: null };
  return { activa: fila.activo, alertaRateLimitAt: fila.alertaRateLimitAt };
}

// GGL-S13 [tenant]: al rotar se revoca de inmediato la dirección anterior antes de activar la nueva.
export async function rotarDireccionReenvio(input: {
  readonly tenantId: string;
  readonly dominio: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly tokenBytes?: Buffer;
}): Promise<{ readonly direccion: string; readonly routeId: string }> {
  const token = generarTokenDireccion(input.tokenBytes);
  const direccion = armarDireccionReenvio(token, input.dominio);
  const emailHmac = hmacDireccionInbound(direccion, input.env ?? process.env);
  const db = getControlDb();
  const ahora = new Date();
  return db.transaction(async (tx) => {
    await tx
      .update(inboundEmailRoutes)
      .set({ activo: false, updatedAt: ahora })
      .where(and(eq(inboundEmailRoutes.tenantId, input.tenantId), eq(inboundEmailRoutes.activo, true)));
    const [creada] = await tx
      .insert(inboundEmailRoutes)
      .values({
        emailHmac,
        tenantId: input.tenantId,
        activo: true,
        createdAt: ahora,
        updatedAt: ahora,
      })
      .returning({ id: inboundEmailRoutes.id });
    if (!creada) throw new Error("No se pudo crear la Dirección de reenvío");
    return { direccion, routeId: creada.id };
  });
}

export async function contarJobsInboundUltimaHora(routeId: string, ahora: Date = new Date()): Promise<number> {
  const desde = new Date(ahora.getTime() - 3600_000);
  const db = getControlDb();
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(emailInboundJobs)
    .where(and(eq(emailInboundJobs.routeId, routeId), gte(emailInboundJobs.createdAt, desde)));
  return row?.total ?? 0;
}

export async function registrarAlertaRateLimitInbound(routeId: string, ahora: Date = new Date()): Promise<void> {
  await getControlDb()
    .update(inboundEmailRoutes)
    .set({ alertaRateLimitAt: ahora, updatedAt: ahora })
    .where(eq(inboundEmailRoutes.id, routeId));
}

export async function encolarJobInbound(input: {
  readonly tenantId: string;
  readonly routeId: string;
  readonly providerEmailId: string;
  readonly messageId: string;
}): Promise<{ readonly id: string; readonly nuevo: boolean }> {
  const db = getControlDb();
  const [creado] = await db
    .insert(emailInboundJobs)
    .values({
      tenantId: input.tenantId,
      routeId: input.routeId,
      providerEmailId: input.providerEmailId,
      messageId: input.messageId,
      estado: "pendiente",
    })
    .onConflictDoNothing({ target: [emailInboundJobs.tenantId, emailInboundJobs.messageId] })
    .returning({ id: emailInboundJobs.id });
  if (creado) return { id: creado.id, nuevo: true };
  const [existente] = await db
    .select({ id: emailInboundJobs.id })
    .from(emailInboundJobs)
    .where(and(eq(emailInboundJobs.tenantId, input.tenantId), eq(emailInboundJobs.messageId, input.messageId)))
    .limit(1);
  if (!existente) throw new Error("No se pudo encolar el job inbound");
  return { id: existente.id, nuevo: false };
}

export async function reclamarJobsInbound(input?: {
  readonly tenantId?: string;
  readonly limite?: number;
  readonly ahora?: Date;
}): Promise<ReadonlyArray<JobInbound>> {
  const ahora = input?.ahora ?? new Date();
  const limite = input?.limite ?? 10;
  const db = getControlDb();
  const corteClaim = new Date(ahora.getTime() - 5 * 60_000);
  const candidatos = await db
    .select()
    .from(emailInboundJobs)
    .where(
      and(
        ...(input?.tenantId ? [eq(emailInboundJobs.tenantId, input.tenantId)] : []),
        or(
          eq(emailInboundJobs.estado, "pendiente"),
          and(eq(emailInboundJobs.estado, "procesando"), lt(emailInboundJobs.claimedAt, corteClaim)),
        ),
        lte(emailInboundJobs.runAt, ahora),
      ),
    )
    .orderBy(asc(emailInboundJobs.runAt))
    .limit(limite);

  const reclamados: JobInbound[] = [];
  for (const job of candidatos) {
    const [actualizado] = await db
      .update(emailInboundJobs)
      .set({
        estado: "procesando",
        claimedAt: ahora,
        intentos: job.intentos + 1,
        updatedAt: ahora,
      })
      .where(and(eq(emailInboundJobs.id, job.id), eq(emailInboundJobs.estado, job.estado)))
      .returning();
    if (actualizado) {
      reclamados.push({
        id: actualizado.id,
        tenantId: actualizado.tenantId,
        routeId: actualizado.routeId,
        providerEmailId: actualizado.providerEmailId,
        messageId: actualizado.messageId,
        intentos: actualizado.intentos,
      });
    }
  }
  return reclamados;
}

export async function marcarJobInboundHecho(id: string): Promise<void> {
  await getControlDb()
    .update(emailInboundJobs)
    .set({ estado: "hecho", updatedAt: new Date() })
    .where(eq(emailInboundJobs.id, id));
}

export async function marcarJobInboundError(input: {
  readonly id: string;
  readonly error: string;
  readonly reintentarEnMs: number | null;
  readonly ahora?: Date;
}): Promise<void> {
  const ahora = input.ahora ?? new Date();
  await getControlDb()
    .update(emailInboundJobs)
    .set({
      estado: input.reintentarEnMs !== null ? "pendiente" : "error",
      ultimoError: input.error.slice(0, 500),
      ...(input.reintentarEnMs !== null ? { runAt: new Date(ahora.getTime() + input.reintentarEnMs) } : {}),
      updatedAt: ahora,
    })
    .where(eq(emailInboundJobs.id, input.id));
}

export async function guardarCodigoVerificacionGmail(input: {
  readonly tenantId: string;
  readonly codigo: string;
  readonly ahora?: Date;
}): Promise<void> {
  const ahora = input.ahora ?? new Date();
  const expiraAt = new Date(ahora.getTime() + 15 * 60_000);
  await getControlDb().insert(emailInboundVerificationCodes).values({
    tenantId: input.tenantId,
    codigo: input.codigo,
    expiraAt,
    createdAt: ahora,
  });
}

export async function leerCodigoVerificacionGmailVigente(
  tenantId: string,
  ahora: Date = new Date(),
): Promise<{ readonly id: string; readonly codigo: string; readonly expiraAt: Date } | null> {
  const [fila] = await getControlDb()
    .select()
    .from(emailInboundVerificationCodes)
    .where(
      and(
        eq(emailInboundVerificationCodes.tenantId, tenantId),
        isNull(emailInboundVerificationCodes.consumidoAt),
        gte(emailInboundVerificationCodes.expiraAt, ahora),
      ),
    )
    .orderBy(desc(emailInboundVerificationCodes.createdAt))
    .limit(1);
  if (!fila) return null;
  return { id: fila.id, codigo: fila.codigo, expiraAt: fila.expiraAt };
}

export async function consumirCodigoVerificacionGmail(tenantId: string, id: string): Promise<boolean> {
  const actualizados = await getControlDb()
    .update(emailInboundVerificationCodes)
    .set({ consumidoAt: new Date() })
    .where(
      and(
        eq(emailInboundVerificationCodes.id, id),
        eq(emailInboundVerificationCodes.tenantId, tenantId),
        isNull(emailInboundVerificationCodes.consumidoAt),
      ),
    )
    .returning({ id: emailInboundVerificationCodes.id });
  return actualizados.length > 0;
}

export async function existeAdjuntoSha256Reciente(input: {
  readonly tenantId: string;
  readonly sha256: string;
  readonly ahora?: Date;
}): Promise<boolean> {
  const ahora = input.ahora ?? new Date();
  const desde = new Date(ahora.getTime() - 90 * 24 * 3600_000);
  const db = getTenantDb(input.tenantId);

  const [borrador] = await db
    .select({ id: emailIngestionDrafts.id })
    .from(emailIngestionDrafts)
    .where(
      and(
        eq(emailIngestionDrafts.tenantId, input.tenantId),
        eq(emailIngestionDrafts.attachmentSha256, input.sha256),
        gte(emailIngestionDrafts.createdAt, desde),
      ),
    )
    .limit(1);
  if (borrador) return true;

  const [factura] = await db
    .select({ id: utilityBills.id })
    .from(utilityBills)
    .where(
      and(
        dondeTenantExplicito(utilityBills.tenantId, input.tenantId),
        eq(utilityBills.attachmentSha256, input.sha256),
        gte(utilityBills.createdAt, desde),
      ),
    )
    .limit(1);
  return Boolean(factura);
}
