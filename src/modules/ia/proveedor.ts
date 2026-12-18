import { leerVarEntorno } from "../../lib/env.js";

export interface DefinicionHerramientaLLM {
  readonly nombre: string;
  readonly descripcion: string;
  readonly parametros: Record<string, unknown>;
}

export interface LlamadaHerramientaLLM {
  readonly id: string;
  readonly nombre: string;
  readonly argumentos: unknown;
}

export interface MensajeLLM {
  readonly rol: "sistema" | "usuario" | "asistente" | "herramienta";
  readonly contenido: string;
  readonly llamadasHerramientas?: readonly LlamadaHerramientaLLM[] | undefined;
  readonly toolCallId?: string | undefined;
  readonly nombreHerramienta?: string | undefined;
}

export interface ResultadoLLM {
  readonly texto: string;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly llamadasHerramientas?: readonly LlamadaHerramientaLLM[] | undefined;
}

export type EventoStreamLLM =
  | { readonly tipo: "texto"; readonly delta: string }
  | { readonly tipo: "resultado"; readonly resultado: ResultadoLLM };

export interface OpcionesCompletar {
  readonly sistema?: string | undefined;
  readonly maxTokens?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly herramientas?: readonly DefinicionHerramientaLLM[] | undefined;
  readonly eleccionHerramienta?: "auto" | "ninguna" | undefined;
}

export interface ProveedorLLM {
  readonly proveedor?: string | undefined;
  readonly modelo?: string | undefined;
  completar(mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar): Promise<ResultadoLLM>;
  completarStream?(
    mensajes: readonly MensajeLLM[],
    opciones?: OpcionesCompletar,
  ): AsyncIterable<EventoStreamLLM>;
}

export const CLAVE_LLM_ASISTENTE = "ASSISTANT_LLM_KEY";
export const BASE_URL_LLM_ASISTENTE = "ASSISTANT_LLM_BASE_URL";
export const MODELO_LLM_ASISTENTE = "ASSISTANT_LLM_MODEL";
export const BASE_URL_LLM_POR_DEFECTO = "https://api.groq.com/openai/v1";
export const MODELO_LLM_POR_DEFECTO = "llama-3.3-70b-versatile";
export const MAX_TOKENS_POR_DEFECTO = 600;
export const TIMEOUT_LLM_MS = 15_000;

export class ErrorProveedorLLMTimeout extends Error {
  readonly codigo = "timeout_proveedor" as const;

  constructor(ms: number) {
    super(`El proveedor LLM superó el límite de ${ms} ms`);
    this.name = "ErrorProveedorLLMTimeout";
  }
}

export async function ejecutarConTimeoutLLM<T>(
  tarea: (signal: AbortSignal) => Promise<T>,
  opts: { readonly timeoutMs?: number | undefined; readonly signal?: AbortSignal | undefined } = {},
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_LLM_MS;
  const controller = new AbortController();
  let abortadoPorTimeout = false;

  const alAbortarExterno = () => controller.abort(opts.signal?.reason);
  if (opts.signal) {
    if (opts.signal.aborted) {
      alAbortarExterno();
    } else {
      opts.signal.addEventListener("abort", alAbortarExterno, { once: true });
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const promesaTarea = tarea(controller.signal);
  // Evita unhandledRejection si la promesa rechaza después de vencer el timeout.
  promesaTarea.catch((err) => {
    if (abortadoPorTimeout) console.warn("[ia/proveedor] error tardío tras timeout", err);
  });

  const promesaTimeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      abortadoPorTimeout = true;
      controller.abort();
      reject(new ErrorProveedorLLMTimeout(timeoutMs));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promesaTarea, promesaTimeout]);
  } catch (err) {
    if (abortadoPorTimeout) {
      throw new ErrorProveedorLLMTimeout(timeoutMs);
    }
    throw err;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    opts.signal?.removeEventListener("abort", alAbortarExterno);
  }
}

function inferirNombreProveedor(baseUrl: string): string {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (host.includes("groq.com")) return "groq";
    if (host.includes("openai.com")) return "openai";
    if (host.includes("anthropic.com")) return "anthropic";
    if (host.includes("googleapis.com")) return "google";
    return host || "openai-compat";
  } catch {
    return "openai-compat";
  }
}

function contarTokens(texto: string): number {
  const n = texto.split(/\s+/).filter(Boolean).length;
  return Math.max(1, n);
}

type RolOpenAI = "system" | "user" | "assistant" | "tool";

interface ToolCallOpenAI {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
}

interface MensajeOpenAI {
  readonly role: RolOpenAI;
  readonly content: string | null;
  readonly tool_calls?: readonly ToolCallOpenAI[] | undefined;
  readonly tool_call_id?: string | undefined;
}

