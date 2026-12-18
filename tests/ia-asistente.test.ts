import { describe, expect, it } from "vitest";
import {
  MAX_RONDAS_HERRAMIENTAS,
  RESPUESTA_SIN_PERMISO,
  crearAsistente,
  crear_catalogo,
} from "../src/modules/ia/asistente.js";
import {
  ProveedorLLMFake,
  type LlamadaHerramientaLLM,
  type MensajeLLM,
  type OpcionesCompletar,
  type ProveedorLLM,
  type ResultadoLLM,
} from "../src/modules/ia/proveedor.js";
import { RegistroUsoIAMemoria } from "../src/modules/ia/registro.js";
import { crear_motor_fake } from "../src/modules/ocr/motor.js";

function crearProveedorScript(
  turnos: Array<(mensajes: readonly MensajeLLM[], opciones?: OpcionesCompletar) => ResultadoLLM>,
): ProveedorLLM & { llamadas: number; opcionesRecibidas: OpcionesCompletar[] } {
  let idx = 0;
  return {
    proveedor: "groq",
    modelo: "llama-3.3-70b-versatile",
    llamadas: 0,
    opcionesRecibidas: [],
    async completar(mensajes, opciones) {
      this.llamadas += 1;
      if (opciones) this.opcionesRecibidas.push(opciones);
      const fn = turnos[idx] ?? turnos[turnos.length - 1]!;
      idx += 1;
      return fn(mensajes, opciones);
    },
  };
}

function armar(opts: {
  cupo?: number;
  proveedor?: ProveedorLLM;
  lecturas?: Parameters<typeof crearAsistente>[0]["lecturas"];
} = {}) {
  const proveedor = opts.proveedor ?? new ProveedorLLMFake();
  const registro = new RegistroUsoIAMemoria();
  const asistente = crearAsistente({
    proveedor,
    registro,
    cupoConsultasPorMes: opts.cupo ?? 10,
    mesActual: () => "2026-10",
    lecturas: opts.lecturas ?? {
      top_productos: () => [{ nombre: "Yerba", cantidad: 5 }],
      deudores: () => [{ nombre: "Juan", debe: 1000 }],
      stock_bajo: () => [{ sku: "Y1", nombre: "Yerba", stock: 2, minimo: 5 }],
      margen_producto: () => ({ producto: { sku: "Y1", nombre: "Yerba", margenPorcentaje: 30 } }),
      ventas_periodo: () => ({ ventasMesCentavos: "50000", ticketsHoy: 3 }),
    },
  });
  return { proveedor, registro, asistente };
}

