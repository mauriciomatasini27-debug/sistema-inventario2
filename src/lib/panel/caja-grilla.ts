import {
  type EstadoPillKpi,
  type FuncionKpiCard,
} from "./grilla-funciones.js";

export interface ErrorFuenteCaja {
  readonly error: true;
}

export interface ResumenMovimientosCaja {
  readonly cantidad: number;
}

export interface ResumenVencimientosCaja {
  readonly pendientes: number;
  readonly conAviso: number;
}

export interface ResumenQrCaja {
  readonly cantidad: number;
  readonly pendientes: number;
}

export interface ResumenCierreCaja {
  readonly estado: "abierta" | "cerrada";
}

export interface ResumenCajaGrilla {
  readonly movimientos: ResumenMovimientosCaja | ErrorFuenteCaja | null;
  readonly vencimientos: ResumenVencimientosCaja | ErrorFuenteCaja | null;
  readonly qr: ResumenQrCaja | ErrorFuenteCaja | null;
  readonly cierre: ResumenCierreCaja | ErrorFuenteCaja | null;
}

export interface VencimientoCajaMinimo {
  readonly estado?: string | null | undefined;
  readonly avisa?: boolean | null | undefined;
}

export interface ReciboQrCajaMinimo {
  readonly estado?: string | null | undefined;
}

export const FUNCIONES_CAJA: readonly FuncionKpiCard[] = [
  {
    id: "movimientos",
    domId: "kpi-caja-movimientos",
    titulo: "Registrar movimiento",
    valorInicial: "—",
    tonoInicial: "neutro",
    icono: "arrows-left-right",
    esAccion: true,
    cargando: true,
  },
  {
    id: "vencimientos",
    domId: "kpi-caja-vencimientos",
    titulo: "Vencimientos",
    valorInicial: "—",
    tonoInicial: "neutro",
    icono: "calendar-check",
    esAccion: true,
    cargando: true,
  },
  {
    id: "qr",
    domId: "kpi-caja-qr",
    titulo: "Comprobantes QR",
    valorInicial: "—",
    tonoInicial: "neutro",
    icono: "qr-code",
    esAccion: true,
    cargando: true,
  },
  {
    id: "cierre",
    domId: "kpi-caja-cierre",
    titulo: "Cierre diario",
    valorInicial: "—",
    tonoInicial: "neutro",
    icono: "lock-key",
    accionModalId: "hoja-cierre",
    accionModalDetent: "medium",
    cargando: true,
    soloDueno: true,
  },
];

function esErrorFuente(
  valor:
    | ResumenMovimientosCaja
    | ResumenVencimientosCaja
    | ResumenQrCaja
    | ResumenCierreCaja
    | ErrorFuenteCaja,
): valor is ErrorFuenteCaja {
  return "error" in valor && valor.error === true;
}

function normalizarEnteroNoNegativo(valor: number): number {
  if (!Number.isFinite(valor)) return 0;
  return Math.max(0, Math.trunc(valor));
}

function estadoErrorPill(id: string): EstadoPillKpi {
  return {
    id,
    tono: "neutro",
    error: true,
  };
}

export function resumirVencimientosCaja(
  items: readonly (VencimientoCajaMinimo | null | undefined)[] | null | undefined,
): ResumenVencimientosCaja {
  if (!Array.isArray(items) || items.length === 0) {
    return { pendientes: 0, conAviso: 0 };
  }
  let pendientes = 0;
  let conAviso = 0;
  for (const item of items) {
    if (!item) continue;
    if (typeof item.estado === "string" && item.estado.trim().toLowerCase() === "pagada") {
      continue;
    }
    pendientes += 1;
    if (Boolean(item.avisa)) {
      conAviso += 1;
    }
  }
  return { pendientes, conAviso };
}

export function resumirQrCaja(
  items: readonly (ReciboQrCajaMinimo | null | undefined)[] | null | undefined,
): ResumenQrCaja {
  if (!Array.isArray(items) || items.length === 0) {
    return { cantidad: 0, pendientes: 0 };
  }
  let cantidad = 0;
  let pendientes = 0;
  for (const item of items) {
    if (!item) continue;
    cantidad += 1;
    if (typeof item.estado === "string" && item.estado.trim().toLowerCase() === "pendiente") {
      pendientes += 1;
    }
  }
  return { cantidad, pendientes };
}

export function construirEstadosPillsCaja(
  resumen: ResumenCajaGrilla,
): Record<string, EstadoPillKpi> {
  const estados: Record<string, EstadoPillKpi> = {};

  if (resumen.movimientos !== null) {
    if (esErrorFuente(resumen.movimientos)) {
      estados.movimientos = estadoErrorPill("movimientos");
    } else {
      const cantidad = normalizarEnteroNoNegativo(resumen.movimientos.cantidad);
      const valor =
        cantidad === 0
          ? "Sin movs"
          : cantidad === 1
            ? "1 mov."
            : `${cantidad} movs`;
      estados.movimientos = {
        id: "movimientos",
        valor,
        tono: "neutro",
      };
    }
  }

  if (resumen.vencimientos !== null) {
    if (esErrorFuente(resumen.vencimientos)) {
      estados.vencimientos = estadoErrorPill("vencimientos");
    } else {
      const pendientes = normalizarEnteroNoNegativo(resumen.vencimientos.pendientes);
      const conAviso = Math.min(
        normalizarEnteroNoNegativo(resumen.vencimientos.conAviso),
        pendientes,
      );
      if (conAviso > 0) {
        estados.vencimientos = {
          id: "vencimientos",
          valor: conAviso === 1 ? "1 aviso" : `${conAviso} avisos`,
          tono: "aviso",
        };
      } else if (pendientes > 0) {
        estados.vencimientos = {
          id: "vencimientos",
          valor: pendientes === 1 ? "1 pend." : `${pendientes} pend.`,
          tono: "pendiente",
        };
      } else {
        estados.vencimientos = {
          id: "vencimientos",
          valor: "Al día",
          tono: "ok",
        };
      }
    }
  }

  if (resumen.qr !== null) {
    if (esErrorFuente(resumen.qr)) {
      estados.qr = estadoErrorPill("qr");
    } else {
      const pendientes = normalizarEnteroNoNegativo(resumen.qr.pendientes);
      const cantidad = Math.max(normalizarEnteroNoNegativo(resumen.qr.cantidad), pendientes);
      if (pendientes > 0) {
        estados.qr = {
          id: "qr",
          valor: pendientes === 1 ? "1 pend." : `${pendientes} pend.`,
          tono: "pendiente",
        };
      } else if (cantidad > 0) {
        estados.qr = {
          id: "qr",
          valor: "Al día",
          tono: "ok",
        };
      } else {
        estados.qr = {
          id: "qr",
          valor: "Sin QR",
          tono: "neutro",
        };
      }
    }
  }

  if (resumen.cierre !== null) {
    if (esErrorFuente(resumen.cierre)) {
      estados.cierre = estadoErrorPill("cierre");
    } else if (resumen.cierre.estado === "cerrada") {
      estados.cierre = {
        id: "cierre",
        valor: "Cerrada",
        tono: "ok",
      };
    } else {
      estados.cierre = {
        id: "cierre",
        valor: "Abierta",
        tono: "neutro",
      };
    }
  }

  return estados;
}
