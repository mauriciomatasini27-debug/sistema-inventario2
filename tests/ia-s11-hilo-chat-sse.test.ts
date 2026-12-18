import { describe, expect, it } from "vitest";
import {
  crearEstadoHilo,
  MENSAJE_SERVIDOR,
  MENSAJE_SIN_CONEXION,
  MENSAJE_TIMEOUT,
  parsearEventosSSE,
  transicionHilo,
  type RespuestaChat,
} from "../src/lib/asistente-chat.js";

const R1: RespuestaChat = {
  texto: "Vendiste $ 15.000,00 este mes.",
  rechazada: false,
  cifras: [{ etiqueta: "Total vendido", valor: "$ 15.000,00" }],
  reporte: { href: "/panel/ventas", etiqueta: "ventas" },
};

const R2: RespuestaChat = {
  texto: "Hay $ 2.500,00 en caja.",
  rechazada: false,
  cifras: [{ etiqueta: "Total en caja", valor: "$ 2.500,00" }],
  reporte: { href: "/panel/caja", etiqueta: "caja" },
};

describe("IA-P0-11: máquina de estados multi-turno del hilo", () => {
  it("agrega múltiples turnos al hilo sin borrar respuestas anteriores y actualiza conversaciones", () => {
    let estado = crearEstadoHilo();
    estado = transicionHilo(estado, {
      tipo: "enviar",
      pregunta: "¿Cuánto vendí este mes?",
    });
    expect(estado.chat).toEqual({ tipo: "enviando", pregunta: "¿Cuánto vendí este mes?" });
    expect(estado.mensajes).toEqual([{ rol: "usuario", contenido: "¿Cuánto vendí este mes?" }]);

    estado = transicionHilo(estado, {
      tipo: "respuesta_ok",
      respuesta: R1,
      conversacionId: "conv-1",
      titulo: "¿Cuánto vendí este mes?",
    });
    expect(estado.conversacionId).toBe("conv-1");
    expect(estado.conversaciones).toHaveLength(1);
    expect(estado.conversaciones[0]?.id).toBe("conv-1");
    expect(estado.mensajes).toHaveLength(2);

    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "¿Cuánto hay en caja?" });
    estado = transicionHilo(estado, {
      tipo: "respuesta_ok",
      respuesta: R2,
      conversacionId: "conv-1",
    });
    expect(estado.mensajes.map((m) => [m.rol, m.contenido])).toEqual([
      ["usuario", "¿Cuánto vendí este mes?"],
      ["asistente", "Vendiste $ 15.000,00 este mes."],
      ["usuario", "¿Cuánto hay en caja?"],
      ["asistente", "Hay $ 2.500,00 en caja."],
    ]);
    expect(estado.conversaciones).toHaveLength(1);
  });

  it("permite cambiar entre conversaciones recientes y empezar una nueva", () => {
    let estado = crearEstadoHilo();
    estado = transicionHilo(estado, {
      tipo: "cargar_lista",
      conversaciones: [
        { id: "conv-1", titulo: "Ventas", updatedAt: "2026-12-17T10:00:00.000Z" },
        { id: "conv-2", titulo: "Caja", updatedAt: "2026-12-16T10:00:00.000Z" },
      ],
    });
    expect(estado.conversaciones).toHaveLength(2);

    estado = transicionHilo(estado, {
      tipo: "seleccionar_conversacion",
      conversacionId: "conv-2",
      mensajes: [
        { rol: "usuario", contenido: "¿Cuánto hay en caja?" },
        { rol: "asistente", contenido: "Hay $ 2.500,00 en caja." },
      ],
    });
    expect(estado.conversacionId).toBe("conv-2");
    expect(estado.mensajes).toHaveLength(2);

    estado = transicionHilo(estado, { tipo: "nueva_conversacion" });
    expect(estado.conversacionId).toBeNull();
    expect(estado.mensajes).toEqual([]);
    expect(estado.chat).toEqual({ tipo: "inactivo" });
    expect(estado.conversaciones).toHaveLength(2);
  });

  it("muestra herramienta en vivo y luego acumula deltas de texto durante SSE", () => {
    let estado = crearEstadoHilo();
    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "¿Cuánto vendí?" });
    expect(estado.streaming).toEqual({ fase: "inactivo" });

    estado = transicionHilo(estado, {
      tipo: "sse_herramienta",
      herramienta: "ventas_periodo",
      mensaje: "Consultando ventas del período…",
    });
    expect(estado.streaming).toEqual({
      fase: "herramienta",
      herramienta: "ventas_periodo",
      mensaje: "Consultando ventas del período…",
    });

    estado = transicionHilo(estado, { tipo: "sse_delta", texto: "Vendiste " });
    estado = transicionHilo(estado, { tipo: "sse_delta", texto: "$ 15.000,00." });
    expect(estado.streaming).toEqual({ fase: "texto", texto: "Vendiste $ 15.000,00." });

    estado = transicionHilo(estado, {
      tipo: "respuesta_ok",
      respuesta: R1,
      conversacionId: "conv-1",
    });
    expect(estado.streaming).toEqual({ fase: "inactivo" });
    expect(estado.mensajes[1]?.contenido).toBe("Vendiste $ 15.000,00 este mes.");
  });

  it("preserva el hilo ante error de red/servidor y reintenta sin duplicar la pregunta", () => {
    let estado = crearEstadoHilo();
    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "Turno 1" });
    estado = transicionHilo(estado, { tipo: "respuesta_ok", respuesta: R1, conversacionId: "conv-1" });

    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "Turno 2" });
    estado = transicionHilo(estado, { tipo: "sse_delta", texto: "Parcial..." });
    estado = transicionHilo(estado, { tipo: "error_red" });

    expect(estado.chat).toEqual({
      tipo: "error",
      pregunta: "Turno 2",
      mensaje: MENSAJE_SIN_CONEXION,
      reintentable: true,
    });
    expect(estado.streaming).toEqual({ fase: "inactivo" });
    expect(estado.mensajes).toHaveLength(3);

    estado = transicionHilo(estado, { tipo: "reintentar" });
    expect(estado.chat).toEqual({ tipo: "enviando", pregunta: "Turno 2" });
    expect(estado.mensajes).toHaveLength(3);

    estado = transicionHilo(estado, { tipo: "error_servidor" });
    expect(estado.chat).toEqual({
      tipo: "error",
      pregunta: "Turno 2",
      mensaje: MENSAJE_SERVIDOR,
      reintentable: true,
    });
  });

  it("sin_cupo bloquea envíos pero permite navegar conversaciones existentes", () => {
    let estado = crearEstadoHilo();
    estado = transicionHilo(estado, {
      tipo: "cupo_agotado",
      mensaje: "Llegaste al cupo del mes. Se reinicia el 1/11.",
      reinicia_el: "2026-11-01",
    });
    expect(estado.chat.tipo).toBe("sin_cupo");

    const trasEnviar = transicionHilo(estado, { tipo: "enviar", pregunta: "¿Hola?" });
    expect(trasEnviar).toBe(estado);

    const trasSeleccionar = transicionHilo(estado, {
      tipo: "seleccionar_conversacion",
      conversacionId: "conv-1",
      mensajes: [{ rol: "usuario", contenido: "Anterior" }],
    });
    expect(trasSeleccionar.conversacionId).toBe("conv-1");
    expect(trasSeleccionar.mensajes).toHaveLength(1);
    expect(trasSeleccionar.chat.tipo).toBe("sin_cupo");
  });

  it("respuesta rechazada no agrega ni actualiza la lista de conversaciones", () => {
    let estado = crearEstadoHilo();
    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "¿Cualquier cosa?" });
    estado = transicionHilo(estado, {
      tipo: "respuesta_ok",
      respuesta: { texto: "No sé responder eso.", rechazada: true, fueraDeCatalogo: true },
      conversacionId: "conv-rechazada",
    });
    expect(estado.conversaciones).toEqual([]);
    expect(estado.mensajes).toHaveLength(2);
  });

  it("ignora eventos SSE fuera de enviando y deltas vacíos", () => {
    const base = crearEstadoHilo();
    expect(transicionHilo(base, { tipo: "sse_herramienta", herramienta: "x", mensaje: "y" })).toBe(base);
    expect(transicionHilo(base, { tipo: "sse_delta", texto: "hola" })).toBe(base);

    const enviando = transicionHilo(base, { tipo: "enviar", pregunta: "¿Hola?" });
    expect(transicionHilo(enviando, { tipo: "sse_delta", texto: "" })).toBe(enviando);
  });

  it("cubre timeout, fuera_de_plan, respuesta_sin_cupo, cancelar_envio y reemplazo tras error", () => {
    let estado = crearEstadoHilo();
    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "P1" });
    estado = transicionHilo(estado, { tipo: "timeout" });
    expect(estado.chat).toEqual({
      tipo: "error",
      pregunta: "P1",
      mensaje: MENSAJE_TIMEOUT,
      reintentable: true,
    });

    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "P2" });
    expect(estado.mensajes).toEqual([{ rol: "usuario", contenido: "P2" }]);

    estado = transicionHilo(estado, { tipo: "cancelar_envio" });
    expect(estado.chat).toEqual({ tipo: "inactivo" });

    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "P3" });
    estado = transicionHilo(estado, { tipo: "fuera_de_plan", mensaje: "Sin plan" });
    expect(estado.chat).toEqual({
      tipo: "error",
      pregunta: "P3",
      mensaje: "Sin plan",
      reintentable: false,
    });

    estado = transicionHilo(estado, { tipo: "enviar", pregunta: "P4" });
    estado = transicionHilo(estado, {
      tipo: "respuesta_sin_cupo",
      mensaje: "Cupo agotado",
      reinicia_el: "2027-01-01",
    });
    expect(estado.chat).toEqual({
      tipo: "sin_cupo",
      mensaje: "Cupo agotado",
      reinicia_el: "2027-01-01",
    });
  });
});