interface ToolCallRespuestaOpenAI {
  readonly id?: unknown;
  readonly type?: unknown;
  readonly function?: { readonly name?: unknown; readonly arguments?: unknown } | undefined;
}

interface CuerpoRespuestaOpenAI {
  readonly choices?:
    | readonly {
        readonly message?: {
          readonly content?: unknown;
          readonly tool_calls?: readonly ToolCallRespuestaOpenAI[] | undefined;
        } | undefined;
      }[]
    | undefined;
  readonly usage?:
    | { readonly prompt_tokens?: number | undefined; readonly completion_tokens?: number | undefined }
    | undefined;
}

interface DeltaToolCallStreamOpenAI {
  readonly index?: unknown;
  readonly id?: unknown;
  readonly function?: { readonly name?: unknown; readonly arguments?: unknown } | undefined;
}

interface ChunkStreamOpenAI {
  readonly choices?:
    | readonly {
        readonly delta?: {
          readonly content?: unknown;
          readonly tool_calls?: readonly DeltaToolCallStreamOpenAI[] | undefined;
        } | undefined;
      }[]
    | undefined;
  readonly usage?:
    | { readonly prompt_tokens?: number | undefined; readonly completion_tokens?: number | undefined }
    | undefined;
}

const ROL_OPENAI: Record<MensajeLLM["rol"], RolOpenAI> = {
  sistema: "system",
  usuario: "user",
  asistente: "assistant",
  herramienta: "assistant",
};

function aMensajeOpenAI(m: MensajeLLM): MensajeOpenAI {
  if (m.rol === "herramienta" && m.toolCallId) {
    return { role: "tool", tool_call_id: m.toolCallId, content: m.contenido };
  }
  if (m.rol === "asistente" && m.llamadasHerramientas && m.llamadasHerramientas.length > 0) {
    return {
      role: "assistant",
      content: m.contenido.length > 0 ? m.contenido : null,
      tool_calls: m.llamadasHerramientas.map((tc) => ({
        id: tc.id,
        type: "function",
        function: {
          name: tc.nombre,
          arguments: typeof tc.argumentos === "string" ? tc.argumentos : JSON.stringify(tc.argumentos ?? {}),
        },
      })),
    };
  }
  return { role: ROL_OPENAI[m.rol], content: m.contenido };
}

function parsearArgumentosTool(raw: unknown): unknown {
  if (typeof raw !== "string") return raw ?? {};
  const trimmed = raw.trim();
  if (trimmed === "") return {};
  try {
    return JSON.parse(trimmed);
  } catch (err) {
    console.warn("[ia/proveedor] argumentos tool_call inválidos", err);
    return raw;
  }
}

function extraerLlamadasHerramientas(
  rawCalls: readonly ToolCallRespuestaOpenAI[] | undefined,
): LlamadaHerramientaLLM[] {
  if (!Array.isArray(rawCalls) || rawCalls.length === 0) return [];
  const llamadas: LlamadaHerramientaLLM[] = [];
  for (let i = 0; i < rawCalls.length; i++) {
    const tc = rawCalls[i];
    const nombre = tc?.function?.name;
    if (typeof nombre !== "string" || nombre.trim() === "") continue;
    const id = typeof tc?.id === "string" && tc.id !== "" ? tc.id : `call_${i + 1}`;
    llamadas.push({
      id,
      nombre: nombre.trim(),
      argumentos: parsearArgumentosTool(tc?.function?.arguments),
    });
  }
  return llamadas;
}

