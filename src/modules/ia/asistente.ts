import { z } from "zod";
import type { RolMensajeIA } from "../../db/schema-ia.js";
import { mesAR, parseFechaAR } from "../../lib/fecha-ar.js";
import { estimarCostoCentavos } from "./costos.js";
import {
  ErrorProveedorLLMTimeout,
  MAX_TOKENS_POR_DEFECTO,
  TIMEOUT_LLM_MS,
  ejecutarConTimeoutLLM,
  type DefinicionHerramientaLLM,
  type EventoStreamLLM,
  type MensajeLLM,
  type ProveedorLLM,
  type ResultadoLLM,
} from "./proveedor.js";
import type { RegistroUsoIA } from "./registro.js";

// Tope por defecto del asistente cuando el plan lo incluye sin cupo numérico.
// Fuente única: el medidor de /panel/plan (plan-panel.ts) lo importa para que
// el bloqueo y la vista nunca discrepen.
export const CUPO_ASISTENTE_POR_DEFECTO = 100;
export const MAX_TOKENS_WHATSAPP = 200;
export const MAX_TOKENS_TRIAL_PANEL = 400;
export const MAX_RONDAS_HERRAMIENTAS = 3;
export const MAX_TURNOS_HISTORIAL = 8;

export const NOMBRES_HERRAMIENTAS = [
  "top_productos",
  "ventas_periodo",
  "comparar_ventas",
  "compras_proveedores",
  "servicios_gastos",
  "por_vencer",
  "deudores",
  "stock_bajo",
  "margen_producto",
  "recomendar_precio_producto",
  "caja_dia",
  "rotacion_lenta",
] as const;

export type NombreHerramienta = (typeof NOMBRES_HERRAMIENTAS)[number];

export const ETIQUETA_PROGRESO_HERRAMIENTA: Record<NombreHerramienta, string> = {
  top_productos: "Consultando los productos más vendidos...",
  ventas_periodo: "Consultando ventas del período...",
  comparar_ventas: "Comparando ventas entre períodos...",
  compras_proveedores: "Consultando compras y saldos con proveedores...",
  servicios_gastos: "Consultando facturas de servicios y gastos...",
  por_vencer: "Revisando productos próximos a vencer...",
  deudores: "Consultando deudores de fiado...",
  stock_bajo: "Revisando productos con stock bajo...",
  margen_producto: "Calculando margen y costo...",
  recomendar_precio_producto: "Calculando precio recomendado con los últimos 90 días...",
  caja_dia: "Consultando la caja del día...",
  rotacion_lenta: "Analizando productos con rotación lenta...",
};

export interface CtxHerramienta {
  readonly tenantId: string;
}

export type LecturaIA = (ctx: CtxHerramienta, params: unknown) => unknown | Promise<unknown>;

export interface HerramientaIA {
  readonly nombre: NombreHerramienta;
  readonly descripcion: string;
  readonly esquema: z.ZodType<unknown>;
  readonly soloDueno: boolean;
  readonly patrones: RegExp;
  // Sin lectura conectada no hay dato real que mandar al LLM (ADR-0044).
  readonly ejecutar: LecturaIA | null;
}

export type LecturasIA = {
  [K in NombreHerramienta]?: LecturaIA;
};

const SIN_TILDES = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const fechaIsoSchema = z
  .string()
  .refine((s) => parseFechaAR(s) !== null, "Fecha inválida (usar YYYY-MM-DD)");

