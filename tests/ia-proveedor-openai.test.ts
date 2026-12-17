import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ErrorProveedorLLMTimeout,
  MAX_TOKENS_POR_DEFECTO,
  ProveedorLLMFake,
  ProveedorLLMOpenAICompat,
  TIMEOUT_LLM_MS,
  crear_proveedor_llm_desde_env,
} from "../src/modules/ia/proveedor.js";

interface Captura {
  url: string | undefined;
  method: string | undefined;
  authorization: string | undefined;
  body: unknown;
}

function capturar(responder: () => Response): { fetchFalso: typeof fetch; capturado: Captura } {
  const capturado: Captura = { url: undefined, method: undefined, authorization: undefined, body: undefined };
  const fetchFalso: typeof fetch = async (input, init) => {
    capturado.url = String(input);
    capturado.method = init?.method;
    capturado.authorization = new Headers(init?.headers).get("authorization") ?? undefined;
    capturado.body = JSON.parse(String(init?.body));
    return responder();
  };
  return { fetchFalso, capturado };
}

describe("ProveedorLLMOpenAICompat", () => {
  it("arma el request a chat/completions y devuelve texto y tokens", async () => {
    const { fetchFalso, capturado } = capturar(
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "hola" } }],
            usage: { prompt_tokens: 7, completion_tokens: 3 },
          }),
          { status: 200 },
        ),
    );
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    const resultado = await proveedor.completar([
      { rol: "sistema", contenido: "sos un asistente" },
      { rol: "usuario", contenido: "cuánto vendí hoy" },
      { rol: "herramienta", contenido: "total 100" },
    ]);

    expect(capturado.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(capturado.method).toBe("POST");
    expect(capturado.authorization).toBe("Bearer test-key");
    expect(capturado.body).toEqual({
      model: "llama-3.3-70b-versatile",
      messages: [
        { role: "system", content: "sos un asistente" },
        { role: "user", content: "cuánto vendí hoy" },
        { role: "assistant", content: "total 100" },
      ],
      max_tokens: MAX_TOKENS_POR_DEFECTO,
    });
    expect(proveedor.proveedor).toBe("groq");
    expect(proveedor.modelo).toBe("llama-3.3-70b-versatile");
    expect(resultado).toEqual({ texto: "hola", tokensEntrada: 7, tokensSalida: 3 });
  });

  it("antepone el system y manda max_tokens cuando se piden", async () => {
    const { fetchFalso, capturado } = capturar(
      () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }),
    );
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    await proveedor.completar([{ rol: "usuario", contenido: "hola" }], { sistema: "se breve", maxTokens: 42 });

    expect(capturado.body).toMatchObject({
      messages: [
        { role: "system", content: "se breve" },
        { role: "user", content: "hola" },
      ],
      max_tokens: 42,
    });
  });

  it("lanza cuando la respuesta no es ok", async () => {
    const { fetchFalso } = capturar(() => new Response("rate limited", { status: 429 }));
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    await expect(proveedor.completar([{ rol: "usuario", contenido: "hola" }])).rejects.toThrow(/429/);
  });

  it("lanza cuando la respuesta no trae contenido", async () => {
    const { fetchFalso } = capturar(() => new Response(JSON.stringify({ choices: [{}] }), { status: 200 }));
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    await expect(proveedor.completar([{ rol: "usuario", contenido: "hola" }])).rejects.toThrow();
  });

  it("envía tools en formato OpenAI y parsea tool_calls aunque content sea null", async () => {
    const { fetchFalso, capturado } = capturar(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: { name: "stock_bajo", arguments: '{"limite":5}' },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 12, completion_tokens: 8 },
          }),
          { status: 200 },
        ),
    );
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    const resultado = await proveedor.completar(
      [{ rol: "usuario", contenido: "mostrame 5 productos con stock bajo" }],
      {
        herramientas: [
          {
            nombre: "stock_bajo",
            descripcion: "Productos con stock bajo el mínimo",
            parametros: {
              type: "object",
              properties: { limite: { type: "integer", minimum: 1, maximum: 50 } },
            },
          },
        ],
      },
    );

    expect(capturado.body).toMatchObject({
      tool_choice: "auto",
      tools: [
        {
          type: "function",
          function: {
            name: "stock_bajo",
            description: "Productos con stock bajo el mínimo",
            parameters: {
              type: "object",
              properties: { limite: { type: "integer", minimum: 1, maximum: 50 } },
            },
          },
        },
      ],
    });
    expect(resultado).toEqual({
      texto: "",
      tokensEntrada: 12,
      tokensSalida: 8,
      llamadasHerramientas: [
        { id: "call_1", nombre: "stock_bajo", argumentos: { limite: 5 } },
      ],
    });
  });

  it("serializa mensajes asistente con tool_calls, respuestas role tool y tool_choice none", async () => {
    const { fetchFalso, capturado } = capturar(
      () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "Tenés 2 productos con stock bajo." } }],
            usage: { prompt_tokens: 20, completion_tokens: 6 },
          }),
          { status: 200 },
        ),
    );
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    const resultado = await proveedor.completar(
      [
        { rol: "usuario", contenido: "qué tiene stock bajo?" },
        {
          rol: "asistente",
          contenido: "",
          llamadasHerramientas: [{ id: "call_1", nombre: "stock_bajo", argumentos: { limite: 5 } }],
        },
        {
          rol: "herramienta",
          toolCallId: "call_1",
          nombreHerramienta: "stock_bajo",
          contenido: '[{"sku":"Y1","stock":2}]',
        },
      ],
      {
        herramientas: [
          {
            nombre: "stock_bajo",
            descripcion: "Stock bajo",
            parametros: { type: "object", properties: {} },
          },
        ],
        eleccionHerramienta: "ninguna",
      },
    );

    expect(capturado.body).toMatchObject({
      tool_choice: "none",
      messages: [
        { role: "user", content: "qué tiene stock bajo?" },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_1",
              type: "function",
              function: { name: "stock_bajo", arguments: '{"limite":5}' },
            },
          ],
        },
        {
          role: "tool",
          tool_call_id: "call_1",
          content: '[{"sku":"Y1","stock":2}]',
        },
      ],
    });
    expect(resultado.texto).toBe("Tenés 2 productos con stock bajo.");
  });

  it("preserva string crudo si arguments de tool_call no es JSON válido para que Zod lo rechace", async () => {
    const { fetchFalso } = capturar(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    { id: "call_bad", type: "function", function: { name: "stock_bajo", arguments: "{roto" } },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
    );
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    const resultado = await proveedor.completar([{ rol: "usuario", contenido: "stock" }]);
    expect(resultado.llamadasHerramientas).toEqual([
      { id: "call_bad", nombre: "stock_bajo", argumentos: "{roto" },
    ]);
  });

  it("aborta con ErrorProveedorLLMTimeout si el proveedor supera los 15 segundos", async () => {
    vi.useFakeTimers();
    const fetchColgado: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });

    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchColgado,
    });

    const promesa = proveedor.completar([{ rol: "usuario", contenido: "hola" }]);
    const expectativa = expect(promesa).rejects.toBeInstanceOf(ErrorProveedorLLMTimeout);
    await vi.advanceTimersByTimeAsync(TIMEOUT_LLM_MS);
    await expectativa;
    expect(TIMEOUT_LLM_MS).toBe(15_000);
    vi.useRealTimers();
  });

  it("completarStream parsea deltas de texto, tool_calls acumulados y usage", async () => {
    const encoder = new TextEncoder();
    const sseTexto = [
      'data: {"choices":[{"delta":{"content":"Hola "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"mundo"}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":4}}\n\n',
      "data: [DONE]\n\n",
    ].join("");
    const { fetchFalso, capturado } = capturar(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(sseTexto.slice(0, 25)));
              controller.enqueue(encoder.encode(sseTexto.slice(25)));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    );
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    const eventos = [];
    for await (const ev of proveedor.completarStream([{ rol: "usuario", contenido: "hola" }])) {
      eventos.push(ev);
    }

    expect(capturado.body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(eventos).toEqual([
      { tipo: "texto", delta: "Hola " },
      { tipo: "texto", delta: "mundo" },
      { tipo: "resultado", resultado: { texto: "Hola mundo", tokensEntrada: 11, tokensSalida: 4 } },
    ]);
  });

  it("completarStream acumula tool_calls fragmentados por índice", async () => {
    const encoder = new TextEncoder();
    const sseTools = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"caja_","arguments":""}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"dia","arguments":"{\\"dia\\":\\"2026"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"-12-17\\"}"}}]}}]}\n\n',
      "data: [DONE]\n\n",
    ].join("");
    const { fetchFalso } = capturar(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(sseTools));
              controller.close();
            },
          }),
          { status: 200 },
        ),
    );
    const proveedor = new ProveedorLLMOpenAICompat({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: "test-key",
      modelo: "llama-3.3-70b-versatile",
      fetch: fetchFalso,
    });

    const eventos = [];
    for await (const ev of proveedor.completarStream([{ rol: "usuario", contenido: "caja" }])) {
      eventos.push(ev);
    }

    expect(eventos).toEqual([
      {
        tipo: "resultado",
        resultado: {
          texto: "",
          tokensEntrada: 0,
          tokensSalida: 0,
          llamadasHerramientas: [{ id: "c1", nombre: "caja_dia", argumentos: { dia: "2026-12-17" } }],
        },
      },
    ]);
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("crear_proveedor_llm_desde_env", () => {
  it("sin clave devuelve el fake", () => {
    expect(crear_proveedor_llm_desde_env({ env: {} })).toBeInstanceOf(ProveedorLLMFake);
  });

  it("con clave usa el proveedor OpenAI-compatible y el fetch inyectado", async () => {
    const { fetchFalso, capturado } = capturar(
      () => new Response(JSON.stringify({ choices: [{ message: { content: "hola" } }] }), { status: 200 }),
    );
    const proveedor = crear_proveedor_llm_desde_env({
      env: { ASSISTANT_LLM_KEY: "k" } as NodeJS.ProcessEnv,
      fetch: fetchFalso,
    });

    expect(proveedor).not.toBeInstanceOf(ProveedorLLMFake);
    const resultado = await proveedor.completar([{ rol: "usuario", contenido: "hola" }]);

    expect(capturado.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(capturado.body).toMatchObject({ model: "llama-3.3-70b-versatile" });
    expect(resultado.texto).toBe("hola");
  });
});
