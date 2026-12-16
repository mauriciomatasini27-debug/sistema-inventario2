export const COOKIE_ATRIBUCION_WEB = "modoops_atribucion";
export const ATRIBUCION_TTL_DIAS = 90;
export const ATRIBUCION_TTL_SEGUNDOS = ATRIBUCION_TTL_DIAS * 24 * 60 * 60;
const MAX_VALOR_LEN = 256;

export interface AtribucionWeb {
  readonly utmSource: string | null;
  readonly utmMedium: string | null;
  readonly utmCampaign: string | null;
  readonly utmContent: string | null;
  readonly utmTerm: string | null;
  readonly gclid: string | null;
  readonly fbclid: string | null;
}

const CAMPOS_ATRIBUCION: ReadonlyArray<readonly [keyof AtribucionWeb, string]> = [
  ["utmSource", "utm_source"],
  ["utmMedium", "utm_medium"],
  ["utmCampaign", "utm_campaign"],
  ["utmContent", "utm_content"],
  ["utmTerm", "utm_term"],
  ["gclid", "gclid"],
  ["fbclid", "fbclid"],
];

function limpiarValor(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpio = valor.trim();
  if (!limpio) return null;
  return limpio.slice(0, MAX_VALOR_LEN);
}

function normalizarObjetoAtribucion(fuente: Record<string, unknown>): AtribucionWeb | null {
  let hayAlguno = false;
  const resultado = {
    utmSource: null as string | null,
    utmMedium: null as string | null,
    utmCampaign: null as string | null,
    utmContent: null as string | null,
    utmTerm: null as string | null,
    gclid: null as string | null,
    fbclid: null as string | null,
  };
  for (const [prop, queryKey] of CAMPOS_ATRIBUCION) {
    const val = limpiarValor(fuente[prop] ?? fuente[queryKey]);
    if (val !== null) {
      resultado[prop] = val;
      hayAlguno = true;
    }
  }
  return hayAlguno ? resultado : null;
}

export function parsearAtribucionDeQuery(search: string): AtribucionWeb | null {
  if (typeof search !== "string" || !search.trim()) return null;
  const crudo = search.startsWith("?") ? search.slice(1) : search;
  if (!crudo) return null;
  try {
    const params = new URLSearchParams(crudo);
    const tabla: Record<string, unknown> = {};
    for (const [, queryKey] of CAMPOS_ATRIBUCION) {
      const v = params.get(queryKey);
      if (v !== null) tabla[queryKey] = v;
    }
    return normalizarObjetoAtribucion(tabla);
  } catch {
    return null;
  }
}

export function serializarCookieAtribucion(
  atribucion: AtribucionWeb,
  opts?: { readonly secure?: boolean },
): string {
  const compacto: Record<string, string> = {};
  for (const [prop] of CAMPOS_ATRIBUCION) {
    const val = limpiarValor(atribucion[prop]);
    if (val !== null) compacto[prop] = val;
  }
  const partes = [
    `${COOKIE_ATRIBUCION_WEB}=${encodeURIComponent(JSON.stringify(compacto))}`,
    "Path=/",
    `Max-Age=${ATRIBUCION_TTL_SEGUNDOS}`,
    "SameSite=Lax",
  ];
  if (opts?.secure) partes.push("Secure");
  return partes.join("; ");
}

export function leerAtribucionDeCookieHeader(
  cookieHeader: string | null | undefined,
): AtribucionWeb | null {
  if (!cookieHeader || typeof cookieHeader !== "string") return null;
  for (const parte of cookieHeader.split(";")) {
    const idx = parte.indexOf("=");
    if (idx < 0) continue;
    if (parte.slice(0, idx).trim() !== COOKIE_ATRIBUCION_WEB) continue;
    const crudo = parte.slice(idx + 1).trim();
    if (!crudo) return null;
    try {
      const decodificado = decodeURIComponent(crudo);
      const parsed: unknown = JSON.parse(decodificado);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      return normalizarObjetoAtribucion(parsed as Record<string, unknown>);
    } catch {
      return null;
    }
  }
  return null;
}

export function formatearAtribucionParaQuery(atribucion: AtribucionWeb | null): string {
  if (!atribucion) return "";
  const params = new URLSearchParams();
  for (const [prop, queryKey] of CAMPOS_ATRIBUCION) {
    const val = limpiarValor(atribucion[prop]);
    if (val !== null) params.set(queryKey, val);
  }
  return params.toString();
}

export function extraerAtribucionDeTextoWhatsapp(
  texto: string | null | undefined,
): AtribucionWeb | null {
  if (!texto || typeof texto !== "string") return null;
  const match = /\(([^)]*(?:utm_|gclid=|fbclid=)[^)]*)\)/.exec(texto);
  if (match?.[1]) {
    const desdeParentesis = parsearAtribucionDeQuery(match[1]);
    if (desdeParentesis) return desdeParentesis;
  }
  const tabla: Record<string, unknown> = {};
  for (const [, queryKey] of CAMPOS_ATRIBUCION) {
    const re = new RegExp(`(?:^|[?&\\s(])${queryKey}=([^\\s&)]+)`, "i");
    const m = re.exec(texto);
    if (m?.[1]) {
      try {
        tabla[queryKey] = decodeURIComponent(m[1]);
      } catch {
        tabla[queryKey] = m[1];
      }
    }
  }
  return normalizarObjetoAtribucion(tabla);
}

export function capturarAtribucionEnNavegador(opts?: {
  readonly search?: string;
  readonly cookie?: string;
  readonly secure?: boolean;
  readonly escribirCookie?: (valor: string) => void;
}): AtribucionWeb | null {
  const search = opts?.search ?? (typeof window !== "undefined" ? window.location.search : "");
  const cookie = opts?.cookie ?? (typeof document !== "undefined" ? document.cookie : "");
  const secure =
    opts?.secure ?? (typeof window !== "undefined" ? window.location.protocol === "https:" : true);
  const escribir =
    opts?.escribirCookie ??
    (typeof document !== "undefined"
      ? (valor: string) => {
          document.cookie = valor;
        }
      : undefined);

  const previa = leerAtribucionDeCookieHeader(cookie);
  const entrante = parsearAtribucionDeQuery(search);
  if (!entrante) return previa;

  if (escribir) {
    escribir(serializarCookieAtribucion(entrante, { secure }));
  }
  return entrante;
}