export function crear_catalogo(lecturas: LecturasIA = {}): HerramientaIA[] {
  const hacer = (
    nombre: NombreHerramienta,
    descripcion: string,
    esquema: z.ZodType<unknown>,
    patrones: RegExp,
    soloDueno: boolean,
  ): HerramientaIA => ({
    nombre,
    descripcion,
    esquema,
    soloDueno,
    patrones,
    ejecutar: lecturas[nombre] ?? null,
  });
  return [
    hacer(
      "top_productos",
      "Productos más vendidos del período",
      z.object({
        limite: z.number().int().min(1).max(20).optional(),
        desde: fechaIsoSchema.optional(),
        hasta: fechaIsoSchema.optional(),
      }),
      /vend[a-z]*\s+m[aá]s|m[aá]s vendid|top \d|top productos|lo que m[aá]s se vende/,
      false,
    ),
    hacer(
      "comparar_ventas",
      "Comparar ventas netas entre dos períodos de fechas (solo dueño)",
      z.object({
        desdeA: fechaIsoSchema.optional(),
        hastaA: fechaIsoSchema.optional(),
        desdeB: fechaIsoSchema.optional(),
        hastaB: fechaIsoSchema.optional(),
        preset: z.enum(["semana_vs_anterior", "mes_vs_anterior", "hoy_vs_ayer"]).optional(),
      }),
      /compar[a-z]* ventas|ventas.*vs|este mes.*anterior|esta semana.*pasada|hoy.*ayer/,
      true,
    ),
    hacer(
      "compras_proveedores",
      "Consultar compras recientes, totales por proveedor y saldos o facturas pendientes (solo dueño)",
      z.object({
        desde: fechaIsoSchema.optional(),
        hasta: fechaIsoSchema.optional(),
        proveedor: z.string().trim().min(1).max(80).optional(),
        limite: z.number().int().min(1).max(20).optional(),
      }),
      /compras? a proveedor|proveedores?|cu[aá]nto (?:le )?compr|facturas? de proveedor|saldo con proveedor|mercader[ií]a comprada/,
      true,
    ),
    hacer(
      "servicios_gastos",
      "Consultar facturas de servicios y gastos operativos, montos por período y próximos vencimientos (solo dueño)",
      z.object({
        desde: fechaIsoSchema.optional(),
        hasta: fechaIsoSchema.optional(),
        servicio: z.string().trim().min(1).max(60).optional(),
        proximosDias: z.number().int().min(1).max(90).optional(),
        limite: z.number().int().min(1).max(20).optional(),
      }),
      /(?:factura|gasto|vencimiento|boleta)s?\s+(?:de\s+)?servicios?|servicios?\s+(?:por vencer|pendientes?|vencidos?|pagados?|del mes)|cu[aá]nto\s+(?:pagu[eé]|gast[eé]|debo)\s+(?:de\s+|en\s+)?(?:luz|gas|agua|internet|tel[eé]fono|tasas|arca|servicios?)|facturas?\s+de\s+(?:luz|gas|agua|internet|tel[eé]fono|tasas|arca)|gastos?\s+(?:de|en)\s+(?:luz|gas|agua|internet|tel[eé]fono|servicios?)|pr[oó]ximos?\s+vencimientos?\s+de\s+servicios?/,
      true,
    ),
    hacer(
      "ventas_periodo",
      "Total vendido en un período (solo dueño)",
      z.object({ desde: fechaIsoSchema.optional(), hasta: fechaIsoSchema.optional() }),
      /cu[aá]nto vend|ventas? del|ventas? de |facturaci[oó]n|total vendido|vendido hoy|ventas hoy/,
      true,
    ),
    hacer(
      "por_vencer",
      "Lotes o productos próximos a vencer",
      z.object({ dias: z.number().int().min(1).max(90).optional() }),
      /por vencer|vencimiento|vencen|pr[oó]ximo a vencer|a punto de vencer/,
      false,
    ),
    hacer(
      "deudores",
      "Clientes con mayor deuda de fiado",
      z.object({ limite: z.number().int().min(1).max(20).optional() }),
      /debe|deben|deudor|fiado|cuenta corriente|quien me debe/,
      false,
    ),
    hacer(
      "stock_bajo",
      "Productos con stock bajo el mínimo o stock de un producto específico",
      z.object({
        limite: z.number().int().min(1).max(50).optional(),
        producto: z.string().trim().min(1).max(100).optional(),
      }),
      /stock bajo|poco stock|quedando poco|reponer|faltante|sin stock/,
      false,
    ),
    hacer(
      "margen_producto",
      "Margen y costo de un producto (solo dueño)",
      z.object({ producto: z.string().trim().min(1).max(100).optional() }),
      /margen|rentabilidad|cuanto me cuesta|costo|ganancia por producto/,
      true,
    ),
    hacer(
      "recomendar_precio_producto",
      "Precio sugerido de un producto según costos, tasas y gastos fijos de 90 días, con y sin retiro del dueño (solo dueño)",
      z.object({
        producto: z.string().trim().min(1).max(100),
        margenNetoObjetivoBp: z.number().int().min(0).max(5999).optional(),
      }),
      /precio\s+(?:me\s+)?recomend|recomendar\s+precio|precio\s+sugerid|a\s+cu[aá]nto\s+(?:vender|poner|cobrar)|cu[aá]nto\s+cobrar/,
      true,
    ),
    hacer(
      "caja_dia",
      "Estado de la caja del día",
      z.object({ dia: fechaIsoSchema.optional() }),
      /caja de hoy|caja del d[ií]a|cierre de caja|hay en caja|saldo de caja|estado de caja/,
      false,
    ),
    hacer(
      "rotacion_lenta",
      "Productos que casi no rotan",
      z.object({
        dias: z.number().int().min(7).max(365).optional(),
        limite: z.number().int().min(1).max(20).optional(),
      }),
      /rotaci[oó]n lenta|no se vende|no rota|quieto|estancado|poca rotaci[oó]n/,
      false,
    ),
  ];
}

