export interface EstadoExtensionTrialApi {
  readonly aplica?: boolean | undefined;
  readonly extendido?: boolean | undefined;
  readonly recien_extendido?: boolean | undefined;
  readonly dias_extra?: number | undefined;
  readonly dias_restantes?: number | null | undefined;
  readonly hitos_cumplidos?: number | undefined;
  readonly hitos_requeridos?: number | undefined;
  readonly whatsapp_requerido?: boolean | undefined;
  readonly whatsapp_verificado?: boolean | undefined;
  readonly productos_cumplido?: boolean | undefined;
  readonly proveedores_cumplido?: boolean | undefined;
}

export interface ResumenExtensionTrialPanel {
  readonly estado: "en_progreso" | "extendido";
  readonly mensaje: string;
  readonly accionTexto?: string;
  readonly accionHref?: "/panel/bot?seccion=configuracion" | "/panel/productos";
  readonly mensajeBannerActualizado?: string;
}

export function mensajePruebaActiva(diasRestantes: number): string {
  if (diasRestantes <= 0) return "Hoy vence tu prueba gratis.";
  if (diasRestantes === 1) return "Te queda 1 día de prueba gratis.";
  return `Te quedan ${diasRestantes} días de prueba gratis.`;
}

export function resumenExtensionTrialPanel(
  ext: EstadoExtensionTrialApi | null | undefined,
): ResumenExtensionTrialPanel | null {
  if (!ext || ext.aplica !== true) return null;
  const diasExtra =
    typeof ext.dias_extra === "number" && ext.dias_extra > 0 ? ext.dias_extra : 4;
  if (ext.extendido === true) {
    const mensaje = ext.recien_extendido
      ? `¡Desbloqueaste +${diasExtra} días extra de prueba gratis!`
      : `+${diasExtra} días extra activados.`;
    const mensajeBannerActualizado =
      typeof ext.dias_restantes === "number" && ext.dias_restantes >= 0
        ? mensajePruebaActiva(ext.dias_restantes)
        : undefined;
    return {
      estado: "extendido",
      mensaje,
      ...(mensajeBannerActualizado ? { mensajeBannerActualizado } : {}),
    };
  }
  const requeridos =
    typeof ext.hitos_requeridos === "number" && ext.hitos_requeridos > 0
      ? ext.hitos_requeridos
      : 2;
  const waOk = ext.whatsapp_verificado === true;
  const catOProvOk = ext.productos_cumplido === true || ext.proveedores_cumplido === true;
  if (waOk && catOProvOk) return null;
  if (!waOk && !catOProvOk) {
    return {
      estado: "en_progreso",
      mensaje: `Sumá +${diasExtra} días gratis: vinculá tu WhatsApp y cargá 5 productos o 1 proveedor (0/${requeridos}).`,
      accionTexto: "Vincular WhatsApp",
      accionHref: "/panel/bot?seccion=configuracion",
    };
  }
  if (!waOk && catOProvOk) {
    return {
      estado: "en_progreso",
      mensaje: `Te falta solo vincular WhatsApp para sumar +${diasExtra} días gratis (1/${requeridos}).`,
      accionTexto: "Vincular WhatsApp",
      accionHref: "/panel/bot?seccion=configuracion",
    };
  }
  return {
    estado: "en_progreso",
    mensaje: `Te falta cargar 5 productos o 1 proveedor para sumar +${diasExtra} días gratis (1/${requeridos}).`,
    accionTexto: "Ir a productos",
    accionHref: "/panel/productos",
  };
}
