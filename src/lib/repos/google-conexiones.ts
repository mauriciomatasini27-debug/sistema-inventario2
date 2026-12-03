import { createHash } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getControlDb, getTenantDb } from "../db.js";
import {
  gmailConnectionEvents,
  gmailIngestionJobs,
  gmailWatchRoutes,
  googleConnections,
} from "../../db/schema-google.js";
import { emailIngestionLog } from "../../db/schema-servicios.js";
import { kms_integraciones_desde_env, type Kms } from "../../modules/fiscal/kms.js";
import { hmacCasilla } from "../repos/gmail-watch.js";
import { contarCopiasPendientesPhotos } from "./media-originales.js";

// Repositorio de conexiones Google (ADR-0102). La fila vive en la base del
// tenant y el token solo se guarda cifrado. El AAD ata el ciphertext a
// (tenant, tipo, connection id); mover la fila invalida el descifrado.

const TIPO = "gmail";
const TIPO_PHOTOS = "photos";

export type TipoConexionGoogle = typeof TIPO | typeof TIPO_PHOTOS;

function kmsPara(env: NodeJS.ProcessEnv, kms?: Kms): Kms {
  if (kms) return kms;
  const desdeEnv = kms_integraciones_desde_env(env);
  if (!desdeEnv) throw new Error("Falta INTEGRATIONS_KMS_KEY_B64");
  return desdeEnv;
}

function aad(tenantId: string, tipo: string, connectionId: string): string {
  return `${tenantId}:${tipo}:${connectionId}`;
}

