import { describe, expect, it } from "vitest";
import { calcularComprasProveedores } from "../src/modules/ia/lecturas.js";
import { cifrasDeHerramienta } from "../src/modules/ia/cifras.js";
import { reporteDeHerramienta } from "../src/modules/ia/reportes.js";

const AHORA = new Date("2026-10-17T15:00:00.000Z");

describe("IA-S7 compras_proveedores (dominio puro)", () => {
  it("calcula totales del mes actual, saldo pendiente y excluye facturas compensadas con nota_credito", () => {
    const res = calcularComprasProveedores({
      ahora: AHORA,
      proveedores: [
        { cuit: "30711111111", nombre: "Distribuidora Sur" },
        { cuit: "30722222222", nombre: "Lácteos Norte" },
      ],
      facturas: [
        {
          id: "f-1",
          supplierCuit: "30711111111",
          nombreProveedor: "Distribuidora Sur",
          tipo: "factura",
          fechaIso: "2026-10-05",
          totalCentavos: 50000n,
          compensatoriaDe: null,
        },
        {
          id: "f-2",
          supplierCuit: "30711111111",
          nombreProveedor: "Distribuidora Sur",
          tipo: "factura",
          fechaIso: "2026-10-10",
          totalCentavos: 30000n,
          compensatoriaDe: null,
        },
        {
          id: "nc-2",
          supplierCuit: "30711111111",
          nombreProveedor: "Distribuidora Sur",
          tipo: "nota_credito",
          fechaIso: "2026-10-11",
          totalCentavos: 30000n,
          compensatoriaDe: "f-2",
        },
        {
          id: "f-3",
          supplierCuit: "30722222222",
          nombreProveedor: "Lácteos Norte",
          tipo: "factura",
          fechaIso: "2026-09-20",
          totalCentavos: 20000n,
          compensatoriaDe: null,
        },
      ],
      pagos: [
        {
          facturaId: "f-1",
          supplierCuit: "30711111111",
          montoCentavos: 15000n,
        },
        {
          facturaId: "f-2",
          supplierCuit: "30711111111",
          montoCentavos: 10000n,
        },
      ],
      params: {},
    });

    expect(res.periodo).toEqual({ desde: "2026-10-01", hasta: "2026-10-17" });
    expect(res.totalCompradoCentavos).toBe("50000");
    expect(res.cantidadFacturas).toBe(1);
    // Saldo pendiente incluye f-1 (50000 - 15000 = 35000) + f-3 de septiembre (20000) = 55000
    expect(res.saldoPendienteCentavos).toBe("55000");
    expect(res.porProveedor).toEqual([
      {
        cuit: "30711111111",
        nombre: "Distribuidora Sur",
        totalCompradoCentavos: "50000",
        cantidadFacturas: 1,
        saldoPendienteCentavos: "35000",
      },
      {
        cuit: "30722222222",
        nombre: "Lácteos Norte",
        totalCompradoCentavos: "0",
        cantidadFacturas: 0,
        saldoPendienteCentavos: "20000",
      },
    ]);
    expect(res.facturasPendientes).toHaveLength(2);
    expect(res.comprasRecientes.map((c) => c.id)).toEqual(["f-1", "f-3"]);
  });

  it("filtra por proveedor (nombre o CUIT) y por rango de fechas explícito", () => {
    const res = calcularComprasProveedores({
      ahora: AHORA,
      proveedores: [
        { cuit: "30711111111", nombre: "Distribuidora Sur" },
        { cuit: "30722222222", nombre: "Lácteos Norte" },
      ],
      facturas: [
        {
          id: "f-1",
          supplierCuit: "30711111111",
          nombreProveedor: "Distribuidora Sur",
          tipo: "factura",
          fechaIso: "2026-09-15",
          totalCentavos: 40000n,
          compensatoriaDe: null,
        },
        {
          id: "f-2",
          supplierCuit: "30722222222",
          nombreProveedor: "Lácteos Norte",
          tipo: "factura",
          fechaIso: "2026-09-16",
          totalCentavos: 25000n,
          compensatoriaDe: null,
        },
      ],
      pagos: [],
      params: {
        proveedor: "lácteos",
        desde: "2026-09-01",
        hasta: "2026-09-30",
      },
    });

    expect(res.periodo).toEqual({ desde: "2026-09-01", hasta: "2026-09-30" });
    expect(res.totalCompradoCentavos).toBe("25000");
    expect(res.cantidadFacturas).toBe(1);
    expect(res.saldoPendienteCentavos).toBe("25000");
    expect(res.porProveedor).toHaveLength(1);
    expect(res.porProveedor[0]?.cuit).toBe("30722222222");
  });

  it("devuelve estado vacío limpio cuando no hay compras o no coincide el proveedor", () => {
    const res = calcularComprasProveedores({
      ahora: AHORA,
      proveedores: [{ cuit: "30711111111", nombre: "Distribuidora Sur" }],
      facturas: [],
      pagos: [],
      params: { proveedor: "Inexistente" },
    });

    expect(res.totalCompradoCentavos).toBe("0");
    expect(res.cantidadFacturas).toBe(0);
    expect(res.saldoPendienteCentavos).toBe("0");
    expect(res.porProveedor).toEqual([]);
    expect(res.facturasPendientes).toEqual([]);
    expect(res.comprasRecientes).toEqual([]);
  });

  it("formatea cifras estructuradas en ARS y deep-link a /panel/proveedores", () => {
    const cifras = cifrasDeHerramienta("compras_proveedores", {
      totalCompradoCentavos: "50000",
      saldoPendienteCentavos: "35000",
      cantidadFacturas: 2,
      porProveedor: [
        {
          cuit: "30711111111",
          nombre: "Distribuidora Sur",
          totalCompradoCentavos: "50000",
          saldoPendienteCentavos: "35000",
        },
      ],
    });

    expect(cifras).toEqual([
      { etiqueta: "Total comprado", valor: "$ 500,00" },
      { etiqueta: "Saldo pendiente", valor: "$ 350,00" },
      { etiqueta: "Facturas", valor: "2" },
      { etiqueta: "Distribuidora Sur", valor: "$ 500,00 (pend. $ 350,00)" },
    ]);
    expect(reporteDeHerramienta("compras_proveedores")).toEqual({
      href: "/panel/proveedores",
      etiqueta: "proveedores",
    });
  });
});
