import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, lt } from "drizzle-orm";
import { aiConversations, aiMessages, type RolMensajeIA } from "../../db/schema-ia.js";
import { MAX_TURNOS_HISTORIAL, ventanaUltimosTurnos } from "../../modules/ia/asistente.js";
import { dbVivaTenant, type TenantDb } from "../server-db.js";
import { crearAlmacenUsoPlanes } from "./_almacen.js";

export const RETENCION_CONVERSACIONES_DIAS = 30;
export const VENTANA_TURNOS_LLM = MAX_TURNOS_HISTORIAL;
export { ventanaUltimosTurnos };
const MS_POR_DIA = 86_400_000;
const LIMITE_TITULO = 80;

export interface MensajeConversacionIA {
  readonly id: string;
  readonly rol: RolMensajeIA;
  readonly contenido: string;
  readonly herramienta: string | null;
  readonly cifras: unknown;
  readonly reporte: unknown;
  readonly createdAt: Date;
}

export interface ConversacionIA {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly titulo: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ConversacionConMensajes extends ConversacionIA {
  readonly mensajes: readonly MensajeConversacionIA[];
}

export interface MensajeVentanaIA {
  readonly rol: RolMensajeIA;
  readonly contenido: string;
}

export interface RepoConversacionesIA {
  crearConversacion(params: {
    tenantId: string;
    userId: string;
    titulo: string;
    ahora?: Date;
  }): Promise<ConversacionIA>;
  listarConversaciones(params: {
    tenantId: string;
    userId: string;
    limite?: number;
    ahora?: Date;
  }): Promise<ConversacionIA[]>;
  obtenerConversacion(params: {
    tenantId: string;
    userId: string;
    conversacionId: string;
    ahora?: Date;
  }): Promise<ConversacionConMensajes | null>;
  agregarTurno(params: {
    tenantId: string;
    userId: string;
    conversacionId: string;
    pregunta: string;
    respuesta: string;
    herramienta?: string | undefined;
    cifras?: unknown;
    reporte?: unknown;
    ahora?: Date;
  }): Promise<boolean>;
  purgarExpiradas(ahora?: Date): Promise<number>;
}

export function tituloDesdePregunta(pregunta: string): string {
  const limpio = pregunta.trim().replace(/\s+/g, " ");
  if (limpio.length <= LIMITE_TITULO) return limpio || "Nueva consulta";
  return `${limpio.slice(0, LIMITE_TITULO - 1).trimEnd()}…`;
}

function corteRetencion(ahora: Date): Date {
  return new Date(ahora.getTime() - RETENCION_CONVERSACIONES_DIAS * MS_POR_DIA);
}

function exigirTenantYUsuario(tenantId: string, userId: string): void {
  if (!tenantId) throw new Error("tenantId requerido");
  if (!userId) throw new Error("userId requerido");
}

class MemoriaConversacionesIA implements RepoConversacionesIA {
  private conversaciones = new Map<string, { conv: ConversacionIA; mensajes: MensajeConversacionIA[] }>();

  limpiar(): void {
    this.conversaciones.clear();
  }

  async crearConversacion(params: {
    tenantId: string;
    userId: string;
    titulo: string;
    ahora?: Date;
  }): Promise<ConversacionIA> {
    exigirTenantYUsuario(params.tenantId, params.userId);
    const ahora = params.ahora ?? new Date();
    const conv: ConversacionIA = {
      id: randomUUID(),
      tenantId: params.tenantId,
      userId: params.userId,
      titulo: tituloDesdePregunta(params.titulo),
      createdAt: ahora,
      updatedAt: ahora,
    };
    this.conversaciones.set(conv.id, { conv, mensajes: [] });
    return conv;
  }

  async listarConversaciones(params: {
    tenantId: string;
    userId: string;
    limite?: number;
    ahora?: Date;
  }): Promise<ConversacionIA[]> {
    exigirTenantYUsuario(params.tenantId, params.userId);
    const ahora = params.ahora ?? new Date();
    const corte = corteRetencion(ahora).getTime();
    const limite = params.limite ?? 20;
    return [...this.conversaciones.values()]
      .map((e) => e.conv)
      .filter((c) => c.tenantId === params.tenantId && c.userId === params.userId && c.updatedAt.getTime() >= corte)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, limite);
  }