export class ProveedorLLMOpenAICompat implements ProveedorLLM {
  readonly proveedor: string;
  readonly modelo: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: {
    baseUrl: string;
    apiKey: string;
    modelo: string;
    proveedor?: string;
    timeoutMs?: number;
    fetch?: typeof fetch;
  }) {
    this.baseUrl = opts.baseUrl;
    this.apiKey = opts.apiKey;
    this.modelo = opts.modelo;
    this.proveedor = opts.proveedor ?? inferirNombreProveedor(opts.baseUrl);
    this.timeoutMs = opts.timeoutMs ?? TIMEOUT_LLM_MS;
    this.fetchFn = opts.fetch ?? fetch;
  }

  private construirBody(
    mensajes: readonly MensajeLLM[],
    opciones: OpcionesCompletar | undefined,
    stream: boolean,
  ): Record<string, unknown> {
    const lista: MensajeOpenAI[] = [];
    if (opciones?.sistema) lista.push({ role: "system", content: opciones.sistema });
    for (const m of mensajes) lista.push(aMensajeOpenAI(m));

    const maxTokens = opciones?.maxTokens ?? MAX_TOKENS_POR_DEFECTO;
    const tieneHerramientas = Boolean(opciones?.herramientas && opciones.herramientas.length > 0);
    const bodyPayload: Record<string, unknown> = {
      model: this.modelo,
      messages: lista,
      max_tokens: maxTokens,
    };
    if (stream) {
      bodyPayload["stream"] = true;
      bodyPayload["stream_options"] = { include_usage: true };
    }
    if (tieneHerramientas && opciones?.herramientas) {
      bodyPayload["tools"] = opciones.herramientas.map((h) => ({
        type: "function",
        function: {
          name: h.nombre,
          description: h.descripcion,
          parameters: h.parametros,
        },
      }));
      bodyPayload["tool_choice"] = opciones.eleccionHerramienta === "ninguna" ? "none" : "auto";
    }
    return bodyPayload;
  }

  async completar(mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar): Promise<ResultadoLLM> {
    const timeoutMs = opciones?.timeoutMs ?? this.timeoutMs;
    const bodyPayload = this.construirBody(mensajes, opciones, false);

    return ejecutarConTimeoutLLM(
      async (signal) => {
        const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
          body: JSON.stringify(bodyPayload),
          signal,
        });
        if (!res.ok) throw new Error(`llm_openai: ${res.status} ${await res.text()}`);

        const json: CuerpoRespuestaOpenAI = JSON.parse(await res.text());
        const mensaje = json.choices?.[0]?.message;
        const contenido = mensaje?.content;
        const llamadasHerramientas = extraerLlamadasHerramientas(mensaje?.tool_calls);
        if (typeof contenido !== "string" && llamadasHerramientas.length === 0) {
          throw new Error("llm_openai: respuesta sin contenido");
        }
        return {
          texto: typeof contenido === "string" ? contenido : "",
          tokensEntrada: json.usage?.prompt_tokens ?? 0,
          tokensSalida: json.usage?.completion_tokens ?? 0,
          ...(llamadasHerramientas.length > 0 ? { llamadasHerramientas } : {}),
        };
      },
      { timeoutMs, signal: opciones?.signal },
    );
  }

  async *completarStream(
    mensajes: readonly MensajeLLM[],
    opciones?: OpcionesCompletar,
  ): AsyncIterable<EventoStreamLLM> {
    const timeoutMs = opciones?.timeoutMs ?? this.timeoutMs;
    const bodyPayload = this.construirBody(mensajes, opciones, true);
    const controller = new AbortController();
    let abortadoPorTimeout = false;

    const alAbortarExterno = () => controller.abort(opciones?.signal?.reason);
    if (opciones?.signal) {
      if (opciones.signal.aborted) {
        alAbortarExterno();
      } else {
        opciones.signal.addEventListener("abort", alAbortarExterno, { once: true });
      }
    }

    const timer = setTimeout(() => {
      abortadoPorTimeout = true;
      controller.abort();
    }, timeoutMs);

    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`llm_openai: ${res.status} ${await res.text()}`);
      if (!res.body) throw new Error("llm_openai: respuesta sin cuerpo");

      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let texto = "";
      let tokensEntrada = 0;
      let tokensSalida = 0;
      const toolCallsAcum = new Map<number, { id: string; nombre: string; argumentos: string }>();

      const procesarLinea = (
        linea: string,
      ): { readonly done: true } | { readonly delta: string } | null => {
        const trimmed = linea.trim();
        if (!trimmed.startsWith("data:")) return null;
        const payload = trimmed.slice(5).trim();
        if (payload === "") return null;
        if (payload === "[DONE]") return { done: true };
        const chunk = JSON.parse(payload) as ChunkStreamOpenAI;
        if (chunk.usage) {
          if (typeof chunk.usage.prompt_tokens === "number") tokensEntrada = chunk.usage.prompt_tokens;
          if (typeof chunk.usage.completion_tokens === "number") tokensSalida = chunk.usage.completion_tokens;
        }
        const delta = chunk.choices?.[0]?.delta;
        if (Array.isArray(delta?.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === "number" ? tc.index : 0;
            const prev = toolCallsAcum.get(idx) ?? { id: "", nombre: "", argumentos: "" };
            if (typeof tc.id === "string" && tc.id !== "") prev.id = tc.id;
            if (typeof tc.function?.name === "string") prev.nombre += tc.function.name;
            if (typeof tc.function?.arguments === "string") prev.argumentos += tc.function.arguments;
            toolCallsAcum.set(idx, prev);
          }
        }
        if (typeof delta?.content === "string" && delta.content.length > 0) {
          texto += delta.content;
          return { delta: delta.content };
        }
        return null;
      };

      let terminado = false;
      while (!terminado) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lineas = buffer.split(/\r?\n/);
        buffer = lineas.pop() ?? "";
        for (const linea of lineas) {
          const out = procesarLinea(linea);
          if (!out) continue;
          if ("done" in out) {
            terminado = true;
            break;
          }
          yield { tipo: "texto", delta: out.delta };
        }
      }
      if (!terminado && buffer.trim() !== "") {
        const out = procesarLinea(buffer);
        if (out && "delta" in out) {
          yield { tipo: "texto", delta: out.delta };
        }
      }

      const rawCalls: ToolCallRespuestaOpenAI[] = [...toolCallsAcum.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, tc]) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.nombre, arguments: tc.argumentos },
        }));
      const llamadasHerramientas = extraerLlamadasHerramientas(rawCalls);
      if (texto === "" && llamadasHerramientas.length === 0) {
        throw new Error("llm_openai: respuesta sin contenido");
      }
      yield {
        tipo: "resultado",
        resultado: {
          texto,
          tokensEntrada,
          tokensSalida,
          ...(llamadasHerramientas.length > 0 ? { llamadasHerramientas } : {}),
        },
      };
    } catch (err) {
      if (abortadoPorTimeout) {
        throw new ErrorProveedorLLMTimeout(timeoutMs);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      opciones?.signal?.removeEventListener("abort", alAbortarExterno);
      if (reader) {
        reader.cancel().catch((err) => {
          console.warn("[ia/proveedor] error al cerrar stream", err);
        });
      }
    }
  }
}