export function detectar_intencion(pregunta: string, catalogo: readonly HerramientaIA[]): HerramientaIA | null {
  const t = ` ${SIN_TILDES(pregunta)} `;
  return catalogo.find((h) => h.patrones.test(t)) ?? null;
}

export const RESPUESTA_FUERA_CATALOGO =
  "Todavía no sé responder eso. Probá con una de las preguntas sugeridas." as const;
export const RESPUESTA_SIN_PERMISO = "No tenés permiso para ver esa información." as const;
export const RESPUESTA_SIN_CUPO = "Llegaste al cupo mensual de consultas del asistente. Se reinicia el mes que viene." as const;
export const RESPUESTA_TIMEOUT_PROVEEDOR =
  "El asistente tardó demasiado en responder. Probá de nuevo en unos segundos." as const;
export const RESPUESTA_ERROR_PROVEEDOR =
  "No pude conectarme con el asistente en este momento. Probá de nuevo en unos segundos." as const;

export function respuestaSinLectura(descripcion: string): string {
  const detalle = descripcion.length > 0 ? descripcion.charAt(0).toLowerCase() + descripcion.slice(1) : descripcion;
  return `Todavía no puedo leer ${detalle} desde el asistente.`;
}

export const RESPUESTA_SIN_DATOS =
  "No tengo datos disponibles para responder esa consulta." as const;

export interface SesionIA {
  readonly tenantId: string;
  readonly rol: "dueno" | "empleado";
}

export interface RespuestaAsistente {
  readonly rechazada: boolean;
  readonly texto: string;
  // DASH-S9: dato estructurado para que la ruta distinga cupo agotado sin
  // comparar el texto. WhatsApp lo ignora y sigue respondiendo el texto fijo.
  readonly motivo?: "sin_cupo" | "sin_permiso" | "timeout_proveedor" | "error_proveedor" | undefined;
  readonly herramienta?: NombreHerramienta | undefined;
  readonly datos?: unknown;
}

function aDefinicionLLM(herramienta: HerramientaIA): DefinicionHerramientaLLM {
  const schema = z.toJSONSchema(herramienta.esquema) as Record<string, unknown>;
  const { $schema: _omit, ...parametros } = schema;
  return {
    nombre: herramienta.nombre,
    descripcion: herramienta.descripcion,
    parametros,
  };
}

function construirPromptSistema(rol: SesionIA["rol"], canal: "panel" | "whatsapp"): string {
  const base = [
    "Sos el asistente de solo lectura de un comercio minorista en Argentina.",
    "Respondé en español rioplatense claro y conciso.",
    "Regla anti-alucinación estricta: usá ÚNICAMENTE los datos devueltos por las herramientas. Si una herramienta devuelve vacío, null, error, o no tenés el dato, declaralo explícitamente y NUNCA inventes cifras, precios, productos ni fechas.",
    "No podés modificar stock, precios, ventas ni clientes.",
  ];
  if (rol !== "dueno") {
    base.push(
      "Permisos: el usuario es Empleado. NO tiene permiso para ver ventas históricas, costos ni márgenes. Si pregunta por eso, respondé exactamente empezando con [SIN_PERMISO] sin inventar datos.",
    );
  }
  if (canal === "whatsapp") {
    base.push("Formato WhatsApp: texto plano muy breve (máximo 350 caracteres), sin tablas ni Markdown.");
  }
  return base.join(" ");
}