describe("IA-P0-11: parser incremental de eventos SSE", () => {
  it("parsea eventos completos y conserva el resto incompleto entre chunks", () => {
    const chunk1 =
      'event: herramienta\ndata: {"herramienta":"caja_dia","mensaje":"Consultando caja…"}\n\n' +
      'event: delta\ndata: {"texto":"Hay ';
    const p1 = parsearEventosSSE(chunk1);
    expect(p1.eventos).toEqual([
      { evento: "herramienta", datos: { herramienta: "caja_dia", mensaje: "Consultando caja…" } },
    ]);
    expect(p1.resto).toBe('event: delta\ndata: {"texto":"Hay ');

    const chunk2 = p1.resto + '$ 2.500,00."}\n\nevent: fin\ndata: {"texto":"Hay $ 2.500,00.","rechazada":false}\n\n';
    const p2 = parsearEventosSSE(chunk2);
    expect(p2.eventos).toEqual([
      { evento: "delta", datos: { texto: "Hay $ 2.500,00." } },
      { evento: "fin", datos: { texto: "Hay $ 2.500,00.", rechazada: false } },
    ]);
    expect(p2.resto).toBe("");
  });

  it("ignora tramas sin data válida sin romper el stream", () => {
    const p = parsearEventosSSE("event: delta\ndata: {roto\n\nevent: delta\ndata: {\"texto\":\"ok\"}\n\n");
    expect(p.eventos).toEqual([{ evento: "delta", datos: { texto: "ok" } }]);
    expect(p.resto).toBe("");
  });
});
