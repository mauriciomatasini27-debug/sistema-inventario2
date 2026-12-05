import { describe, expect, it } from "vitest";
import {
  iniciarCargaInicio,
  type ObjetivoEventosInicio,
} from "../src/lib/panel-inicio-carga.js";
import type { EstadoTarjeta, IdTarjetaInicio, TonoPillTarjeta } from "../src/lib/panel-inicio.js";

interface RespuestaFalsa {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

function respuesta(cuerpo: unknown, ok = true): RespuestaFalsa {
  return { ok, status: ok ? 200 : 500, json: async () => cuerpo };
}

interface ObjetivoFalso extends ObjetivoEventosInicio {
  disparar(tipo: string, extra?: { persisted?: boolean }): void;
  escuchas(tipo: string): number;
}

function objetivoFalso(): ObjetivoFalso {
  const oyentes = new Map<string, Set<(ev: Event) => void>>();
  return {
    addEventListener(tipo, oyente) {
      let set = oyentes.get(tipo);
      if (!set) {
        set = new Set();
        oyentes.set(tipo, set);
      }
      if (typeof oyente === "function") set.add(oyente);
    },
    removeEventListener(tipo, oyente) {
      if (typeof oyente === "function") oyentes.get(tipo)?.delete(oyente);
    },
    disparar(tipo, extra) {
      const ev = new Event(tipo) as Event & { persisted?: boolean };
      if (extra?.persisted !== undefined) ev.persisted = extra.persisted;
      for (const fn of [...(oyentes.get(tipo) ?? [])]) fn(ev);
    },
    escuchas(tipo) {
      return oyentes.get(tipo)?.size ?? 0;
    },
  };
}

describe("PANEL-590: carga viva de Inicio con AbortController y pageshow", () => {
  it("sin ver_saldos_caja no consulta /api/cash/balance y solo pide /api/sales/resumen", async () => {
    const llamadas: string[] = [];
    const actualizaciones: Array<{ id: IdTarjetaInicio; estado: EstadoTarjeta; pill: string | null }> = [];
    const objetivo = objetivoFalso();

    const ctrl = iniciarCargaInicio({
      verSaldo: false,
      objetivo,
      fetchImpl: async (url) => {
        llamadas.push(url);
        return respuesta({ stock_bajo: 2, tickets_hoy: 5 });
      },
      alActualizarTarjeta: (id, estado, pill) => {
        actualizaciones.push({ id, estado, pill });
      },
      alCambiarError: () => {},
    });

    await ctrl.terminada;
    expect(llamadas).toEqual(["/api/sales/resumen"]);
    expect(actualizaciones).toContainEqual({ id: "productos", estado: "listo", pill: "2 bajos" });
    expect(actualizaciones).toContainEqual({ id: "reportes", estado: "listo", pill: "5 hoy" });
    expect(actualizaciones.some((a) => a.id === "caja")).toBe(false);
    expect(objetivo.escuchas("pagehide")).toBe(0);
    expect(objetivo.escuchas("beforeunload")).toBe(0);
    ctrl.destruir();
  });

  it("aborta fetches en pagehide y beforeunload, limpia listeners en finally y no muestra error", async () => {
    for (const evento of ["pagehide", "beforeunload"] as const) {
      const objetivo = objetivoFalso();
      const senales: AbortSignal[] = [];
      const errores: boolean[] = [];
      const actualizaciones: Array<{ id: IdTarjetaInicio; estado: EstadoTarjeta }> = [];

      const ctrl = iniciarCargaInicio({
        verSaldo: true,
        objetivo,
        fetchImpl: (_url, init) => {
          senales.push(init.signal);
          return new Promise<RespuestaFalsa>((_resolve, reject) => {
            init.signal.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          });
        },
        alActualizarTarjeta: (id, estado) => {
          actualizaciones.push({ id, estado });
        },
        alCambiarError: (hayError) => {
          errores.push(hayError);
        },
      });

      expect(objetivo.escuchas("pagehide")).toBe(1);
      expect(objetivo.escuchas("beforeunload")).toBe(1);

      objetivo.disparar(evento);
      await ctrl.terminada;

      expect(senales.every((s) => s.aborted)).toBe(true);
      expect(objetivo.escuchas("pagehide")).toBe(0);
      expect(objetivo.escuchas("beforeunload")).toBe(0);
      expect(actualizaciones.some((a) => a.estado === "error")).toBe(false);
      expect(errores).not.toContain(true);
      ctrl.destruir();
    }
  });

  it("si falla una fuente, pinta '—' neutro en esa tarjeta y reintentar() solo re-consulta lo que falló", async () => {
    const objetivo = objetivoFalso();
    const llamadas: string[] = [];
    let fallarCaja = true;
    const actualizaciones: Array<{ id: IdTarjetaInicio; estado: EstadoTarjeta; pill: string | null; tono: TonoPillTarjeta }> = [];
    const errores: boolean[] = [];

    const ctrl = iniciarCargaInicio({
      verSaldo: true,
      objetivo,
      fetchImpl: async (url) => {
        llamadas.push(url);
        if (url === "/api/cash/balance" && fallarCaja) {
          return respuesta({ error: "db" }, false);
        }
        if (url === "/api/cash/balance") {
          return respuesta({ total: "50000" });
        }
        return respuesta({ stock_bajo: 0, tickets_hoy: 4 });
      },
      alActualizarTarjeta: (id, estado, pill, tono) => {
        actualizaciones.push({ id, estado, pill, tono });
      },
      alCambiarError: (hayError) => {
        errores.push(hayError);
      },
    });

    await ctrl.terminada;
    expect(llamadas).toEqual(["/api/cash/balance", "/api/sales/resumen"]);
    expect(actualizaciones).toContainEqual({ id: "caja", estado: "error", pill: "—", tono: "neutro" });
    expect(actualizaciones).toContainEqual({ id: "reportes", estado: "listo", pill: "4 hoy", tono: "neutro" });
    expect(errores.at(-1)).toBe(true);

    // Ahora reintentar: solo debe pedir /api/cash/balance, NO /api/sales/resumen
    llamadas.length = 0;
    fallarCaja = false;
    await ctrl.reintentar();
    expect(llamadas).toEqual(["/api/cash/balance"]);
    expect(actualizaciones).toContainEqual({ id: "caja", estado: "listo", pill: "$500", tono: "exito" });
    expect(errores.at(-1)).toBe(false);
    ctrl.destruir();
  });

  it("pageshow con persisted=true refresca silenciosamente sin volver a estado cargando", async () => {
    const objetivo = objetivoFalso();
    let tickets = 1;
    const actualizaciones: Array<{ id: IdTarjetaInicio; estado: EstadoTarjeta; pill: string | null }> = [];

    const ctrl = iniciarCargaInicio({
      verSaldo: true,
      objetivo,
      fetchImpl: async (url) => {
        if (url === "/api/cash/balance") return respuesta({ total: "10000" });
        return respuesta({ stock_bajo: 0, tickets_hoy: tickets });
      },
      alActualizarTarjeta: (id, estado, pill) => {
        actualizaciones.push({ id, estado, pill });
      },
      alCambiarError: () => {},
    });

    await ctrl.terminada;
    actualizaciones.length = 0;
    tickets = 7;

    objetivo.disparar("pageshow", { persisted: true });
    // Esperar microtareas del refresco
    await new Promise((r) => setTimeout(r, 10));

    expect(actualizaciones.some((a) => a.estado === "cargando")).toBe(false);
    expect(actualizaciones).toContainEqual({ id: "reportes", estado: "listo", pill: "7 hoy" });
    ctrl.destruir();
  });
});
