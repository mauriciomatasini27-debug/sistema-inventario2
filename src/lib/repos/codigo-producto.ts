// STOCK-E5: el llamador distingue este fallo de un error de base genérico
// para no caer en su fallback en memoria y escribir el código a medias.
export class FalloBorradoCodigo extends Error {}

export type TipoCodigoProducto = "interno" | "unidad" | "caja";

export const CODIGO_INTERNO_INICIAL = 1001;

export interface CodigoProductoDetalle {
  readonly sku: string;
  readonly codigo: string;
  readonly tipo: TipoCodigoProducto;
  readonly multiplicador: number;
}

export type ResultadoCodigo = { ok: true } | { ok: false; codigo: "CODIGO_DUPLICADO" };

export interface PersistenciaCodigos {
  codigoViejo(sku: string): Promise<string | null>;
  dueno(codigo: string): Promise<string | null>;
  borrar(sku: string, codigo: string): Promise<void>;
  guardar(sku: string, codigo: string): Promise<void>;
}

export function normalizarCodigo(valor: string | undefined): string | null {
  return valor?.trim().toUpperCase() || null;
}

export async function siguienteCodigoInternoLibre(
  reservarSiguiente: () => Promise<number>,
  existeCodigo: (codigo: string) => Promise<boolean>,
  maxIntentos = 500,
): Promise<string> {
  for (let i = 0; i < maxIntentos; i += 1) {
    const candidato = String(await reservarSiguiente());
    if (!(await existeCodigo(candidato))) return candidato;
  }
  throw new Error("No se pudo reservar un código interno libre.");
}

export type ValidacionCodigo =
  | { readonly ok: true; readonly codigo: string | null }
  | { readonly ok: false; readonly error: string };

function digitoVerificadorEan(codigo: string): number {
  let suma = 0;
  let peso = 3;
  for (let i = codigo.length - 2; i >= 0; i -= 1) {
    suma += Number(codigo[i]) * peso;
    peso = peso === 3 ? 1 : 3;
  }
  return (10 - (suma % 10)) % 10;
}

export function validarCodigoProducto(valor: string | undefined): ValidacionCodigo {
  const codigo = normalizarCodigo(valor);
  if (!codigo) return { ok: true, codigo: null };
  if (/^\d{8}$/.test(codigo) || /^\d{13}$/.test(codigo)) {
    const esperado = digitoVerificadorEan(codigo);
    if (Number(codigo[codigo.length - 1]) !== esperado) {
      const formato = codigo.length === 8 ? "EAN-8" : "EAN-13";
      return { ok: false, error: `El código ${formato} tiene un dígito verificador inválido.` };
    }
  }
  return { ok: true, codigo };
}

function esConflictoUnico(error: unknown): boolean {
  let cur: unknown = error;
  for (let i = 0; i < 4 && cur && typeof cur === "object"; i += 1) {
    if ((cur as { code?: unknown }).code === "23505") return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

export async function reemplazarCodigo(
  sku: string,
  valor: string | undefined,
  persistencia: PersistenciaCodigos,
): Promise<ResultadoCodigo> {
  const codigo = normalizarCodigo(valor);
  const viejo = await persistencia.codigoViejo(sku);
  if (viejo === codigo) return { ok: true };

  // Por qué antes del borrado: un 409 no debe dejar el producto sin código.
  if (codigo) {
    const dueno = await persistencia.dueno(codigo);
    if (dueno !== null && dueno !== sku) return { ok: false, codigo: "CODIGO_DUPLICADO" };
  }

  if (viejo) {
    try {
      await persistencia.borrar(sku, viejo);
    } catch (error) {
      // STOCK-E5: ADR-0082 — registrar y frenar, sin escribir el nuevo a medias.
      console.warn(`[codigo-producto] fallo al borrar el código ${viejo} de ${sku}`, error);
      throw new FalloBorradoCodigo(`no se pudo borrar el código ${viejo} de ${sku}: ${String(error)}`, { cause: error });
    }
  }
  if (codigo) {
    try {
      await persistencia.guardar(sku, codigo);
    } catch (error) {
      // STOCK-E5: el 23505 es la carrera que el chequeo previo no alcanza.
      if (esConflictoUnico(error)) return { ok: false, codigo: "CODIGO_DUPLICADO" };
      throw error;
    }
  }
  return { ok: true };
}