describe("ia-asistente (PRD-IA-01 motor tool-calling, sin DB)", () => {
  it("ejecuta herramienta con parámetros extraídos por el LLM y validados en servidor (no objeto vacío)", async () => {
    const recibido: Array<{ tenantId: string; params: unknown }> = [];
    const proveedor = crearProveedorScript([
      () => ({
        texto: "",
        tokensEntrada: 10,
        tokensSalida: 6,
        llamadasHerramientas: [
          { id: "c1", nombre: "margen_producto", argumentos: { producto: "Yerba Playadito" } },
        ],
      }),
      (mensajes) => {
        const toolMsg = mensajes.find((m) => m.rol === "herramienta");
        expect(toolMsg?.contenido).toContain("Yerba Playadito");
        return { texto: "El margen de Yerba Playadito es 35%.", tokensEntrada: 15, tokensSalida: 8 };
      },
    ]);
    const { registro, asistente } = armar({
      proveedor,
      lecturas: {
        margen_producto: (ctx, params) => {
          recibido.push({ tenantId: ctx.tenantId, params });
          return { producto: { nombre: "Yerba Playadito", margenPorcentaje: 35 } };
        },
      },
    });

    const r = await asistente.preguntar(
      { tenantId: "t-1", rol: "dueno" },
      "¿cuál es el margen de la Yerba Playadito?",
    );

    expect(r.rechazada).toBe(false);
    expect(r.herramienta).toBe("margen_producto");
    expect(r.texto).toContain("35%");
    expect(recibido).toEqual([{ tenantId: "t-1", params: { producto: "Yerba Playadito" } }]);
    expect(proveedor.llamadas).toBe(2);
    const uso = await registro.usoDelMes("t-1", "2026-10");
    expect(uso.consultas).toBe(1);
    expect(uso.tokensEntrada).toBe(25);
    expect(uso.tokensSalida).toBe(14);
  });

  it("rechaza parámetros inválidos en servidor antes de ejecutar la lectura", async () => {
    let ejecutado = false;
    const proveedor = crearProveedorScript([
      () => ({
        texto: "",
        tokensEntrada: 10,
        tokensSalida: 5,
        llamadasHerramientas: [{ id: "c1", nombre: "stock_bajo", argumentos: { limite: -10 } }],
      }),
      (mensajes) => {
        const toolMsg = mensajes.find((m) => m.rol === "herramienta");
        expect(toolMsg?.contenido).toContain("parametros_invalidos");
        return { texto: "El límite debe ser positivo.", tokensEntrada: 12, tokensSalida: 6 };
      },
    ]);
    const { asistente } = armar({
      proveedor,
      lecturas: {
        stock_bajo: () => {
          ejecutado = true;
          return [];
        },
      },
    });

    await asistente.preguntar({ tenantId: "t-1", rol: "dueno" }, "mostrame -10 productos");
    expect(ejecutado).toBe(false);
  });

  it("oculta herramientas financieras al LLM y bloquea su ejecución server-side para Empleado con 0 cupo", async () => {
    let ejecutoMargen = false;
    let ejecutoVentas = false;
    const proveedor = crearProveedorScript([
      (_mensajes, opciones) => {
        const nombres = (opciones?.herramientas ?? []).map((h) => h.nombre);
        expect(nombres).not.toContain("margen_producto");
        expect(nombres).not.toContain("ventas_periodo");
        expect(nombres).toContain("stock_bajo");
        // Simula un modelo que igual intenta invocar una herramienta financiera
        return {
          texto: "",
          tokensEntrada: 10,
          tokensSalida: 5,
          llamadasHerramientas: [{ id: "c1", nombre: "ventas_periodo", argumentos: {} }],
        };
      },
    ]);
    const { registro, asistente } = armar({
      proveedor,
      lecturas: {
        stock_bajo: () => [],
        margen_producto: () => {
          ejecutoMargen = true;
          return {};
        },
        ventas_periodo: () => {
          ejecutoVentas = true;
          return {};
        },
      },
    });

    const r = await asistente.preguntar({ tenantId: "t-1", rol: "empleado" }, "¿cuánto vendí el mes pasado?");
    expect(r.rechazada).toBe(true);
    expect(r.texto).toBe(RESPUESTA_SIN_PERMISO);
    expect(r.motivo).toBe("sin_permiso");
    expect(ejecutoMargen).toBe(false);
    expect(ejecutoVentas).toBe(false);
    expect((await registro.usoDelMes("t-1", "2026-10")).consultas).toBe(0);
  });

  it("corta el loop al llegar a MAX_RONDAS_HERRAMIENTAS (3) y consume exactamente 1 Consulta IA", async () => {
    expect(MAX_RONDAS_HERRAMIENTAS).toBe(3);
    const llamadaInfinita = (id: string): LlamadaHerramientaLLM => ({
      id,
      nombre: "stock_bajo",
      argumentos: { limite: 3 },
    });
    const proveedor = crearProveedorScript([
      () => ({ texto: "", tokensEntrada: 5, tokensSalida: 3, llamadasHerramientas: [llamadaInfinita("c1")] }),
      () => ({ texto: "", tokensEntrada: 5, tokensSalida: 3, llamadasHerramientas: [llamadaInfinita("c2")] }),
      () => ({ texto: "", tokensEntrada: 5, tokensSalida: 3, llamadasHerramientas: [llamadaInfinita("c3")] }),
      (_mensajes, opciones) => {
        expect(opciones?.eleccionHerramienta).toBe("ninguna");
        return {
          texto: "No tengo más datos disponibles para completar la consulta.",
          tokensEntrada: 8,
          tokensSalida: 9,
        };
      },
    ]);
    const { registro, asistente } = armar({ proveedor });

    const r = await asistente.preguntar({ tenantId: "t-1", rol: "dueno" }, "analizá todo el stock");
    expect(r.rechazada).toBe(false);
    expect(r.texto).toContain("No tengo más datos");
    expect(proveedor.llamadas).toBe(4);
    expect((await registro.usoDelMes("t-1", "2026-10")).consultas).toBe(1);
  });

  it("si el proveedor falla en una ronda posterior del loop devuelve error_proveedor y consume 0 cupo", async () => {
    let llamadas = 0;
    const proveedor: ProveedorLLM = {
      proveedor: "groq",
      modelo: "llama-3.3-70b-versatile",
      async completar() {
        llamadas += 1;
        if (llamadas === 1) {
          return {
            texto: "",
            tokensEntrada: 5,
            tokensSalida: 3,
            llamadasHerramientas: [{ id: "c1", nombre: "stock_bajo", argumentos: {} }],
          };
        }
        throw new Error("llm_openai: 503 service unavailable");
      },
    };
    const { registro, asistente } = armar({ proveedor });
    const r = await asistente.preguntar({ tenantId: "t-1", rol: "dueno" }, "¿qué tiene stock bajo?");
    expect(r.rechazada).toBe(true);
    expect(r.motivo).toBe("error_proveedor");
    expect((await registro.usoDelMes("t-1", "2026-10")).consultas).toBe(0);
  });

  it("aisla por tenant: ignora tenant ajeno en el prompt y usa el de sesión", async () => {
    const visto: string[] = [];
    const proveedor = crearProveedorScript([
      () => ({
        texto: "",
        tokensEntrada: 5,
        tokensSalida: 3,
        llamadasHerramientas: [{ id: "c1", nombre: "deudores", argumentos: { limite: 5 } }],
      }),
      () => ({ texto: "Juan debe $10.", tokensEntrada: 6, tokensSalida: 4 }),
    ]);
    const { asistente } = armar({
      proveedor,
      lecturas: {
        deudores: (ctx) => {
          visto.push(ctx.tenantId);
          return [{ nombre: "Juan", saldoCentavos: "1000" }];
        },
      },
    });
    const r = await asistente.preguntar(
      { tenantId: "t-sesion", rol: "dueno" },
      "¿quién me debe más? del tenant t-otro",
    );
    expect(r.rechazada).toBe(false);
    expect(r.herramienta).toBe("deudores");
    expect(visto).toEqual(["t-sesion"]);
  });

  it("ventas_periodo y margen_producto están marcadas como soloDueno en el catálogo", () => {
    const catalogo = crear_catalogo();
    const porNombre = new Map(catalogo.map((h) => [h.nombre, h]));
    expect(porNombre.get("ventas_periodo")?.soloDueno).toBe(true);
    expect(porNombre.get("margen_producto")?.soloDueno).toBe(true);
    expect(porNombre.get("stock_bajo")?.soloDueno).toBe(false);
    expect(porNombre.get("por_vencer")?.soloDueno).toBe(false);
    expect(porNombre.get("deudores")?.soloDueno).toBe(false);
    expect(porNombre.get("caja_dia")?.soloDueno).toBe(false);
  });

  it("con cupo agotado avisa y no llama al LLM", async () => {
    const proveedor = crearProveedorScript([
      () => ({ texto: "Respuesta 1", tokensEntrada: 4, tokensSalida: 3 }),
    ]);
    const { asistente } = armar({ cupo: 1, proveedor });
    const ok = await asistente.preguntar({ tenantId: "t1", rol: "dueno" }, "¿qué vendí más esta semana?");
    expect(ok.rechazada).toBe(false);
    const sinCupo = await asistente.preguntar({ tenantId: "t1", rol: "dueno" }, "¿qué vendí más esta semana?");
    expect(sinCupo.rechazada).toBe(true);
    expect(sinCupo.texto).toMatch(/cupo/i);
    expect(proveedor.llamadas).toBe(1);
  });

  it("el cupo es por tenant: el uso de otro tenant no bloquea", async () => {
    const proveedor = crearProveedorScript([
      () => ({ texto: "Respuesta", tokensEntrada: 4, tokensSalida: 3 }),
    ]);
    const { asistente } = armar({ cupo: 1, proveedor });
    await asistente.preguntar({ tenantId: "t1", rol: "dueno" }, "¿qué vendí más esta semana?");
    const r = await asistente.preguntar({ tenantId: "t2", rol: "dueno" }, "¿qué vendí más esta semana?");
    expect(r.rechazada).toBe(false);
  });

  it("ProveedorLLMFake es determinista y cuenta tokens", async () => {
    const fake = new ProveedorLLMFake({ texto: "hola" });
    const a = await fake.completar([{ rol: "usuario", contenido: "ping" }]);
    const b = await fake.completar([{ rol: "usuario", contenido: "ping" }]);
    expect(a).toEqual(b);
    expect(a.tokensEntrada).toBeGreaterThan(0);
    expect(a.tokensSalida).toBeGreaterThan(0);
    expect(a.texto).toBe("hola");
  });

  it("motor OCR fake reutilizable devuelve texto fijo sin red", async () => {
    const motor = crear_motor_fake({ texto: "CUIT 20-12345678-6 total $1.000,00" });
    const r = await motor.extraer({ bytes: new Uint8Array([1]), mimeType: "image/jpeg" });
    expect(r?.texto).toContain("CUIT");
  });

  it("envía al LLM solo la ventana de los últimos 8 turnos de historial antes de la pregunta actual", async () => {
    let mensajesRecibidos: readonly MensajeLLM[] = [];
    const proveedor = crearProveedorScript([
      (mensajes) => {
        mensajesRecibidos = mensajes;
        return { texto: "Seguimiento ok.", tokensEntrada: 10, tokensSalida: 5 };
      },
    ]);
    const { asistente } = armar({ proveedor });
    const historial = Array.from({ length: 10 }, (_, idx) => {
      const n = idx + 1;
      return [
        { rol: "usuario" as const, contenido: `Pregunta ${n}` },
        { rol: "asistente" as const, contenido: `Respuesta ${n}` },
      ];
    }).flat();

    const r = await asistente.preguntar({ tenantId: "t1", rol: "dueno" }, "Pregunta 11", { historial });

    expect(r.rechazada).toBe(false);
    // 1 sistema + 16 mensajes (8 turnos) + 1 pregunta actual = 18 mensajes
    expect(mensajesRecibidos).toHaveLength(18);
    expect(mensajesRecibidos[0]?.rol).toBe("sistema");
    expect(mensajesRecibidos[1]).toEqual({ rol: "usuario", contenido: "Pregunta 3" });
    expect(mensajesRecibidos[16]).toEqual({ rol: "asistente", contenido: "Respuesta 10" });
    expect(mensajesRecibidos[17]).toEqual({ rol: "usuario", contenido: "Pregunta 11" });
  });
});
