import { leerVarEntorno } from "../../lib/env.js";

export interface MensajeLLM {
  readonly rol: "sistema" | "usuario" | "herramienta";
  readonly contenido: string;
}

export interface ResultadoLLM {
  readonly texto: string;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
}

export interface OpcionesCompletar {
  readonly sistema?: string | undefined;
  readonly maxTokens?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface ProveedorLLM {
  readonly proveedor?: string | undefined;
  readonly modelo?: string | undefined;
  completar(mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar): Promise<ResultadoLLM>;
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

type RolOpenAI = "system" | "user" | "assistant";

interface MensajeOpenAI {
  readonly role: RolOpenAI;
  readonly content: string;
}

interface CuerpoRespuestaOpenAI {
  readonly choices?: readonly { readonly message?: { readonly content?: unknown } | undefined }[] | undefined;
  readonly usage?:
    | { readonly prompt_tokens?: number | undefined; readonly completion_tokens?: number | undefined }
    | undefined;
}

function rol_openai(rol: MensajeLLM["rol"]): RolOpenAI {
  if (rol === "sistema") return "system";
  if (rol === "usuario") return "user";
  return "assistant";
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

  async completar(mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar): Promise<ResultadoLLM> {
    const lista: MensajeOpenAI[] = [];
    if (opciones?.sistema) lista.push({ role: "system", content: opciones.sistema });
    for (const m of mensajes) lista.push({ role: rol_openai(m.rol), content: m.contenido });

    const maxTokens = opciones?.maxTokens ?? MAX_TOKENS_POR_DEFECTO;
    const timeoutMs = opciones?.timeoutMs ?? this.timeoutMs;

    return ejecutarConTimeoutLLM(
      async (signal) => {
        const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
          body: JSON.stringify({
            model: this.modelo,
            messages: lista,
            max_tokens: maxTokens,
          }),
          signal,
        });
        if (!res.ok) throw new Error(`llm_openai: ${res.status} ${await res.text()}`);

        const json: CuerpoRespuestaOpenAI = JSON.parse(await res.text());
        const contenido = json.choices?.[0]?.message?.content;
        if (typeof contenido !== "string") throw new Error("llm_openai: respuesta sin contenido");
        return {
          texto: contenido,
          tokensEntrada: json.usage?.prompt_tokens ?? 0,
          tokensSalida: json.usage?.completion_tokens ?? 0,
        };
      },
      { timeoutMs, signal: opciones?.signal },
    );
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

export class ProveedorLLMFake implements ProveedorLLM {
  readonly proveedor = "fake";
  readonly modelo = "fake";
  llamadas = 0;
  constructor(private readonly fijo?: { texto: string }) {}

  async completar(mensajes: readonly MensajeLLM[]): Promise<ResultadoLLM> {
    this.llamadas += 1;
    const entrada = mensajes.map((m) => m.contenido).join("\n");
    const texto = this.fijo?.texto ?? `FAKE ${entrada}`;
    return { texto, tokensEntrada: contarTokens(entrada), tokensSalida: contarTokens(texto) };
  }
}
