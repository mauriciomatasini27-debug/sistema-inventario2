// DASH-S9 (PRD-DASH-01, ADR-0038): máquina de estados del chat del drawer.
// Pura: sin DOM, sin red y sin reloj. El script del drawer es el único que
// traduce fetch, AbortController y aria a estos eventos.

export interface CifraChat {
  readonly etiqueta: string;
  readonly valor: string;
}

export interface ReporteChat {
  readonly href: string;
  readonly etiqueta: string;
}

export interface RespuestaChat {
  readonly texto: string;
  readonly rechazada: boolean;
  readonly fueraDeCatalogo?: boolean | undefined;
  readonly cifras?: ReadonlyArray<CifraChat> | undefined;
  readonly reporte?: ReporteChat | undefined;
}

export type EstadoChat =
  | { readonly tipo: "inactivo" }
  | { readonly tipo: "enviando"; readonly pregunta: string }
  | {
      readonly tipo: "respondiendo";
      readonly pregunta: string;
      readonly respuesta: RespuestaChat;
    }
  | {
      readonly tipo: "error";
      readonly pregunta: string;
      readonly mensaje: string;
      readonly reintentable: boolean;
    }
  | {
      readonly tipo: "sin_cupo";
      readonly mensaje: string;
      readonly reinicia_el: string | null;
    };

export type EventoChat =
  | { readonly tipo: "enviar"; readonly pregunta: string }
  | { readonly tipo: "respuesta_ok"; readonly respuesta: RespuestaChat }
  | {
      readonly tipo: "respuesta_sin_cupo";
      readonly mensaje: string;
      readonly reinicia_el: string | null;
    }
  | {
      readonly tipo: "cupo_agotado";
      readonly mensaje: string;
      readonly reinicia_el: string | null;
    }
  | { readonly tipo: "error_red" }
  | { readonly tipo: "timeout" }
  | { readonly tipo: "error_servidor" }
  | { readonly tipo: "no_configurado"; readonly mensaje: string }
  | { readonly tipo: "fuera_de_plan"; readonly mensaje: string }
  | { readonly tipo: "reintentar" };

export const MENSAJE_SIN_CONEXION = "Sin conexión. Revisá internet y reintentá.";
export const MENSAJE_TIMEOUT = "El asistente no respondió a tiempo.";
export const MENSAJE_SERVIDOR = "El servidor no pudo responder. Reintentá en un rato.";
export const MENSAJE_NO_CONFIGURADO = "El asistente IA todavía no está configurado.";

function error(estado: EstadoChat, mensaje: string, reintentable: boolean): EstadoChat {
  if (estado.tipo !== "enviando") return estado;
  return { tipo: "error", pregunta: estado.pregunta, mensaje, reintentable };
}

export function transicion(estado: EstadoChat, evento: EventoChat): EstadoChat {
  switch (evento.tipo) {
    case "enviar": {
      if (estado.tipo === "enviando" || estado.tipo === "sin_cupo") return estado;
      const pregunta = evento.pregunta.trim();
      if (pregunta === "") return estado;
      return { tipo: "enviando", pregunta };
    }
    case "respuesta_ok": {
      if (estado.tipo !== "enviando") return estado;
      return { tipo: "respondiendo", pregunta: estado.pregunta, respuesta: evento.respuesta };
    }
    case "respuesta_sin_cupo": {
      if (estado.tipo !== "enviando") return estado;
      return { tipo: "sin_cupo", mensaje: evento.mensaje, reinicia_el: evento.reinicia_el };
    }
    case "cupo_agotado": {
      if (estado.tipo === "sin_cupo") return estado;
      return { tipo: "sin_cupo", mensaje: evento.mensaje, reinicia_el: evento.reinicia_el };
    }
    case "error_red":
      return error(estado, MENSAJE_SIN_CONEXION, true);
    case "timeout":
      return error(estado, MENSAJE_TIMEOUT, true);
    case "error_servidor":
      return error(estado, MENSAJE_SERVIDOR, true);
    case "no_configurado":
      return error(estado, evento.mensaje || MENSAJE_NO_CONFIGURADO, false);
    case "fuera_de_plan":
      return error(estado, evento.mensaje, false);
    case "reintentar": {
      if (estado.tipo !== "error" || !estado.reintentable) return estado;
      return { tipo: "enviando", pregunta: estado.pregunta };
    }
  }
}

export interface VistaChat {
  readonly puedeEnviar: boolean;
  readonly mostrarReintentar: boolean;
  readonly mensaje: string;
  readonly ocupado: boolean;
}

