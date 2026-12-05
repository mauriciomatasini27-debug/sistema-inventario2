import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { estadoInicial, reducir, vistaDe } from "../src/lib/devolucion-borrador.js";

const RAIZ = process.cwd();
const dev = readFileSync(join(RAIZ, "src/pages/panel/devoluciones.astro"), "utf8");

describe("PANEL-600: /panel/devoluciones con inset-grouped y confirmación en diálogo", () => {
  it("usa título colapsable y grupo inset conservando búsqueda, selección y motivos", () => {
    expect(dev).toContain("<TituloColapsable");
    expect(dev).toContain("<GrupoInset");
    for (const id of ["dev-numero", "dev-buscar", "dev-lineas", "dev-motivo", "dev-motivos", "dev-enviar"]) {
      expect(dev, id).toContain(`id="${id}"`);
    }
  });

  it("mantiene la confirmación en el diálogo compartido y los estados de error", () => {
    expect(dev).toContain("confirmar(");
    expect(dev).toContain("aria-invalid");
    expect(dev).toContain("aria-disabled");

    let paso = reducir(estadoInicial(), { tipo: "buscar", numero: "T-1" });
    paso = reducir(paso.estado, {
      tipo: "respuestaTicket",
      status: 200,
      busqueda: 1,
      json: {
        sale_id: "sale-1",
        ticket_definitivo: "T-1",
        total_centavos: 1000,
        medio: "Efectivo",
        lineas: [{ sku: "YERBA-1", qty: 1, neto_centavos: 1000 }],
      },
    });
    paso = reducir(paso.estado, { tipo: "devolverTodo" });
    paso = reducir(paso.estado, { tipo: "motivo", texto: "Producto fallado" });
    paso = reducir(paso.estado, {
      tipo: "enviar",
      ahoraIso: "2026-12-05T12:00:00.000Z",
      claveNueva: "idem-dev-1",
    });
    expect(paso.efecto.tipo).toBe("post");
    if (paso.efecto.tipo === "post") {
      expect(paso.efecto.pedido.headers["Idempotency-Key"]).toBe("idem-dev-1");
      expect(JSON.parse(paso.efecto.pedido.body)).toMatchObject({ sale_id: "sale-1" });
    }
    paso = reducir(paso.estado, {
      tipo: "respuestaDevolucion",
      status: 201,
      json: { numero_devolucion: "DEV-42" },
    });
    const vista = vistaDe(paso.estado, (c) => `$${(c / 100).toFixed(2)}`);
    expect(vista.status).toContain("DEV-42");

    const noEncontrada = reducir(
      reducir(estadoInicial(), { tipo: "buscar", numero: "T-404" }).estado,
      { tipo: "respuestaTicket", status: 404, busqueda: 1, json: {} },
    );
    expect(vistaDe(noEncontrada.estado, (c) => `$${c}`).status).toBe("No hay un ticket con ese número.");
  });
});
