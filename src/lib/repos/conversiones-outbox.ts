import { randomUUID } from "node:crypto";
import {
  claveIdempotenciaConversion,
  DESTINOS_CONVERSION,
  type DestinoConversion,
  type EstadoOutboxConversion,
  type EventoOutboxConversion,
  type PayloadConversion,
  type TipoEventoConversion,
} from "../../modules/ventas/outbox-conversiones.js";
import { crearAlmacenConversionesOutbox } from "./_almacen.js";

export interface FiltroConversionesOutbox {
  readonly destino?: DestinoConversion;
  readonly tipoEvento?: TipoEventoConversion;
  readonly estado?: EstadoOutboxConversion;
}

export function encolarConversionSiNueva(args: {
  readonly destino: DestinoConversion;
  readonly tipoEvento: TipoEventoConversion;
  readonly payload: PayloadConversion;
  readonly ahoraIso?: string;
}): { readonly encolado: boolean; readonly evento: EventoOutboxConversion } {
  const almacen = crearAlmacenConversionesOutbox();
  const clave = claveIdempotenciaConversion(args.tipoEvento, args.payload.preapprovalId, args.destino);
  const existente = almacen.obtener(clave);
  if (existente) {
    return { encolado: false, evento: existente };
  }
  const ahora = args.ahoraIso ?? new Date().toISOString();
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
    creadoEn: ahora,
    actualizadoEn: ahora,
  };
  almacen.guardar(clave, evento);
  return { encolado: true, evento };
}

export function encolarConversionParaDestinos(args: {
  readonly tipoEvento: TipoEventoConversion;
  readonly payload: PayloadConversion;
  readonly ahoraIso?: string;
}): readonly EventoOutboxConversion[] {
  const encolados: EventoOutboxConversion[] = [];
  for (const destino of DESTINOS_CONVERSION) {
    const res = encolarConversionSiNueva({
      destino,
      tipoEvento: args.tipoEvento,
      payload: args.payload,
      ...(args.ahoraIso ? { ahoraIso: args.ahoraIso } : {}),
    });
    if (res.encolado) encolados.push(res.evento);
  }
  return encolados;
}

export function listarConversionesOutbox(
  filtro?: FiltroConversionesOutbox,
): readonly EventoOutboxConversion[] {
  const resultado: EventoOutboxConversion[] = [];
  for (const ev of crearAlmacenConversionesOutbox().comoMapaSoloLectura().values()) {
    if (filtro?.destino && ev.destino !== filtro.destino) continue;
    if (filtro?.tipoEvento && ev.tipoEvento !== filtro.tipoEvento) continue;
    if (filtro?.estado && ev.estado !== filtro.estado) continue;
    resultado.push(ev);
  }
  return resultado;
}

export function listarConversionesOutboxListas(args: {
  readonly destino: DestinoConversion;
  readonly ahoraMs: number;
  readonly limite?: number | undefined;
}): readonly EventoOutboxConversion[] {
  const limite = args.limite ?? 50;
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
  return listas.slice(0, Math.max(0, limite));
}

export function actualizarEventoOutboxConversion(args: {
  readonly claveIdempotencia: string;
  readonly estado: EstadoOutboxConversion;
  readonly intentos: number;
  readonly proximoReintentoEn: string | null;
  readonly ultimoError: string | null;
  readonly actualizadoEn: string;
}): EventoOutboxConversion | null {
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
