const PREFIJOS_PERMITIDOS = ["/panel", "/venta", "/admin"] as const;

export function continuarReauthSeguro(valor: string | null | undefined): string | undefined {
  if (!valor || typeof valor !== "string") return undefined;
  const crudo = valor.trim();
  if (!crudo.startsWith("/") || crudo.startsWith("//") || crudo.includes("\\")) return undefined;
  let url: URL;
  try {
    url = new URL(crudo, "http://panel.local");
  } catch {
    return undefined;
  }
  if (url.origin !== "http://panel.local") return undefined;
  const permitido = PREFIJOS_PERMITIDOS.some(
    (prefijo) => url.pathname === prefijo || url.pathname.startsWith(`${prefijo}/`),
  );
  if (!permitido) return undefined;
  return `${url.pathname}${url.search}`;
}