function esErrorTimeout(err: unknown): boolean {
  return err instanceof ErrorProveedorLLMTimeout || (err instanceof Error && err.name === "AbortError");
}

export interface MensajeHistorialIA {
  readonly rol: RolMensajeIA;
  readonly contenido: string;
}

export function ventanaUltimosTurnos<T extends MensajeHistorialIA>(
  mensajes: ReadonlyArray<T>,
  turnos = MAX_TURNOS_HISTORIAL,
): T[] {
  if (turnos <= 0) return [];
  const maxMensajes = turnos * 2;
  return mensajes.length <= maxMensajes ? [...mensajes] : mensajes.slice(-maxMensajes);
}

export interface OpcionesPreguntar {
  readonly historial?: readonly MensajeHistorialIA[] | undefined;
}

export type EventoAsistenteStream =
  | {
      readonly tipo: "herramienta";
      readonly herramienta: NombreHerramienta;
      readonly mensaje: string;
    }
  | { readonly tipo: "delta"; readonly texto: string }
  | { readonly tipo: "fin"; readonly respuesta: RespuestaAsistente };

export function crearAsistente(opts: {
  proveedor: ProveedorLLM;
  registro: RegistroUsoIA;
  lecturas?: LecturasIA;
  cupoConsultasPorMes?: number;
  mesActual?: () => string;
  proveedorNombre?: string;
  modeloNombre?: string;
  canal?: "panel" | "whatsapp";
  enPrueba?: boolean;
}): {
  catalogo: HerramientaIA[];
  preguntar(sesion: SesionIA, pregunta: string, opciones?: OpcionesPreguntar): Promise<RespuestaAsistente>;
  preguntarStream(
    sesion: SesionIA,
    pregunta: string,
    opciones?: OpcionesPreguntar,
  ): AsyncIterable<EventoAsistenteStream>;
} {
  const catalogo = crear_catalogo(opts.lecturas ?? {});
  const porNombre = new Map<string, HerramientaIA>(catalogo.map((h) => [h.nombre, h]));
  const cupo = opts.cupoConsultasPorMes ?? CUPO_ASISTENTE_POR_DEFECTO;
  const mesActual = opts.mesActual ?? (() => mesAR());
  const proveedorNombre = opts.proveedorNombre ?? opts.proveedor.proveedor;
  const modeloNombre = opts.modeloNombre ?? opts.proveedor.modelo;
  const canal = opts.canal ?? "panel";
  const enPrueba = opts.enPrueba === true;
  const maxTokensCanal =
    canal === "whatsapp" ? MAX_TOKENS_WHATSAPP : enPrueba ? MAX_TOKENS_TRIAL_PANEL : MAX_TOKENS_POR_DEFECTO;

  async function* ejecutar(
    sesion: SesionIA,
    pregunta: string,
    opciones: OpcionesPreguntar | undefined,
    modoStream: boolean,
  ): AsyncGenerator<EventoAsistenteStream, RespuestaAsistente> {
    const mes = mesActual();
    const usoActual =
      enPrueba && opts.registro.usoTotal
        ? await opts.registro.usoTotal(sesion.tenantId)
        : await opts.registro.usoDelMes(sesion.tenantId, mes);
    if (usoActual.consultas >= cupo) {
      const resp: RespuestaAsistente = { rechazada: true, texto: RESPUESTA_SIN_CUPO, motivo: "sin_cupo" };
      yield { tipo: "fin", respuesta: resp };
      return resp;
    }

    const herramientasPermitidas = catalogo.filter(
      (h) => h.ejecutar !== null && !(h.soloDueno && sesion.rol !== "dueno"),
    );
    const definicionesLLM = herramientasPermitidas.map(aDefinicionLLM);
    const historialVentana = ventanaUltimosTurnos(opciones?.historial ?? []);
    const mensajes: MensajeLLM[] = [
      { rol: "sistema", contenido: construirPromptSistema(sesion.rol, canal) },
      ...historialVentana.map((m) => ({ rol: m.rol, contenido: m.contenido })),
      { rol: "usuario", contenido: pregunta },
    ];

    let tokensEntrada = 0;
    let tokensSalida = 0;
    let ultimaHerramienta: NombreHerramienta | undefined;
    let ultimosDatos: unknown;
    let textoFinal: string | undefined;

    const completarConTimeout = (
      eleccionHerramienta?: "auto" | "ninguna",
    ): Promise<ResultadoLLM> =>
      ejecutarConTimeoutLLM(
        (signal) =>
          opts.proveedor.completar(mensajes, {
            ...(definicionesLLM.length > 0 ? { herramientas: definicionesLLM } : {}),
            ...(eleccionHerramienta ? { eleccionHerramienta } : {}),
            maxTokens: maxTokensCanal,
            signal,
            timeoutMs: TIMEOUT_LLM_MS,
          }),
        { timeoutMs: TIMEOUT_LLM_MS },
      );

    async function* completarRonda(
      eleccionHerramienta?: "auto" | "ninguna",
    ): AsyncGenerator<EventoAsistenteStream, ResultadoLLM> {
      if (!modoStream) {
        return await completarConTimeout(eleccionHerramienta);
      }
      const opcionesRonda = {
        ...(definicionesLLM.length > 0 ? { herramientas: definicionesLLM } : {}),
        ...(eleccionHerramienta ? { eleccionHerramienta } : {}),
        maxTokens: maxTokensCanal,
        timeoutMs: TIMEOUT_LLM_MS,
      };
      const streamFn = opts.proveedor.completarStream?.bind(opts.proveedor);
      let resultado: ResultadoLLM | undefined;
      let bufferPermiso = "";
      let permisoLiberado = sesion.rol === "dueno";
      const MARCA = "[SIN_PERMISO]";

      const emitirDelta = function* (delta: string): Generator<EventoAsistenteStream> {
        if (permisoLiberado) {
          yield { tipo: "delta", texto: delta };
          return;
        }
        bufferPermiso += delta;
        const trimmed = bufferPermiso.trimStart();
        if (trimmed.length < MARCA.length && MARCA.startsWith(trimmed)) {
          return;
        }
        if (trimmed.startsWith(MARCA)) {
          return;
        }
        permisoLiberado = true;
        yield { tipo: "delta", texto: bufferPermiso };
        bufferPermiso = "";
      };

      if (streamFn) {
        for await (const ev of streamFn(mensajes, opcionesRonda)) {
          if (ev.tipo === "texto") {
            yield* emitirDelta(ev.delta);
          } else {
            resultado = ev.resultado;
          }
        }
      } else {
        resultado = await completarConTimeout(eleccionHerramienta);
        if (
          resultado.texto.length > 0 &&
          (!resultado.llamadasHerramientas || resultado.llamadasHerramientas.length === 0)
        ) {
          yield* emitirDelta(resultado.texto);
        }
      }

      if (!resultado) {
        throw new Error("llm_stream_sin_resultado");
      }
      if (!permisoLiberado && bufferPermiso.length > 0 && !bufferPermiso.trimStart().startsWith(MARCA)) {
        yield { tipo: "delta", texto: bufferPermiso };
      }
      return resultado;
    }

    try {
      for (let ronda = 0; ronda < MAX_RONDAS_HERRAMIENTAS; ronda++) {
        const res = yield* completarRonda();
        tokensEntrada += res.tokensEntrada;
        tokensSalida += res.tokensSalida;

        const llamadas = res.llamadasHerramientas ?? [];
        if (llamadas.length === 0) {
          if (sesion.rol !== "dueno" && res.texto.trim().startsWith("[SIN_PERMISO]")) {
            const resp: RespuestaAsistente = { rechazada: true, texto: RESPUESTA_SIN_PERMISO, motivo: "sin_permiso" };
            yield { tipo: "fin", respuesta: resp };
            return resp;
          }
          textoFinal = res.texto;
          break;
        }

        mensajes.push({ rol: "asistente", contenido: res.texto, llamadasHerramientas: llamadas });
        for (const llamada of llamadas) {
          const herramienta = porNombre.get(llamada.nombre);
          if (!herramienta) {
            mensajes.push({
              rol: "herramienta",
              toolCallId: llamada.id,
              nombreHerramienta: llamada.nombre,
              contenido: JSON.stringify({ error: "herramienta_desconocida" }),
            });
            continue;
          }
          // ADR-0141 [rol]: defensa en profundidad; herramientas financieras bloqueadas server-side.
          if (herramienta.soloDueno && sesion.rol !== "dueno") {
            const resp: RespuestaAsistente = { rechazada: true, texto: RESPUESTA_SIN_PERMISO, motivo: "sin_permiso" };
            yield { tipo: "fin", respuesta: resp };
            return resp;
          }
          if (!herramienta.ejecutar) {
            mensajes.push({
              rol: "herramienta",
              toolCallId: llamada.id,
              nombreHerramienta: llamada.nombre,
              contenido: JSON.stringify({ error: "lectura_no_disponible" }),
            });
            continue;
          }
          const validado = herramienta.esquema.safeParse(llamada.argumentos ?? {});
          if (!validado.success) {
            mensajes.push({
              rol: "herramienta",
              toolCallId: llamada.id,
              nombreHerramienta: llamada.nombre,
              contenido: JSON.stringify({
                error: "parametros_invalidos",
                detalle: validado.error.issues.map((i) => i.message).join("; "),
              }),
            });
            continue;
          }
          if (modoStream) {
            yield {
              tipo: "herramienta",
              herramienta: herramienta.nombre,
              mensaje: ETIQUETA_PROGRESO_HERRAMIENTA[herramienta.nombre],
            };
          }
          const datos = await herramienta.ejecutar({ tenantId: sesion.tenantId }, validado.data);
          ultimaHerramienta = herramienta.nombre;
          ultimosDatos = datos;
          mensajes.push({
            rol: "herramienta",
            toolCallId: llamada.id,
            nombreHerramienta: llamada.nombre,
            contenido: JSON.stringify(datos),
          });
        }
      }

      if (textoFinal === undefined) {
        mensajes.push({
          rol: "sistema",
          contenido:
            "Alcanzaste el límite de rondas de herramientas. Respondé solo con los datos ya obtenidos; si falta algún dato, declaralo explícitamente sin inventar cifras.",
        });
        const cierre = yield* completarRonda("ninguna");
        tokensEntrada += cierre.tokensEntrada;
        tokensSalida += cierre.tokensSalida;
        textoFinal = cierre.texto.trim() || RESPUESTA_SIN_DATOS;
        if (modoStream && cierre.texto.trim() === "") {
          yield { tipo: "delta", texto: textoFinal };
        }
      }
    } catch (err) {
      const resp: RespuestaAsistente = esErrorTimeout(err)
        ? { rechazada: true, texto: RESPUESTA_TIMEOUT_PROVEEDOR, motivo: "timeout_proveedor" }
        : { rechazada: true, texto: RESPUESTA_ERROR_PROVEEDOR, motivo: "error_proveedor" };
      yield { tipo: "fin", respuesta: resp };
      return resp;
    }

    const costoCentavos = estimarCostoCentavos({
      modelo: modeloNombre,
      tokensEntrada,
      tokensSalida,
    });
    await opts.registro.registrar({
      tenantId: sesion.tenantId,
      mes,
      ...(proveedorNombre !== undefined ? { proveedor: proveedorNombre } : {}),
      ...(modeloNombre !== undefined ? { modelo: modeloNombre } : {}),
      tokensEntrada,
      tokensSalida,
      costoCentavos,
    });
    const resp: RespuestaAsistente = {
      rechazada: false,
      texto: textoFinal,
      ...(ultimaHerramienta !== undefined ? { herramienta: ultimaHerramienta, datos: ultimosDatos } : {}),
    };
    yield { tipo: "fin", respuesta: resp };
    return resp;
  }

  async function preguntar(
    sesion: SesionIA,
    pregunta: string,
    opciones?: OpcionesPreguntar,
  ): Promise<RespuestaAsistente> {
    const gen = ejecutar(sesion, pregunta, opciones, false);
    let step = await gen.next();
    while (!step.done) {
      step = await gen.next();
    }
    return step.value;
  }

  async function* preguntarStream(
    sesion: SesionIA,
    pregunta: string,
    opciones?: OpcionesPreguntar,
  ): AsyncIterable<EventoAsistenteStream> {
    yield* ejecutar(sesion, pregunta, opciones, true);
  }

  return { catalogo, preguntar, preguntarStream };
}