export function crear_proveedor_llm_desde_env(
  opts: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {},
): ProveedorLLM {
  const env = opts.env ?? process.env;
  if (env.CONTROL_APP_DEV === "1") return new ProveedorLLMFake();
  const clave = leerVarEntorno(CLAVE_LLM_ASISTENTE, env);
  if (!clave) return new ProveedorLLMFake();
  return new ProveedorLLMOpenAICompat({
    baseUrl: leerVarEntorno(BASE_URL_LLM_ASISTENTE, env) || BASE_URL_LLM_POR_DEFECTO,
    apiKey: clave,
    modelo: leerVarEntorno(MODELO_LLM_ASISTENTE, env) || MODELO_LLM_POR_DEFECTO,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}

const PALABRAS_FAKE_HERRAMIENTA: ReadonlyArray<readonly [RegExp, string]> = [
  [/caja/, "caja_dia"],
  [/vend[a-z]*\s+m[aá]s|top/, "top_productos"],
  [/compar[a-z]* ventas|ventas.*vs|mes.*anterior|semana.*pasada/, "comparar_ventas"],
  [/proveedor|compra|mercader/, "compras_proveedores"],
  [/servicio|luz|gas|agua|internet|gasto/, "servicios_gastos"],
  [/vend[ií]|ventas|facturaci/, "ventas_periodo"],
  [/stock|reponer/, "stock_bajo"],
  [/debe|deudor|fiado/, "deudores"],
  [/vencer|vencimiento/, "por_vencer"],
  [/margen|costo/, "margen_producto"],
  [/rota|estancado/, "rotacion_lenta"],
];

export class ProveedorLLMFake implements ProveedorLLM {
  readonly proveedor = "fake";
  readonly modelo = "fake";
  llamadas = 0;
  constructor(private readonly fijo?: { texto: string }) {}

  async completar(mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar): Promise<ResultadoLLM> {
    this.llamadas += 1;
    const entrada = mensajes.map((m) => m.contenido).join("\n");
    if (!this.fijo && opciones?.herramientas?.length && !mensajes.some((m) => m.rol === "herramienta")) {
      const pregunta = (mensajes.find((m) => m.rol === "usuario")?.contenido ?? "").toLowerCase();
      const disponibles = new Set(opciones.herramientas.map((h) => h.nombre));
      const match = PALABRAS_FAKE_HERRAMIENTA.find(([re, nombre]) => disponibles.has(nombre) && re.test(pregunta));
      if (match) {
        return {
          texto: "",
          tokensEntrada: contarTokens(entrada),
          tokensSalida: 1,
          llamadasHerramientas: [{ id: `fake_${this.llamadas}`, nombre: match[1], argumentos: {} }],
        };
      }
    }
    const texto = this.fijo?.texto ?? `FAKE ${entrada}`;
    return { texto, tokensEntrada: contarTokens(entrada), tokensSalida: contarTokens(texto) };
  }

  async *completarStream(
    mensajes: readonly MensajeLLM[],
    opciones?: OpcionesCompletar,
  ): AsyncIterable<EventoStreamLLM> {
    const res = await this.completar(mensajes, opciones);
    if (res.texto.length > 0 && (!res.llamadasHerramientas || res.llamadasHerramientas.length === 0)) {
      const partes = res.texto.match(/\S+\s*/g) ?? [res.texto];
      for (const parte of partes) {
        yield { tipo: "texto", delta: parte };
      }
    }
    yield { tipo: "resultado", resultado: res };
  }
}
