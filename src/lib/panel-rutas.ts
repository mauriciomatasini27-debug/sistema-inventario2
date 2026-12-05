export type RutaCanonica =
  | "/panel"
  | "/panel/caja"
  | "/panel/productos"
  | "/panel/fiado"
  | "/panel/reportes"
  | "/panel/devoluciones"
  | "/panel/proveedores"
  | "/panel/servicios"
  | "/panel/bot"
  | "/panel/ajustes";

export const RUTAS_CANONICAS: readonly RutaCanonica[] = Object.freeze([
  "/panel",
  "/panel/caja",
  "/panel/productos",
  "/panel/fiado",
  "/panel/reportes",
  "/panel/devoluciones",
  "/panel/proveedores",
  "/panel/servicios",
  "/panel/bot",
  "/panel/ajustes",
]);

export interface RedireccionLegacy {
  readonly desde: string;
  readonly destino: RutaCanonica;
  readonly params?: Readonly<Record<string, string>>;
}

export const REDIRECCIONES_LEGACY: readonly RedireccionLegacy[] = Object.freeze([
  { desde: "/panel/stock", destino: "/panel/productos", params: { seccion: "catalogo" } },
  { desde: "/panel/stock/importar", destino: "/panel/productos", params: { accion: "importar" } },
  { desde: "/panel/precios", destino: "/panel/productos", params: { seccion: "precios", sub: "lista" } },
  { desde: "/panel/configuracion", destino: "/panel/productos", params: { seccion: "precios", sub: "reglas" } },
  { desde: "/panel/alertas/umbrales", destino: "/panel/productos", params: { seccion: "alertas", sub: "umbrales" } },
  { desde: "/panel/alertas/destinatarios", destino: "/panel/productos", params: { seccion: "alertas", sub: "destinatarios" } },
  { desde: "/panel/alertas/historial", destino: "/panel/productos", params: { seccion: "alertas", sub: "historial" } },
  { desde: "/panel/plan", destino: "/panel/ajustes", params: { seccion: "plan" } },
  { desde: "/panel/usuarios", destino: "/panel/ajustes", params: { seccion: "usuarios" } },
  { desde: "/panel/fiscal/delegacion", destino: "/panel/ajustes", params: { seccion: "arca" } },
  { desde: "/panel/consumos", destino: "/panel/servicios", params: { seccion: "facturas" } },
  { desde: "/panel/integraciones", destino: "/panel/servicios", params: { seccion: "conexiones" } },
  { desde: "/panel/integraciones-remitentes", destino: "/panel/servicios", params: { seccion: "conexiones", sub: "remitentes" } },
  { desde: "/panel/ventas-pendientes", destino: "/panel/reportes", params: { seccion: "pendientes" } },
  { desde: "/panel/pagos", destino: "/panel/proveedores", params: { seccion: "pagos" } },
  { desde: "/panel/bot/config", destino: "/panel/bot", params: { seccion: "configuracion" } },
  { desde: "/panel/bot/historial", destino: "/panel/bot", params: { seccion: "historial" } },
  { desde: "/panel/pronto", destino: "/panel" },
]);

const POR_ORIGEN = new Map(REDIRECCIONES_LEGACY.map((regla) => [regla.desde, regla]));

export function reglaLegacy(pathname: string): RedireccionLegacy | undefined {
  return POR_ORIGEN.get(pathname);
}

export function redireccionPanel(
  url: URL,
  destinoBase: string,
  paramsFijos: Readonly<Record<string, string>> = {},
): Response {
  const destino = new URL(destinoBase, url.origin);
  for (const [clave, valor] of url.searchParams) {
    destino.searchParams.set(clave, valor);
  }
  for (const [clave, valor] of Object.entries(paramsFijos)) {
    destino.searchParams.set(clave, valor);
  }
  const location = `${destino.pathname}${destino.search}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
    },
  });
}

export function redireccionLegacy(url: URL): Response | null {
  const regla = reglaLegacy(url.pathname);
  if (!regla) return null;
  return redireccionPanel(url, regla.destino, regla.params);
}