  async obtenerConversacion(params: {
    tenantId: string;
    userId: string;
    conversacionId: string;
    ahora?: Date;
  }): Promise<ConversacionConMensajes | null> {
    exigirTenantYUsuario(params.tenantId, params.userId);
    const entrada = this.conversaciones.get(params.conversacionId);
    if (!entrada) return null;
    const { conv, mensajes } = entrada;
    const corte = corteRetencion(params.ahora ?? new Date()).getTime();
    if (conv.tenantId !== params.tenantId || conv.userId !== params.userId) return null;
    if (conv.updatedAt.getTime() < corte) return null;
    return { ...conv, mensajes: [...mensajes] };
  }

  async agregarTurno(params: {
    tenantId: string;
    userId: string;
    conversacionId: string;
    pregunta: string;
    respuesta: string;
    herramienta?: string | undefined;
    cifras?: unknown;
    reporte?: unknown;
    ahora?: Date;
  }): Promise<boolean> {
    exigirTenantYUsuario(params.tenantId, params.userId);
    const entrada = this.conversaciones.get(params.conversacionId);
    if (!entrada) return false;
    const ahora = params.ahora ?? new Date();
    const corte = corteRetencion(ahora).getTime();
    if (entrada.conv.tenantId !== params.tenantId || entrada.conv.userId !== params.userId) return false;
    if (entrada.conv.updatedAt.getTime() < corte) return false;

    const tAsistente = new Date(ahora.getTime() + 1);
    entrada.mensajes.push(
      {
        id: randomUUID(),
        rol: "usuario",
        contenido: params.pregunta,
        herramienta: null,
        cifras: null,
        reporte: null,
        createdAt: ahora,
      },
      {
        id: randomUUID(),
        rol: "asistente",
        contenido: params.respuesta,
        herramienta: params.herramienta ?? null,
        cifras: params.cifras ?? null,
        reporte: params.reporte ?? null,
        createdAt: tAsistente,
      },
    );
    entrada.conv = { ...entrada.conv, updatedAt: tAsistente };
    return true;
  }

  async purgarExpiradas(ahora = new Date()): Promise<number> {
    const corte = corteRetencion(ahora).getTime();
    let borradas = 0;
    for (const [id, entrada] of this.conversaciones.entries()) {
      if (entrada.conv.updatedAt.getTime() < corte) {
        this.conversaciones.delete(id);
        borradas += 1;
      }
    }
    return borradas;
  }
}

let memoria: MemoriaConversacionesIA | null = null;

function memoriaCompartida(): MemoriaConversacionesIA {
  if (!memoria) memoria = new MemoriaConversacionesIA();
  return memoria;
}

export function olvidarConversacionesIAMemoria(): void {
  memoria?.limpiar();
}

export class RepoConversacionesIADb implements RepoConversacionesIA {
  constructor(private readonly db: TenantDb) {}

  async crearConversacion(params: {
    tenantId: string;
    userId: string;
    titulo: string;
    ahora?: Date;
  }): Promise<ConversacionIA> {
    exigirTenantYUsuario(params.tenantId, params.userId);
    const ahora = params.ahora ?? new Date();
    const [fila] = await this.db
      .insert(aiConversations)
      .values({
        tenantId: params.tenantId,
        userId: params.userId,
        titulo: tituloDesdePregunta(params.titulo),
        createdAt: ahora,
        updatedAt: ahora,
      })
      .returning();
    if (!fila) throw new Error("No se pudo crear la conversación IA");
    return fila;
  }

  async listarConversaciones(params: {
    tenantId: string;
    userId: string;
    limite?: number;
    ahora?: Date;
  }): Promise<ConversacionIA[]> {
    exigirTenantYUsuario(params.tenantId, params.userId);
    const corte = corteRetencion(params.ahora ?? new Date());
    const limite = params.limite ?? 20;
    return this.db
      .select()
      .from(aiConversations)
      .where(
        and(
          eq(aiConversations.tenantId, params.tenantId),
          eq(aiConversations.userId, params.userId),
          gte(aiConversations.updatedAt, corte),
        ),
      )
      .orderBy(desc(aiConversations.updatedAt))
      .limit(limite);
  }

