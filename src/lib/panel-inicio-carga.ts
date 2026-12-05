import { esErrorDeAborto } from "./catalogo-carga.js";
import {
  interpretarResumenInicio,
  interpretarSaldoCaja,
  type EstadoTarjeta,
  type IdTarjetaInicio,
  type PayloadBalanceCaja,
  type PayloadResumenInicio,
  type TonoPillTarjeta,
} from "./panel-inicio.js";

export type ObjetivoEventosInicio = Pick<EventTarget, "addEventListener" | "removeEventListener">;

type RespuestaHttp = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
};

export type FetchInicio = (url: string, init: { signal: AbortSignal }) => Promise<RespuestaHttp>;

export type FuenteInicio = "caja" | "resumen";

export interface OpcionesCargaInicio {
  readonly verSaldo: boolean;
  readonly alActualizarTarjeta: (
    id: IdTarjetaInicio,
    estado: EstadoTarjeta,
    pillTexto: string | null,
    pillTono: TonoPillTarjeta,
  ) => void;
  readonly alCambiarError: (hayError: boolean) => void;
  readonly fetchImpl?: FetchInicio | undefined;
  readonly objetivo?: ObjetivoEventosInicio | undefined;
}

export interface ControlCargaInicio {
  readonly terminada: Promise<void>;
  reintentar(): Promise<void>;
  destruir(): void;
}

export function iniciarCargaInicio(opciones: OpcionesCargaInicio): ControlCargaInicio {
  const fetchFn: FetchInicio =
    opciones.fetchImpl ?? ((url, init) => fetch(url, init));
  const objetivo: ObjetivoEventosInicio | undefined =
    opciones.objetivo ?? (typeof window !== "undefined" ? window : undefined);

  const fallidas = new Set<FuenteInicio>();
  let controladorActual: AbortController | null = null;
  let destruido = false;

  const consultarFuente = async (
    fuente: FuenteInicio,
    signal: AbortSignal,
  ): Promise<void> => {
    const url = fuente === "caja" ? "/api/cash/balance" : "/api/sales/resumen";
    try {
      const res = await fetchFn(url, { signal });
      if (!res.ok) throw new Error(`http ${res.status}`);
      const datos = await res.json();
      if (signal.aborted || destruido) return;

      fallidas.delete(fuente);
      if (fuente === "caja") {
        const { estado, pillTexto, pillTono } = interpretarSaldoCaja(
          (datos ?? {}) as PayloadBalanceCaja,
        );
        opciones.alActualizarTarjeta("caja", estado, pillTexto, pillTono);
      } else {
        const { productos, reportes } = interpretarResumenInicio(
          (datos ?? {}) as PayloadResumenInicio,
        );
        opciones.alActualizarTarjeta(
          "productos",
          productos.estado,
          productos.pillTexto,
          productos.pillTono,
        );
        opciones.alActualizarTarjeta(
          "reportes",
          reportes.estado,
          reportes.pillTexto,
          reportes.pillTono,
        );
      }
    } catch (err) {
      if (signal.aborted || destruido || esErrorDeAborto(err)) return;
      fallidas.add(fuente);
      if (fuente === "caja") {
        opciones.alActualizarTarjeta("caja", "error", "—", "neutro");
      } else {
        opciones.alActualizarTarjeta("productos", "error", "—", "neutro");
        opciones.alActualizarTarjeta("reportes", "error", "—", "neutro");
      }
    }
  };

  const ejecutar = async (fuentes: ReadonlyArray<FuenteInicio>): Promise<void> => {
    if (destruido || fuentes.length === 0) return;
    controladorActual?.abort();
    const ctrl = new AbortController();
    controladorActual = ctrl;

    const abortar = (): void => {
      ctrl.abort();
    };
    objetivo?.addEventListener("pagehide", abortar);
    objetivo?.addEventListener("beforeunload", abortar);

    try {
      await Promise.all(fuentes.map((f) => consultarFuente(f, ctrl.signal)));
      if (!ctrl.signal.aborted && !destruido) {
        opciones.alCambiarError(fallidas.size > 0);
      }
    } finally {
      objetivo?.removeEventListener("pagehide", abortar);
      objetivo?.removeEventListener("beforeunload", abortar);
      if (controladorActual === ctrl) controladorActual = null;
    }
  };

  const fuentesIniciales: FuenteInicio[] = opciones.verSaldo
    ? ["caja", "resumen"]
    : ["resumen"];

  const alPageShow = (ev: Event): void => {
    const persisted = (ev as Event & { persisted?: boolean }).persisted;
    if (!persisted || destruido) return;
    void ejecutar(fuentesIniciales);
  };
  objetivo?.addEventListener("pageshow", alPageShow);

  const terminada = ejecutar(fuentesIniciales);

  return {
    terminada,
    reintentar(): Promise<void> {
      const pendientes = [...fallidas];
      return ejecutar(pendientes.length > 0 ? pendientes : fuentesIniciales);
    },
    destruir(): void {
      destruido = true;
      controladorActual?.abort();
      objetivo?.removeEventListener("pageshow", alPageShow);
    },
  };
}
