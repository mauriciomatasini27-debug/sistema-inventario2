import { describe, expect, it } from "vitest";
import { cifrasDeHerramienta } from "../src/modules/ia/cifras.js";
import { calcularServiciosGastos } from "../src/modules/ia/lecturas.js";
import { reporteDeHerramienta } from "../src/modules/ia/reportes.js";

const AHORA = new Date("2026-10-17T15:00:00.000Z");

describe("IA-S8 servicios_gastos (dominio puro)", () => {
  it("calcula totales del mes actual, vencidas y próximos vencimientos", () => {
    const res = calcularServiciosGastos({
      ahora: AHORA,
      cuentas: [
        { id: "c-luz", servicio: "luz", proveedor: "Edenor", alias: "Local" },
        { id: "c-gas", servicio: "gas", proveedor: "Metrogas", alias: null },
        { id: "c-net", servicio: "internet", proveedor: "Fibertel", alias: "Fibra" },
      ],
      facturas: [
        {
          id: "f-1",
          accountId: "c-luz",
          periodo: "2026-10",
          vencimiento: "2026-10-20",
          montoCentavos: 4500000n,
          estado: "pendiente",
        },
        {
          id: "f-2",
          accountId: "c-gas",
          periodo: "2026-10",
          vencimiento: "2026-10-10",
          montoCentavos: 1800000n,
          estado: "pagada",
        },
        {
          id: "f-3",
          accountId: "c-net",
          periodo: "2026-09",
          vencimiento: "2026-09-25",
          montoCentavos: 2200000n,
          estado: "pendiente",
        },
        {
          id: "f-4",
          accountId: "c-luz",
          periodo: "2026-11",
          vencimiento: "2026-11-10",
          montoCentavos: 5000000n,
          estado: "pendiente",
        },
      ],
      params: {},
    });

    expect(res.periodo).toEqual({ desde: "2026-10-01", hasta: "2026-10-31" });
    expect(res.hoyIso).toBe("2026-10-17");
    expect(res.totalPeriodoCentavos).toBe("6300000");
    expect(res.pagadoPeriodoCentavos).toBe("1800000");
    expect(res.cantidadFacturasPeriodo).toBe(2);
    expect(res.pendienteTotalCentavos).toBe("11700000");
    expect(res.vencidoTotalCentavos).toBe("2200000");
    expect(res.cantidadProximas).toBe(1);
    expect(res.cantidadVencidas).toBe(1);
    expect(res.proximosVencimientos).toEqual([
      {
        id: "f-1",
        servicio: "luz",
        proveedor: "Edenor",
        alias: "Local",
        periodo: "2026-10",
        vencimiento: "2026-10-20",
        diasParaVencer: 3,
        montoCentavos: "4500000",
        estado: "pendiente",
      },
    ]);
    expect(res.facturasVencidas).toEqual([
      {
        id: "f-3",
        servicio: "internet",
        proveedor: "Fibertel",
        alias: "Fibra",
        periodo: "2026-09",
        vencimiento: "2026-09-25",
        diasParaVencer: -22,
        montoCentavos: "2200000",
        estado: "vencida",
      },
    ]);
    expect(res.porServicio).toEqual([
      {
        servicio: "luz",
        cantidadFacturas: 1,
        totalCentavos: "4500000",
        pagadoCentavos: "0",
        pendienteCentavos: "4500000",
      },
      {
        servicio: "gas",
        cantidadFacturas: 1,
        totalCentavos: "1800000",
        pagadoCentavos: "1800000",
        pendienteCentavos: "0",
      },
    ]);
  });

  it("filtra por servicio o proveedor y soporta rango explícito y estado vacío", () => {
    const res = calcularServiciosGastos({
      ahora: AHORA,
      cuentas: [
        { id: "c-luz", servicio: "luz", proveedor: "Edenor", alias: null },
        { id: "c-gas", servicio: "gas", proveedor: "Metrogas", alias: null },
      ],
      facturas: [
        {
          id: "f-1",
          accountId: "c-luz",
          periodo: "2026-09",
          vencimiento: "2026-09-20",
          montoCentavos: 3000000n,
          estado: "pagada",
        },
        {
          id: "f-2",
          accountId: "c-gas",
          periodo: "2026-09",
          vencimiento: "2026-09-22",
          montoCentavos: 1200000n,
          estado: "pagada",
        },
      ],
      params: { desde: "2026-09-01", hasta: "2026-09-30", servicio: "edenor" },
    });

    expect(res.totalPeriodoCentavos).toBe("3000000");
    expect(res.cantidadFacturasPeriodo).toBe(1);
    expect(res.porServicio).toHaveLength(1);
    expect(res.porServicio[0]?.servicio).toBe("luz");

    const vacio = calcularServiciosGastos({
      ahora: AHORA,
      cuentas: [],
      facturas: [],
      params: {},
    });
    expect(vacio.totalPeriodoCentavos).toBe("0");
    expect(vacio.pendienteTotalCentavos).toBe("0");
    expect(vacio.porServicio).toEqual([]);
    expect(vacio.proximosVencimientos).toEqual([]);
    expect(vacio.facturasVencidas).toEqual([]);
  });

  it("genera cifras estructuradas en ARS y deep-link a /panel/servicios", () => {
    const res = calcularServiciosGastos({
      ahora: AHORA,
      cuentas: [{ id: "c-luz", servicio: "luz", proveedor: "Edenor", alias: null }],
      facturas: [
        {
          id: "f-1",
          accountId: "c-luz",
          periodo: "2026-10",
          vencimiento: "2026-10-20",
          montoCentavos: 4500000n,
          estado: "pendiente",
        },
      ],
      params: {},
    });

    expect(cifrasDeHerramienta("servicios_gastos", res)).toEqual([
      { etiqueta: "Total del período", valor: "$ 45.000,00" },
      { etiqueta: "Pagado en período", valor: "$ 0,00" },
      { etiqueta: "Pendiente total", valor: "$ 45.000,00" },
      { etiqueta: "Próximos vencimientos", valor: "1" },
      { etiqueta: "luz", valor: "$ 45.000,00" },
    ]);
    expect(reporteDeHerramienta("servicios_gastos")).toEqual({
      href: "/panel/servicios",
      etiqueta: "servicios",
    });
  });

  it("imputa por periodo aunque el vencimiento caiga en el mes siguiente", () => {
    const res = calcularServiciosGastos({
      ahora: AHORA,
      cuentas: [{ id: "c-luz", servicio: "luz", proveedor: "Edenor", alias: null }],
      facturas: [
        {
          id: "f-oct",
          accountId: "c-luz",
          periodo: "2026-10",
          vencimiento: "2026-11-05",
          montoCentavos: 3100000n,
          estado: "pendiente",
        },
      ],
      params: {},
    });

    expect(res.totalPeriodoCentavos).toBe("3100000");
    expect(res.cantidadFacturasPeriodo).toBe(1);
    expect(res.porServicio[0]?.totalCentavos).toBe("3100000");
  });
});
