import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull, lte, or } from "drizzle-orm";
import { conversionOutbox } from "../../db/schema-planes.js";
import {
  claveIdempotenciaConversion,
  DESTINOS_CONVERSION,
  type DestinoConversion,
  type EstadoOutboxConversion,
  type EventoOutboxConversion,
  type PayloadConversion,
  type TipoEventoConversion,
} from "../../modules/ventas/outbox-conversiones.js";
import { getControlDb } from "../db.js";
import { leerVarEntorno } from "../env.js";
import { BaseNoDisponible } from "../server-db.js";
import { crearAlmacenConversionesOutbox } from "./_almacen.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FiltroConversionesOutbox {
  readonly destino?: DestinoConversion;
  readonly tipoEvento?: TipoEventoConversion;
  readonly estado?: EstadoOutboxConversion;
}

function obtenerDbControlRequerida() {
  if (!leerVarEntorno("CONTROL_DATABASE_URL")) return null;
  try {
    return getControlDb();
  } catch {
    throw new BaseNoDisponible();
  }
}

function aBaseNoDisponible(e: unknown): BaseNoDisponible {
  return e instanceof BaseNoDisponible ? e : new BaseNoDisponible();
}

function filaAEvento(row: typeof conversionOutbox.$inferSelect): EventoOutboxConversion {
  return {
    id: row.id,
    destino: row.destino,
    tipoEvento: row.tipoEvento,
    claveIdempotencia: row.claveIdempotencia,
    payload: row.payload,
    estado: row.estado,
    intentos: row.intentos,
    proximoReintentoEn: row.proximoReintentoEn ? row.proximoReintentoEn.toISOString() : null,
    ultimoError: row.ultimoError ?? null,
    creadoEn: row.creadoEn.toISOString(),
    actualizadoEn: row.actualizadoEn.toISOString(),
  };
}

export async function encolarConversionSiNueva(args: {
  readonly destino: DestinoConversion;
  readonly tipoEvento: TipoEventoConversion;
  readonly payload: PayloadConversion;
  readonly ahoraIso?: string;
}): Promise<{ readonly encolado: boolean; readonly evento: EventoOutboxConversion }> {
  const clave = claveIdempotenciaConversion(args.tipoEvento, args.payload.preapprovalId, args.destino);
  const ahoraIso = args.ahoraIso ?? new Date().toISOString();
  const ahoraDate = new Date(ahoraIso);

  const db = obtenerDbControlRequerida();
  if (db) {
    try {
      const [insertado] = await db
        .insert(conversionOutbox)
        .values({
          id: randomUUID(),
          claveIdempotencia: clave,
          destino: args.destino,
          tipoEvento: args.tipoEvento,
          payload: args.payload,
          estado: "pendiente",
          intentos: 0,
          proximoReintentoEn: null,
          ultimoError: null,
          creadoEn: ahoraDate,
          actualizadoEn: ahoraDate,
        })
        .onConflictDoNothing({ target: conversionOutbox.claveIdempotencia })
        .returning();
      if (insertado) {
        const evento = filaAEvento(insertado);
        crearAlmacenConversionesOutbox().guardar(clave, evento);
        return { encolado: true, evento };
      }
      const [existente] = await db
        .select()
        .from(conversionOutbox)
        .where(eq(conversionOutbox.claveIdempotencia, clave))
        .limit(1);
      if (!existente) throw new BaseNoDisponible();
      const evento = filaAEvento(existente);
      crearAlmacenConversionesOutbox().guardar(clave, evento);
      return { encolado: false, evento };
    } catch (e) {
      throw aBaseNoDisponible(e);
    }
  }

  const almacen = crearAlmacenConversionesOutbox();
  const existente = almacen.obtener(clave);
  if (existente) {
    return { encolado: false, evento: existente };
  }
  const evento: EventoOutboxConversion = {
    id: randomUUID(),
    destino: args.destino,
    tipoEvento: args.tipoEvento,
    claveIdempotencia: clave,
    payload: args.payload,
    estado: "pendiente",
    intentos: 0,
    proximoReintentoEn: null,
    ultimoError: null,
    creadoEn: ahoraIso,
    actualizadoEn: ahoraIso,
  };
  almacen.guardar(clave, evento);
  return { encolado: true, evento };
}

export async function encolarConversionParaDestinos(args: {
  readonly tipoEvento: TipoEventoConversion;
  readonly payload: PayloadConversion;
  readonly ahoraIso?: string;
}): Promise<readonly EventoOutboxConversion[]> {
  const encolados: EventoOutboxConversion[] = [];
  for (const destino of DESTINOS_CONVERSION) {
    const res = await encolarConversionSiNueva({
      destino,
      tipoEvento: args.tipoEvento,
      payload: args.payload,
      ...(args.ahoraIso ? { ahoraIso: args.ahoraIso } : {}),
    });
    if (res.encolado) encolados.push(res.evento);
  }
  return encolados;
}