export function vistaChat(estado: EstadoChat): VistaChat {
  switch (estado.tipo) {
    case "inactivo":
      return { puedeEnviar: true, mostrarReintentar: false, mensaje: "", ocupado: false };
    case "enviando":
      return { puedeEnviar: false, mostrarReintentar: false, mensaje: "", ocupado: true };
    case "respondiendo":
      return { puedeEnviar: true, mostrarReintentar: false, mensaje: "", ocupado: false };
    case "error":
      return {
        puedeEnviar: true,
        mostrarReintentar: estado.reintentable,
        mensaje: estado.mensaje,
        ocupado: false,
      };
    case "sin_cupo":
      return { puedeEnviar: false, mostrarReintentar: false, mensaje: estado.mensaje, ocupado: false };
  }
}

export type EstadoCargaAsistente = "pendiente" | "cargando" | "listo" | "error";

const TRANSICION_CARGA: Record<EstadoCargaAsistente, { readonly estado: EstadoCargaAsistente; readonly debeCargar: boolean }> = {
  pendiente: { estado: "cargando", debeCargar: true },
  error: { estado: "cargando", debeCargar: true },
  cargando: { estado: "cargando", debeCargar: false },
  listo: { estado: "listo", debeCargar: false },
};

export function iniciarCargaAsistente(
  estado: EstadoCargaAsistente,
): { readonly estado: EstadoCargaAsistente; readonly debeCargar: boolean } {
  return TRANSICION_CARGA[estado];
}

export function esHashAsistente(hash: string): boolean {
  return hash.trim().toLowerCase() === "#asistente";
}

export function esEnlaceAsistente(
  href: string | null | undefined,
  ubicacionActual: { readonly pathname: string; readonly search: string },
): boolean {
  if (typeof href !== "string") return false;
  const limpio = href.trim();
  if (limpio === "") return false;
  if (esHashAsistente(limpio)) return true;
  try {
    const destino = new URL(limpio, "http://local");
    return (
      esHashAsistente(destino.hash) &&
      destino.pathname === ubicacionActual.pathname &&
      destino.search === ubicacionActual.search
    );
  } catch {
    return false;
  }
}

export interface ResumenConversacion {
  readonly id: string;
  readonly titulo: string;
  readonly updatedAt: string;
}

export interface MensajeHilo {
  readonly rol: "usuario" | "asistente";
  readonly contenido: string;
  readonly rechazada?: boolean | undefined;
  readonly fueraDeCatalogo?: boolean | undefined;
  readonly cifras?: ReadonlyArray<CifraChat> | undefined;
  readonly reporte?: ReporteChat | undefined;
}

export type StreamingHilo =
  | { readonly fase: "inactivo" }
  | { readonly fase: "herramienta"; readonly herramienta: string; readonly mensaje: string }
  | { readonly fase: "texto"; readonly texto: string };

export interface EstadoHiloChat {
  readonly chat: EstadoChat;
  readonly conversacionId: string | null;
  readonly conversaciones: ReadonlyArray<ResumenConversacion>;
  readonly mensajes: ReadonlyArray<MensajeHilo>;
  readonly streaming: StreamingHilo;
}

export type EventoHiloChat =
  | Exclude<EventoChat, { readonly tipo: "respuesta_ok" }>
  | { readonly tipo: "cargar_lista"; readonly conversaciones: ReadonlyArray<ResumenConversacion> }
  | {
      readonly tipo: "seleccionar_conversacion";
      readonly conversacionId: string;
      readonly mensajes: ReadonlyArray<MensajeHilo>;
    }
  | { readonly tipo: "nueva_conversacion" }
  | { readonly tipo: "cancelar_envio" }
  | { readonly tipo: "sse_herramienta"; readonly herramienta: string; readonly mensaje: string }
  | { readonly tipo: "sse_delta"; readonly texto: string }
  | {
      readonly tipo: "respuesta_ok";
      readonly respuesta: RespuestaChat;
      readonly conversacionId?: string | null | undefined;
      readonly titulo?: string | undefined;
    };

export function crearEstadoHilo(): EstadoHiloChat {
  return {
    chat: { tipo: "inactivo" },
    conversacionId: null,
    conversaciones: [],
    mensajes: [],
    streaming: { fase: "inactivo" },
  };
}

function upsertConversacion(
  lista: ReadonlyArray<ResumenConversacion>,
  id: string,
  tituloFallback: string,
): ReadonlyArray<ResumenConversacion> {
  const existente = lista.find((c) => c.id === id);
  const actualizada: ResumenConversacion = {
    id,
    titulo: existente?.titulo || tituloFallback,
    updatedAt: new Date().toISOString(),
  };
  return [actualizada, ...lista.filter((c) => c.id !== id)];
}