  async obtenerConversacion(params: {
    tenantId: string;
    userId: string;
    conversacionId: string;
    ahora?: Date;
  }): Promise<ConversacionConMensajes | null> {
    exigirTenantYUsuario(params.tenantId, params.userId);
    const corte = corteRetencion(params.ahora ?? new Date());
    const [conv] = await this.db
      .select()
      .from(aiConversations)
      .where(
        and(
          eq(aiConversations.id, params.conversacionId),
          eq(aiConversations.tenantId, params.tenantId),
          eq(aiConversations.userId, params.userId),
          gte(aiConversations.updatedAt, corte),
        ),
      )
      .limit(1);
    if (!conv) return null;

    const mensajes = await this.db
      .select({
        id: aiMessages.id,
        rol: aiMessages.rol,
        contenido: aiMessages.contenido,
        herramienta: aiMessages.herramienta,
        cifras: aiMessages.cifras,
        reporte: aiMessages.reporte,
        createdAt: aiMessages.createdAt,
      })
      .from(aiMessages)
      .where(and(eq(aiMessages.conversationId, conv.id), eq(aiMessages.tenantId, params.tenantId)))
      .orderBy(asc(aiMessages.createdAt));

    return { ...conv, mensajes };
  }

  async agregarTurno(params: {
    tenantId: string;
    userId: string;
    conversacionId: string;
    pregunta: string;
    respuesta: string;
    herramienta?: string | undefined;
    cifras?: unknown;
    reporte?: unknown;
    ahora?: Date;
  }): Promise<boolean> {
    exigirTenantYUsuario(params.tenantId, params.userId);
    const ahora = params.ahora ?? new Date();
    const corte = corteRetencion(ahora);
    const tAsistente = new Date(ahora.getTime() + 1);

    return this.db.transaction(async (tx) => {
      const [actualizada] = await tx
        .update(aiConversations)
        .set({ updatedAt: tAsistente })
        .where(
          and(
            eq(aiConversations.id, params.conversacionId),
            eq(aiConversations.tenantId, params.tenantId),
            eq(aiConversations.userId, params.userId),
            gte(aiConversations.updatedAt, corte),
          ),
        )
        .returning({ id: aiConversations.id });

      if (!actualizada) return false;

      await tx.insert(aiMessages).values([
        {
          conversationId: params.conversacionId,
          tenantId: params.tenantId,
          rol: "usuario",
          contenido: params.pregunta,
          herramienta: null,
          cifras: null,
          reporte: null,
          createdAt: ahora,
        },
        {
          conversationId: params.conversacionId,
          tenantId: params.tenantId,
          rol: "asistente",
          contenido: params.respuesta,
          herramienta: params.herramienta ?? null,
          cifras: params.cifras ?? null,
          reporte: params.reporte ?? null,
          createdAt: tAsistente,
        },
      ]);
      return true;
    });
  }

  async purgarExpiradas(ahora = new Date()): Promise<number> {
    const corte = corteRetencion(ahora);
    const borradas = await this.db
      .delete(aiConversations)
      .where(lt(aiConversations.updatedAt, corte))
      .returning({ id: aiConversations.id });
    return borradas.length;
  }
}

async function conRespaldo<T>(enDb: () => Promise<T>, enMemoria: () => Promise<T>): Promise<T> {
  try {
    return await enDb();
  } catch (e) {
    crearAlmacenUsoPlanes().anteFalloPersistencia(e);
    return enMemoria();
  }
}

export function crearRepoConversacionesIA(): RepoConversacionesIA {
  const db = dbVivaTenant();
  if (!db) return memoriaCompartida();
  const repoDb = new RepoConversacionesIADb(db);
  const mem = memoriaCompartida();
  return {
    crearConversacion: (params) => conRespaldo(() => repoDb.crearConversacion(params), () => mem.crearConversacion(params)),
    listarConversaciones: (params) => conRespaldo(() => repoDb.listarConversaciones(params), () => mem.listarConversaciones(params)),
    obtenerConversacion: (params) => conRespaldo(() => repoDb.obtenerConversacion(params), () => mem.obtenerConversacion(params)),
    agregarTurno: (params) => conRespaldo(() => repoDb.agregarTurno(params), () => mem.agregarTurno(params)),
    purgarExpiradas: (ahora) => conRespaldo(() => repoDb.purgarExpiradas(ahora), () => mem.purgarExpiradas(ahora)),
  };
}
