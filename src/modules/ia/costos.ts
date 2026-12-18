export interface TarifaModeloLLM {
  readonly entradaCentavosPorMillon: number;
  readonly salidaCentavosPorMillon: number;
}

const TARIFA_POR_DEFECTO: TarifaModeloLLM = {
  entradaCentavosPorMillon: 60,
  salidaCentavosPorMillon: 80,
};

const TARIFAS_MODELOS: Record<string, TarifaModeloLLM> = {
  "llama-3.3-70b-versatile": { entradaCentavosPorMillon: 59, salidaCentavosPorMillon: 79 },
  "llama-3.1-8b-instant": { entradaCentavosPorMillon: 5, salidaCentavosPorMillon: 8 },
  "gpt-4o-mini": { entradaCentavosPorMillon: 15, salidaCentavosPorMillon: 60 },
  "gpt-4o": { entradaCentavosPorMillon: 250, salidaCentavosPorMillon: 1000 },
  "claude-3-5-haiku-latest": { entradaCentavosPorMillon: 80, salidaCentavosPorMillon: 400 },
  "claude-3-5-sonnet-latest": { entradaCentavosPorMillon: 300, salidaCentavosPorMillon: 1500 },
  fake: { entradaCentavosPorMillon: 10, salidaCentavosPorMillon: 10 },
};

export function estimarCostoCentavos(args: {
  readonly modelo?: string | undefined;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
}): number {
  const entrada = Math.max(0, args.tokensEntrada);
  const salida = Math.max(0, args.tokensSalida);
  if (entrada === 0 && salida === 0) return 0;

  const clave = args.modelo?.trim().toLowerCase() ?? "";
  const tarifa = TARIFAS_MODELOS[clave] ?? TARIFA_POR_DEFECTO;
  const centavos = (entrada * tarifa.entradaCentavosPorMillon + salida * tarifa.salidaCentavosPorMillon) / 1_000_000;
  return Math.max(1, Math.ceil(centavos));
}