export function transicionHilo(estado: EstadoHiloChat, evento: EventoHiloChat): EstadoHiloChat {
  switch (evento.tipo) {
    case "cargar_lista":
      return { ...estado, conversaciones: evento.conversaciones };
    case "seleccionar_conversacion":
      return {
        ...estado,
        chat: estado.chat.tipo === "sin_cupo" ? estado.chat : { tipo: "inactivo" },
        conversacionId: evento.conversacionId,
        mensajes: evento.mensajes,
        streaming: { fase: "inactivo" },
      };
    case "nueva_conversacion":
      return {
        ...estado,
        chat: estado.chat.tipo === "sin_cupo" ? estado.chat : { tipo: "inactivo" },
        conversacionId: null,
        mensajes: [],
        streaming: { fase: "inactivo" },
      };
    case "cancelar_envio":
      if (estado.chat.tipo !== "enviando") return estado;
      return {
        ...estado,
        chat: { tipo: "inactivo" },
        streaming: { fase: "inactivo" },
      };
    case "sse_herramienta":
      if (estado.chat.tipo !== "enviando") return estado;
      return {
        ...estado,
        streaming: { fase: "herramienta", herramienta: evento.herramienta, mensaje: evento.mensaje },
      };
    case "sse_delta": {
      if (estado.chat.tipo !== "enviando" || evento.texto === "") return estado;
      const previo = estado.streaming.fase === "texto" ? estado.streaming.texto : "";
      return {
        ...estado,
        streaming: { fase: "texto", texto: previo + evento.texto },
      };
    }
    case "enviar": {
      const siguienteChat = transicion(estado.chat, evento);
      if (siguienteChat === estado.chat || siguienteChat.tipo !== "enviando") return estado;
      const baseMensajes =
        estado.chat.tipo === "error" && estado.mensajes.at(-1)?.rol === "usuario"
          ? estado.mensajes.slice(0, -1)
          : estado.mensajes;
      return {
        ...estado,
        chat: siguienteChat,
        mensajes: [...baseMensajes, { rol: "usuario", contenido: siguienteChat.pregunta }],
        streaming: { fase: "inactivo" },
      };
    }
    case "respuesta_ok": {
      const siguienteChat = transicion(estado.chat, { tipo: "respuesta_ok", respuesta: evento.respuesta });
      if (siguienteChat === estado.chat || siguienteChat.tipo !== "respondiendo") return estado;
      const nuevoMensaje: MensajeHilo = {
        rol: "asistente",
        contenido: evento.respuesta.texto,
        rechazada: evento.respuesta.rechazada,
        fueraDeCatalogo: evento.respuesta.fueraDeCatalogo,
        cifras: evento.respuesta.cifras,
        reporte: evento.respuesta.reporte,
      };
      const conversacionId = evento.conversacionId ?? estado.conversacionId;
      const conversaciones =
        conversacionId && !evento.respuesta.rechazada
          ? upsertConversacion(estado.conversaciones, conversacionId, evento.titulo || siguienteChat.pregunta)
          : estado.conversaciones;
      return {
        ...estado,
        chat: siguienteChat,
        conversacionId,
        conversaciones,
        mensajes: [...estado.mensajes, nuevoMensaje],
        streaming: { fase: "inactivo" },
      };
    }
    default: {
      const siguienteChat = transicion(estado.chat, evento);
      if (siguienteChat === estado.chat) return estado;
      return { ...estado, chat: siguienteChat, streaming: { fase: "inactivo" } };
    }
  }
}

export interface EventoSSE {
  readonly evento: string;
  readonly datos: unknown;
}

export function parsearEventosSSE(buffer: string): {
  readonly eventos: ReadonlyArray<EventoSSE>;
  readonly resto: string;
} {
  const normalizado = buffer.replace(/\r\n/g, "\n");
  const bloques = normalizado.split("\n\n");
  const resto = bloques.pop() ?? "";
  const eventos: EventoSSE[] = [];
  for (const bloque of bloques) {
    if (bloque.trim() === "") continue;
    let evento = "message";
    const lineasDatos: string[] = [];
    for (const linea of bloque.split("\n")) {
      if (linea.startsWith("event:")) {
        evento = linea.slice(6).trim();
      } else if (linea.startsWith("data:")) {
        lineasDatos.push(linea.slice(5).trimStart());
      }
    }
    if (lineasDatos.length === 0) continue;
    try {
      const datos: unknown = JSON.parse(lineasDatos.join("\n"));
      eventos.push({ evento, datos });
    } catch {
      continue;
    }
  }
  return { eventos, resto };
}