export async function listarConversionesOutbox(
  filtro?: FiltroConversionesOutbox,
): Promise<readonly EventoOutboxConversion[]> {
  const db = obtenerDbControlRequerida();
  if (db) {
    try {
      const condiciones = [];
      if (filtro?.destino) condiciones.push(eq(conversionOutbox.destino, filtro.destino));
      if (filtro?.tipoEvento) condiciones.push(eq(conversionOutbox.tipoEvento, filtro.tipoEvento));
      if (filtro?.estado) condiciones.push(eq(conversionOutbox.estado, filtro.estado));
      const query = db.select().from(conversionOutbox);
      const filas =
        condiciones.length > 0
          ? await query.where(and(...condiciones)).orderBy(desc(conversionOutbox.creadoEn))
          : await query.orderBy(desc(conversionOutbox.creadoEn));
      return filas.map(filaAEvento);
    } catch (e) {
      throw aBaseNoDisponible(e);
    }
  }

  const resultado: EventoOutboxConversion[] = [];
  for (const ev of crearAlmacenConversionesOutbox().comoMapaSoloLectura().values()) {
    if (filtro?.destino && ev.destino !== filtro.destino) continue;
    if (filtro?.tipoEvento && ev.tipoEvento !== filtro.tipoEvento) continue;
    if (filtro?.estado && ev.estado !== filtro.estado) continue;
    resultado.push(ev);
  }
  return resultado;
}

export async function obtenerConversionOutboxPorId(
  id: string,
): Promise<EventoOutboxConversion | null> {
  const limpio = id.trim();
  if (!limpio) return null;
  const db = obtenerDbControlRequerida();
  if (db) {
    if (!UUID_RE.test(limpio)) return null;
    try {
      const [row] = await db
        .select()
        .from(conversionOutbox)
        .where(eq(conversionOutbox.id, limpio))
        .limit(1);
      return row ? filaAEvento(row) : null;
    } catch (e) {
      throw aBaseNoDisponible(e);
    }
  }
  for (const ev of crearAlmacenConversionesOutbox().comoMapaSoloLectura().values()) {
    if (ev.id === limpio) return ev;
  }
  return null;
}

export async function listarConversionesOutboxListas(args: {
  readonly destino: DestinoConversion;
  readonly ahoraMs: number;
  readonly limite?: number | undefined;
}): Promise<readonly EventoOutboxConversion[]> {
  const limite = Math.max(0, args.limite ?? 50);
  if (limite === 0) return [];
  const db = obtenerDbControlRequerida();
  if (db) {
    try {
      const ahoraDate = new Date(args.ahoraMs);
      const filas = await db
        .select()
        .from(conversionOutbox)
        .where(
          and(
            eq(conversionOutbox.destino, args.destino),
            eq(conversionOutbox.estado, "pendiente"),
            or(
              isNull(conversionOutbox.proximoReintentoEn),
              lte(conversionOutbox.proximoReintentoEn, ahoraDate),
            ),
          ),
        )
        .orderBy(asc(conversionOutbox.creadoEn))
        .limit(limite);
      return filas.map(filaAEvento);
    } catch (e) {
      throw aBaseNoDisponible(e);
    }
  }

  const listas: EventoOutboxConversion[] = [];
  for (const ev of crearAlmacenConversionesOutbox().comoMapaSoloLectura().values()) {
    if (ev.destino !== args.destino || ev.estado !== "pendiente") continue;
    if (ev.proximoReintentoEn !== null) {
      const reintentoMs = Date.parse(ev.proximoReintentoEn);
      if (Number.isFinite(reintentoMs) && reintentoMs > args.ahoraMs) continue;
    }
    listas.push(ev);
  }
  listas.sort((a, b) => a.creadoEn.localeCompare(b.creadoEn));
  return listas.slice(0, limite);
}

export async function actualizarEventoOutboxConversion(args: {
  readonly claveIdempotencia: string;
  readonly estado: EstadoOutboxConversion;
  readonly intentos: number;
  readonly proximoReintentoEn: string | null;
  readonly ultimoError: string | null;
  readonly actualizadoEn: string;
}): Promise<EventoOutboxConversion | null> {
  const db = obtenerDbControlRequerida();
  if (db) {
    try {
      const [row] = await db
        .update(conversionOutbox)
        .set({
          estado: args.estado,
          intentos: args.intentos,
          proximoReintentoEn: args.proximoReintentoEn ? new Date(args.proximoReintentoEn) : null,
          ultimoError: args.ultimoError,
          actualizadoEn: new Date(args.actualizadoEn),
        })
        .where(eq(conversionOutbox.claveIdempotencia, args.claveIdempotencia))
        .returning();
      if (!row) return null;
      const actualizado = filaAEvento(row);
      crearAlmacenConversionesOutbox().guardar(args.claveIdempotencia, actualizado);
      return actualizado;
    } catch (e) {
      throw aBaseNoDisponible(e);
    }
  }

  const almacen = crearAlmacenConversionesOutbox();
  const actual = almacen.obtener(args.claveIdempotencia);
  if (!actual) return null;
  const actualizado: EventoOutboxConversion = {
    ...actual,
    estado: args.estado,
    intentos: args.intentos,
    proximoReintentoEn: args.proximoReintentoEn,
    ultimoError: args.ultimoError,
    actualizadoEn: args.actualizadoEn,
  };
  almacen.guardar(args.claveIdempotencia, actualizado);
  return actualizado;
}