// Id determinístico por (tenant, tipo): dos conexiones concurrentes generan
// el mismo id, así el AAD del token siempre coincide con la fila que gana.
function idConexion(tenantId: string, tipo: string): string {
  const bytes = Buffer.from(
    createHash("sha256").update(`google:${tenantId}:${tipo}`).digest(),
  );
  const b6 = bytes[6] ?? 0;
  const b8 = bytes[8] ?? 0;
  bytes[6] = (b6 & 0x0f) | 0x50;
  bytes[8] = (b8 & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export type EstadoConexionGoogleDb = "activa" | "error" | "revocada";
export type EstadoSaludGoogle = "sin_conexion" | "activa" | "desconectada" | "revocada" | "error";
export type EstadoSaludGmail = EstadoSaludGoogle;
export type EstadoSaludPhotos = EstadoSaludGoogle;

export interface ConexionPhotos {
  readonly id: string;
  readonly cuentaEmail: string;
  readonly scopes: ReadonlyArray<string>;
  readonly estado: EstadoConexionGoogleDb;
  readonly ultimoError: string | null;
  readonly consentimientoVersion: string;
  readonly createdAt: Date;
  readonly photosAlbumes: Readonly<Record<string, string>>;
}

export interface SaludConexionPhotos {
  readonly estado: EstadoSaludPhotos;
  readonly activa: boolean;
  readonly cuentaEmail: string | null;
  readonly requiereReconexion: boolean;
  readonly avisoDueño: string | null;
  readonly copiasPendientes: number;
}

export interface GuardarConexionPhotosInput {
  readonly tenantId: string;
  readonly cuentaEmail: string;
  readonly scopes: ReadonlyArray<string>;
  readonly refreshToken: string | null;
  readonly consentimientoVersion: string;
  readonly consentidoPor: string;
  readonly kms?: Kms;
  readonly env?: NodeJS.ProcessEnv;
}

export interface ConexionGmail {
  readonly id: string;
  readonly cuentaEmail: string;
  readonly scopes: ReadonlyArray<string>;
  readonly estado: EstadoConexionGoogleDb;
  readonly ultimoError: string | null;
  readonly consentimientoVersion: string;
  readonly createdAt: Date;
  readonly gmailHistoryCursor: string | null;
  readonly watchHistoryId: string | null;
  readonly watchExpiraAt: Date | null;
  readonly labels: ReadonlyArray<string>;
}

export interface SaludConexionGmail {
  readonly estado: EstadoSaludGmail;
  readonly cuentaEmail: string | null;
  readonly requiereReconexion: boolean;
  readonly avisoDueño: string | null;
  readonly watchActivo: boolean;
  readonly watchExpiraAt: string | null;
  readonly ultimaIngestaAt: string | null;
  readonly jobsPendientes: number;
}

export interface GuardarConexionGmailInput {
  readonly tenantId: string;
  readonly cuentaEmail: string;
  readonly scopes: ReadonlyArray<string>;
  readonly labels?: ReadonlyArray<string>;
  readonly refreshToken: string | null;
  readonly consentimientoVersion: string;
  readonly consentidoPor: string;
  readonly kms?: Kms;
  readonly env?: NodeJS.ProcessEnv;
}

export async function guardarConexionGmail(
  input: GuardarConexionGmailInput,
): Promise<ConexionGmail> {
  const db = getTenantDb(input.tenantId);
  const [existente] = await db
    .select()
    .from(googleConnections)
    .where(
      and(
        eq(googleConnections.tenantId, input.tenantId),
        eq(googleConnections.tipo, TIPO),
      ),
    )
    .limit(1);

  const id = existente?.id ?? idConexion(input.tenantId, TIPO);
  const emailCambio = Boolean(existente && existente.cuentaEmail !== input.cuentaEmail);
  if (emailCambio && input.refreshToken === null) {
    throw new Error("Cambió la casilla y Google no devolvió refresh token");
  }
  // GGL-P0-HUECOS: Validar anticipadamente si la casilla ya está activa en otro comercio
  const emailHmac = hmacCasilla(input.cuentaEmail);
  const dbControl = getControlDb();
  const [rutaExistente] = await dbControl
    .select()
    .from(gmailWatchRoutes)
    .where(
      and(
        eq(gmailWatchRoutes.emailHmac, emailHmac),
        eq(gmailWatchRoutes.activo, true),
      ),
    )
    .limit(1);
  if (rutaExistente) {
    if (
      rutaExistente.tenantId !== input.tenantId ||
      rutaExistente.connectionId !== existente?.id
    ) {
      throw new Error("La casilla ya está conectada a otro comercio (error 409 anticipado)");
    }
  }
  const kms = kmsPara(input.env ?? process.env, input.kms);
  const token =
    input.refreshToken !== null
      ? await kms.encrypt(input.refreshToken, aad(input.tenantId, TIPO, id))
      : null;

  const tokenSet =
    token !== null
      ? {
          refreshTokenCifrado: token.ciphertextB64,
          refreshTokenIv: token.ivB64,
          refreshTokenTag: token.tagB64,
          cifradoVersion: token.version,
          kmsKeyId: token.keyId,
        }
      : {};

  if (!existente && token === null) {
    throw new Error("Google no devolvió refresh token");
  }

  const labels =
    input.labels && input.labels.length > 0
      ? [...input.labels]
      : (existente?.labels ?? ["INBOX"]);

  await db
    .insert(googleConnections)
    .values({
      id,
      tenantId: input.tenantId,
      tipo: TIPO,
      cuentaEmail: input.cuentaEmail,
      scopes: [...input.scopes],
      labels,
      estado: "activa",
      consentimientoVersion: input.consentimientoVersion,
      consentimientoAt: new Date(),
      consentidoPor: input.consentidoPor,
      cifradoVersion: token?.version ?? existente?.cifradoVersion ?? 1,
      ...(token !== null
        ? {
            refreshTokenCifrado: token.ciphertextB64,
            refreshTokenIv: token.ivB64,
            refreshTokenTag: token.tagB64,
            kmsKeyId: token.keyId,
          }
        : {}),
      ...(existente && !emailCambio
        ? {
            gmailHistoryCursor: existente.gmailHistoryCursor,
            watchHistoryId: existente.watchHistoryId,
            watchExpiraAt: existente.watchExpiraAt,
            photosAlbumes: existente.photosAlbumes,
          }
        : {}),
    })
    .onConflictDoUpdate({
      target: [googleConnections.tenantId, googleConnections.tipo],
      set: {
        cuentaEmail: input.cuentaEmail,
        scopes: [...input.scopes],
        ...(input.labels && input.labels.length > 0 ? { labels: [...input.labels] } : {}),
        estado: "activa",
        ultimoError: null,
        consentimientoVersion: input.consentimientoVersion,
        consentimientoAt: new Date(),
        consentidoPor: input.consentidoPor,
        updatedAt: new Date(),
        ...tokenSet,
        ...(emailCambio
          ? {
              gmailHistoryCursor: null,
              watchHistoryId: null,
              watchExpiraAt: null,
            }
          : {}),
      },
    });

  await db.insert(gmailConnectionEvents).values({
    tenantId: input.tenantId,
    connectionId: id,
    evento: "conectada",
    actor: input.consentidoPor,
  });

  return {
    id,
    cuentaEmail: input.cuentaEmail,
    scopes: [...input.scopes],
    estado: "activa",
    ultimoError: null,
    consentimientoVersion: input.consentimientoVersion,
    createdAt: existente?.createdAt ?? new Date(),
    gmailHistoryCursor: existente?.gmailHistoryCursor ?? null,
    watchHistoryId: existente?.watchHistoryId ?? null,
    watchExpiraAt: existente?.watchExpiraAt ?? null,
    labels,
  };
}

export async function leerConexionGmail(
  tenantId: string,
): Promise<ConexionGmail | null> {
  const db = getTenantDb(tenantId);
  const [fila] = await db
    .select()
    .from(googleConnections)
    .where(
      and(eq(googleConnections.tenantId, tenantId), eq(googleConnections.tipo, TIPO)),
    )
    .limit(1);
  if (!fila) return null;
  return aConexion(fila);
}

function aEstadoConexionDb(valor: string): EstadoConexionGoogleDb {
  if (valor === "activa" || valor === "error") return valor;
  return "revocada";
}

function aConexion(fila: typeof googleConnections.$inferSelect): ConexionGmail {
  return {
    id: fila.id,
    cuentaEmail: fila.cuentaEmail,
    scopes: fila.scopes,
    estado: aEstadoConexionDb(fila.estado),
    ultimoError: fila.ultimoError,
    consentimientoVersion: fila.consentimientoVersion,
    createdAt: fila.createdAt,
    gmailHistoryCursor: fila.gmailHistoryCursor,
    watchHistoryId: fila.watchHistoryId,
    watchExpiraAt: fila.watchExpiraAt,
    labels: fila.labels?.length ? fila.labels : ["INBOX"],
  };
}

// ADR-0104 [plataforma]: en DB persiste estado='revocada' por el CHECK de 0030; motivo='usuario' se expone como 'desconectada' en salud/UI.
export function clasificarSaludConexionGmail(
  estadoDb: EstadoConexionGoogleDb,
  ultimoError: string | null,
): {
  readonly estado: Exclude<EstadoSaludGmail, "sin_conexion">;
  readonly requiereReconexion: boolean;
  readonly avisoDueño: string | null;
} {
  const motivo = ultimoError ?? "";
  if (estadoDb === "activa") {
    return { estado: "activa", requiereReconexion: false, avisoDueño: null };
  }
  if (estadoDb === "error") {
    const invalido = motivo.includes("invalid_grant");
    return {
      estado: "error",
      requiereReconexion: invalido,
      avisoDueño: invalido
        ? "Google revocó el acceso (invalid_grant). Volvé a conectar Gmail para seguir leyendo facturas."
        : "Hay un error transitorio con Gmail. Reintentamos solos; si persiste, desconectá y volvé a conectar.",
    };
  }
  if (motivo.includes("invalid_grant")) {
    return {
      estado: "revocada",
      requiereReconexion: true,
      avisoDueño: "Google revocó el acceso (invalid_grant). Volvé a conectar Gmail para seguir leyendo facturas.",
    };
  }
  if (motivo === "usuario") {
    return {
      estado: "desconectada",
      requiereReconexion: true,
      avisoDueño: "Desconectaste Gmail. Podés volver a conectar cuando quieras.",
    };
  }
  return {
    estado: "revocada",
    requiereReconexion: true,
    avisoDueño: "La conexión de Gmail ya no está activa. Volvé a conectar para retomar la ingesta.",
  };
}

// GGL-PANEL: descarta la cola durable al desconectar (GGL-S4), sin tocar jobs ya cerrados.
export async function descartarJobsIngestaGmail(input: {
  readonly tenantId: string;
  readonly connectionId: string;
}): Promise<number> {
  const descartados = await getControlDb()
    .update(gmailIngestionJobs)
    .set({
      estado: "error",
      ultimoError: "descartado_desconexion",
      claimedAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gmailIngestionJobs.tenantId, input.tenantId),
        eq(gmailIngestionJobs.connectionId, input.connectionId),
        inArray(gmailIngestionJobs.estado, ["pendiente", "procesando"]),
      ),
    )
    .returning({ id: gmailIngestionJobs.id });
  return descartados.length;
}

export async function leerSaludConexionGmail(tenantId: string): Promise<SaludConexionGmail> {
  const conexion = await leerConexionGmail(tenantId);
  if (!conexion) {
    return {
      estado: "sin_conexion",
      cuentaEmail: null,
      requiereReconexion: false,
      avisoDueño: null,
      watchActivo: false,
      watchExpiraAt: null,
      ultimaIngestaAt: null,
      jobsPendientes: 0,
    };
  }
  const dbTenant = getTenantDb(tenantId);
  const [ultimaLog] = await dbTenant
    .select({ createdAt: emailIngestionLog.createdAt })
    .from(emailIngestionLog)
    .orderBy(desc(emailIngestionLog.createdAt))
    .limit(1);
  const [pendientes] = await getControlDb()
    .select({ total: sql<number>`count(*)::int` })
    .from(gmailIngestionJobs)
    .where(
      and(
        eq(gmailIngestionJobs.tenantId, tenantId),
        eq(gmailIngestionJobs.connectionId, conexion.id),
        inArray(gmailIngestionJobs.estado, ["pendiente", "procesando"]),
      ),
    );
  const ahora = Date.now();
  const watchActivo =
    conexion.estado === "activa" &&
    conexion.watchHistoryId !== null &&
    (conexion.watchExpiraAt === null || conexion.watchExpiraAt.getTime() > ahora);
  const clasificacion = clasificarSaludConexionGmail(conexion.estado, conexion.ultimoError);
  return {
    estado: clasificacion.estado,
    cuentaEmail: conexion.cuentaEmail,
    requiereReconexion: clasificacion.requiereReconexion,
    avisoDueño: clasificacion.avisoDueño,
    watchActivo,
    watchExpiraAt: conexion.watchExpiraAt?.toISOString() ?? null,
    ultimaIngestaAt: ultimaLog?.createdAt.toISOString() ?? null,
    jobsPendientes: pendientes?.total ?? 0,
  };
}

export async function leerConexionGmailPorId(
  tenantId: string,
  connectionId: string,
): Promise<ConexionGmail | null> {
  const db = getTenantDb(tenantId);
  const [fila] = await db
    .select()
    .from(googleConnections)
    .where(
      and(
        eq(googleConnections.tenantId, tenantId),
        eq(googleConnections.id, connectionId),
        eq(googleConnections.tipo, TIPO),
      ),
    )
    .limit(1);
  return fila ? aConexion(fila) : null;
}

export async function listarConexionesGmail(tenantId: string): Promise<ReadonlyArray<ConexionGmail>> {
  const db = getTenantDb(tenantId);
  const filas = await db
    .select()
    .from(googleConnections)
    .where(and(eq(googleConnections.tenantId, tenantId), eq(googleConnections.tipo, TIPO)));
  return filas.map(aConexion);
}

export async function actualizarWatchGmail(
  tenantId: string,
  input: { readonly watchHistoryId: string; readonly watchExpiraAt: Date },
): Promise<void> {
  await getTenantDb(tenantId)
    .update(googleConnections)
    .set({
      watchHistoryId: input.watchHistoryId,
      watchExpiraAt: input.watchExpiraAt,
      updatedAt: new Date(),
    })
    .where(and(eq(googleConnections.tenantId, tenantId), eq(googleConnections.tipo, TIPO)));
}

export async function actualizarCursorGmail(tenantId: string, cursor: string): Promise<void> {
  await getTenantDb(tenantId)
    .update(googleConnections)
    .set({ gmailHistoryCursor: cursor, updatedAt: new Date() })
    .where(and(eq(googleConnections.tenantId, tenantId), eq(googleConnections.tipo, TIPO)));
}

async function descifrarRefreshTokenPorTipo(
  tipo: TipoConexionGoogle,
  tenantId: string,
  kms?: Kms,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const db = getTenantDb(tenantId);
  const [fila] = await db
    .select()
    .from(googleConnections)
    .where(
      and(eq(googleConnections.tenantId, tenantId), eq(googleConnections.tipo, tipo)),
    )
    .limit(1);
  if (
    !fila ||
    !fila.refreshTokenCifrado ||
    !fila.refreshTokenIv ||
    !fila.refreshTokenTag ||
    !fila.kmsKeyId
  ) {
    return null;
  }
  const kmsReal = kmsPara(env, kms);
  if (fila.kmsKeyId !== kmsReal.keyId) {
    throw new Error("La conexión se cifró con otra clave KMS");
  }
  return kmsReal.decrypt(
    {
      ciphertextB64: fila.refreshTokenCifrado,
      keyId: fila.kmsKeyId,
      ivB64: fila.refreshTokenIv,
      tagB64: fila.refreshTokenTag,
      version: fila.cifradoVersion,
    },
    aad(tenantId, tipo, fila.id),
  );
}

export async function descifrarRefreshTokenGmail(
  tenantId: string,
  kms?: Kms,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  return descifrarRefreshTokenPorTipo(TIPO, tenantId, kms, env);
}

interface MarcarConexionInput {
  readonly tenantId: string;
  readonly estado: "error" | "revocada";
  readonly evento: "error" | "desconectada";
  readonly motivo: string;
  readonly actor?: string | undefined;
}

async function marcarConexionPorTipo(
  tipo: TipoConexionGoogle,
  input: MarcarConexionInput,
): Promise<void> {
  const db = getTenantDb(input.tenantId);
  const [fila] = await db
    .select({ id: googleConnections.id })
    .from(googleConnections)
    .where(
      and(
        eq(googleConnections.tenantId, input.tenantId),
        eq(googleConnections.tipo, tipo),
      ),
    )
    .limit(1);
  if (!fila) return;
  await db
    .update(googleConnections)
    .set({
      estado: input.estado,
      ultimoError: input.motivo,
      updatedAt: new Date(),
      ...(input.estado === "revocada"
        ? {
            refreshTokenCifrado: null,
            refreshTokenIv: null,
            refreshTokenTag: null,
            kmsKeyId: null,
            ...(tipo === TIPO ? { watchHistoryId: null, watchExpiraAt: null } : {}),
          }
        : {}),
    })
    .where(eq(googleConnections.id, fila.id));
  await db.insert(gmailConnectionEvents).values({
    tenantId: input.tenantId,
    connectionId: fila.id,
    evento: input.evento,
    ...(input.actor !== undefined ? { actor: input.actor } : {}),
    motivo: input.motivo,
  });
}

export async function marcarConexionGmail(input: MarcarConexionInput): Promise<void> {
  return marcarConexionPorTipo(TIPO, input);
}

function aMapaAlbumes(valor: unknown): Record<string, string> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function aConexionPhotos(fila: typeof googleConnections.$inferSelect): ConexionPhotos {
  return {
    id: fila.id,
    cuentaEmail: fila.cuentaEmail,
    scopes: fila.scopes,
    estado: aEstadoConexionDb(fila.estado),
    ultimoError: fila.ultimoError,
    consentimientoVersion: fila.consentimientoVersion,
    createdAt: fila.createdAt,
    photosAlbumes: aMapaAlbumes(fila.photosAlbumes),
  };
}

// ADR-0104 [plataforma]: en DB persiste estado='revocada' por el CHECK de 0030; motivo='usuario' se expone como 'desconectada' en salud/UI.
export function clasificarSaludConexionPhotos(
  estadoDb: EstadoConexionGoogleDb,
  ultimoError: string | null,
): {
  readonly estado: Exclude<EstadoSaludPhotos, "sin_conexion">;
  readonly requiereReconexion: boolean;
  readonly avisoDueño: string | null;
} {
  const motivo = ultimoError ?? "";
  if (estadoDb === "activa") {
    return { estado: "activa", requiereReconexion: false, avisoDueño: null };
  }
  if (estadoDb === "error") {
    const invalido = motivo.includes("invalid_grant");
    return {
      estado: "error",
      requiereReconexion: invalido,
      avisoDueño: invalido
        ? "Google revocó el acceso de Photos (invalid_grant). Volvé a activar la copia para reconectar."
        : "Hay un error transitorio con Google Photos. Reintentamos solos; si persiste, desactivá y volvé a activar.",
    };
  }
  if (motivo.includes("invalid_grant")) {
    return {
      estado: "revocada",
      requiereReconexion: true,
      avisoDueño: "Google revocó el acceso de Photos (invalid_grant). Volvé a activar la copia para reconectar.",
    };
  }
  if (motivo === "usuario") {
    return {
      estado: "desconectada",
      requiereReconexion: true,
      avisoDueño: "Desconectaste Google Photos. Podés volver a activar la copia cuando quieras.",
    };
  }
  return {
    estado: "revocada",
    requiereReconexion: true,
    avisoDueño: "La conexión de Google Photos ya no está activa. Volvé a activar para retomar las copias.",
  };
}

export async function guardarConexionPhotos(
  input: GuardarConexionPhotosInput,
): Promise<ConexionPhotos> {
  const db = getTenantDb(input.tenantId);
  const [existente] = await db
    .select()
    .from(googleConnections)
    .where(
      and(
        eq(googleConnections.tenantId, input.tenantId),
        eq(googleConnections.tipo, TIPO_PHOTOS),
      ),
    )
    .limit(1);

  const id = existente?.id ?? idConexion(input.tenantId, TIPO_PHOTOS);
  const emailCambio = Boolean(existente && existente.cuentaEmail !== input.cuentaEmail);
  if (emailCambio && input.refreshToken === null) {
    throw new Error("Cambió la cuenta de Google y no devolvió refresh token");
  }

  const kms = kmsPara(input.env ?? process.env, input.kms);
  const token =
    input.refreshToken !== null
      ? await kms.encrypt(input.refreshToken, aad(input.tenantId, TIPO_PHOTOS, id))
      : null;

  if (!existente && token === null) {
    throw new Error("Google no devolvió refresh token");
  }

  const tokenSet =
    token !== null
      ? {
          refreshTokenCifrado: token.ciphertextB64,
          refreshTokenIv: token.ivB64,
          refreshTokenTag: token.tagB64,
          cifradoVersion: token.version,
          kmsKeyId: token.keyId,
        }
      : {};

  const photosAlbumes = existente && !emailCambio ? aMapaAlbumes(existente.photosAlbumes) : {};

  await db
    .insert(googleConnections)
    .values({
      id,
      tenantId: input.tenantId,
      tipo: TIPO_PHOTOS,
      cuentaEmail: input.cuentaEmail,
      scopes: [...input.scopes],
      estado: "activa",
      consentimientoVersion: input.consentimientoVersion,
      consentimientoAt: new Date(),
      consentidoPor: input.consentidoPor,
      cifradoVersion: token?.version ?? existente?.cifradoVersion ?? 1,
      photosAlbumes,
      ...(token !== null
        ? {
            refreshTokenCifrado: token.ciphertextB64,
            refreshTokenIv: token.ivB64,
            refreshTokenTag: token.tagB64,
            kmsKeyId: token.keyId,
          }
        : {}),
    })
    .onConflictDoUpdate({
      target: [googleConnections.tenantId, googleConnections.tipo],
      set: {
        cuentaEmail: input.cuentaEmail,
        scopes: [...input.scopes],
        estado: "activa",
        ultimoError: null,
        consentimientoVersion: input.consentimientoVersion,
        consentimientoAt: new Date(),
        consentidoPor: input.consentidoPor,
        updatedAt: new Date(),
        ...tokenSet,
        ...(emailCambio ? { photosAlbumes: {} } : {}),
      },
    });

  await db.insert(gmailConnectionEvents).values({
    tenantId: input.tenantId,
    connectionId: id,
    evento: "conectada",
    actor: input.consentidoPor,
  });

  return {
    id,
    cuentaEmail: input.cuentaEmail,
    scopes: [...input.scopes],
    estado: "activa",
    ultimoError: null,
    consentimientoVersion: input.consentimientoVersion,
    createdAt: existente?.createdAt ?? new Date(),
    photosAlbumes,
  };
}

export async function leerConexionPhotos(tenantId: string): Promise<ConexionPhotos | null> {
  const db = getTenantDb(tenantId);
  const [fila] = await db
    .select()
    .from(googleConnections)
    .where(
      and(eq(googleConnections.tenantId, tenantId), eq(googleConnections.tipo, TIPO_PHOTOS)),
    )
    .limit(1);
  if (!fila) return null;
  return aConexionPhotos(fila);
}

export async function leerSaludConexionPhotos(tenantId: string): Promise<SaludConexionPhotos> {
  const [conexion, copiasPendientes] = await Promise.all([
    leerConexionPhotos(tenantId),
    contarCopiasPendientesPhotos(tenantId),
  ]);
  if (!conexion) {
    return {
      estado: "sin_conexion",
      activa: false,
      cuentaEmail: null,
      requiereReconexion: false,
      avisoDueño: null,
      copiasPendientes,
    };
  }
  const clasificacion = clasificarSaludConexionPhotos(conexion.estado, conexion.ultimoError);
  return {
    estado: clasificacion.estado,
    activa: clasificacion.estado === "activa",
    cuentaEmail: conexion.cuentaEmail,
    requiereReconexion: clasificacion.requiereReconexion,
    avisoDueño: clasificacion.avisoDueño,
    copiasPendientes,
  };
}

export async function descifrarRefreshTokenPhotos(
  tenantId: string,
  kms?: Kms,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  return descifrarRefreshTokenPorTipo(TIPO_PHOTOS, tenantId, kms, env);
}

export async function marcarConexionPhotos(input: MarcarConexionInput): Promise<void> {
  return marcarConexionPorTipo(TIPO_PHOTOS, input);
}

export async function guardarAlbumPhotos(
  tenantId: string,
  servicio: string,
  albumId: string,
): Promise<Record<string, string>> {
  const db = getTenantDb(tenantId);
  const [fila] = await db
    .select({ id: googleConnections.id, photosAlbumes: googleConnections.photosAlbumes })
    .from(googleConnections)
    .where(
      and(eq(googleConnections.tenantId, tenantId), eq(googleConnections.tipo, TIPO_PHOTOS)),
    )
    .limit(1);
  if (!fila) {
    throw new Error("No existe conexión de Photos para guardar el álbum");
  }
  const actual = aMapaAlbumes(fila.photosAlbumes);
  const siguiente: Record<string, string> = { ...actual, [servicio]: albumId };
  await db
    .update(googleConnections)
    .set({
      photosAlbumes: siguiente,
      updatedAt: new Date(),
    })
    .where(eq(googleConnections.id, fila.id));
  return siguiente;
}
