import { describe, expect, it } from "vitest";
import {
  resolverSeccionServicios,
  segmentosServicios,
} from "../src/lib/panel-servicios.js";

describe("panel/servicios — sección y Segmented Control", () => {
  it("muestra Facturas por defecto para Dueño y Empleado", () => {
    expect(resolverSeccionServicios(null, true)).toBe("facturas");
    expect(resolverSeccionServicios(null, false)).toBe("facturas");
    expect(resolverSeccionServicios("otra", true)).toBe("facturas");
  });

  it("permite Conexiones al Dueño y cae limpiamente en Facturas para Empleado", () => {
    expect(resolverSeccionServicios("conexiones", true)).toBe("conexiones");
    expect(resolverSeccionServicios("conexiones", false)).toBe("facturas");
  });

  it("arma Segmented Control con Facturas · Conexiones para Dueño y solo Facturas para Empleado", () => {
    const segDueno = segmentosServicios(true, "conexiones");
    expect(segDueno).toEqual([
      {
        valor: "facturas",
        etiqueta: "Facturas",
        href: "/panel/servicios?seccion=facturas",
        activo: false,
      },
      {
        valor: "conexiones",
        etiqueta: "Conexiones",
        href: "/panel/servicios?seccion=conexiones",
        activo: true,
      },
    ]);

    const segEmpleado = segmentosServicios(false, "facturas");
    expect(segEmpleado).toEqual([
      {
        valor: "facturas",
        etiqueta: "Facturas",
        href: "/panel/servicios?seccion=facturas",
        activo: true,
      },
    ]);
  });
});
