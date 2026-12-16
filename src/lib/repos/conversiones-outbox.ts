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
