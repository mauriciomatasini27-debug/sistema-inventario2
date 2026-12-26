import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  badgeEstadoCobro,
  etiquetaOrigenSuscripcion,
  etiquetaPlanSuscripcion,
  formatearCambioProgramado,
  tieneMercadopagoActivo,
  truncarProveedorRef,
} from "../src/modules/admin/suscripcion-vista.js";

describe("Ticket 11: suscripcion-vista helpers de /admin", () => {
  it("mapea planes canonicos y legacy a etiquetas legibles", () => {
    expect(etiquetaPlanSuscripcion("basico")).toBe("Básico");
    expect(etiquetaPlanSuscripcion("plus")).toBe("Plus");
    expect(etiquetaPlanSuscripcion("pro")).toBe("Pro");
    expect(etiquetaPlanSuscripcion("prueba")).toBe("Prueba");
    expect(etiquetaPlanSuscripcion("base")).toBe("Básico");
    expect(etiquetaPlanSuscripcion("demo")).toBe("Prueba");
    expect(etiquetaPlanSuscripcion(null)).toBe("—");
  });

  it("resuelve los 7 badges de estado de cobro con su clase Tema Papel", () => {
    expect(badgeEstadoCobro({ estado_cobro: "activa", origen: "mercadopago" })).toEqual({
      label: "MP activo",
      cls: "ok",
    });
    expect(badgeEstadoCobro({ estado_cobro: "activa", origen: "manual" })).toEqual({
      label: "Manual",
      cls: "neutro",
    });
    expect(badgeEstadoCobro({ estado_cobro: "pendiente", origen: "mercadopago" })).toEqual({
      label: "Pendiente",
      cls: "pend",
    });
    expect(badgeEstadoCobro({ estado_cobro: "prueba", origen: "manual" })).toEqual({
      label: "Prueba",
      cls: "pend",
    });
    expect(badgeEstadoCobro({ estado_cobro: "gracia", origen: "mercadopago" })).toEqual({
      label: "En gracia",
      cls: "warn",
    });
    expect(badgeEstadoCobro({ estado_cobro: "mora", origen: "mercadopago" })).toEqual({
      label: "Mora",
      cls: "peligro",
    });
    expect(badgeEstadoCobro({ estado_cobro: "cancelada", origen: "manual" })).toEqual({
      label: "Cancelado",
      cls: "neutro",
    });
  });

  it("formatea origen, cambio programado y truncado de proveedor_ref", () => {
    expect(etiquetaOrigenSuscripcion("mercadopago")).toBe("Mercado Pago");
    expect(etiquetaOrigenSuscripcion("manual")).toBe("Manual");

    expect(truncarProveedorRef(null)).toBeNull();
    expect(truncarProveedorRef("")).toBeNull();
    expect(truncarProveedorRef("preapp-123")).toBe("preapp-123");
    expect(truncarProveedorRef("2c93808490abcdef12345678")).toBe("2c938084…345678");

    expect(formatearCambioProgramado({ plan_programado: null, fecha_cambio: null })).toBeNull();
    expect(
      formatearCambioProgramado({
        plan_programado: "basico",
        fecha_cambio: "2027-02-01T03:00:00.000Z",
      }),
    ).toBe("Cambia a Básico el 2027-02-01");
  });

  it("detecta preaprobacion activa en Mercado Pago solo para activa o gracia", () => {
    expect(tieneMercadopagoActivo({ origen: "mercadopago", estado_cobro: "activa" })).toBe(true);
    expect(tieneMercadopagoActivo({ origen: "mercadopago", estado_cobro: "gracia" })).toBe(true);
    expect(tieneMercadopagoActivo({ origen: "mercadopago", estado_cobro: "mora" })).toBe(false);
    expect(tieneMercadopagoActivo({ origen: "mercadopago", estado_cobro: "cancelada" })).toBe(false);
    expect(tieneMercadopagoActivo({ origen: "mercadopago", estado_cobro: "pendiente" })).toBe(false);
    expect(tieneMercadopagoActivo({ origen: "manual", estado_cobro: "activa" })).toBe(false);
    expect(tieneMercadopagoActivo(null)).toBe(false);
  });
});

describe("Ticket 11: cableado en src/pages/admin.astro", () => {
  const html = readFileSync("src/pages/admin.astro", "utf8");

  it("importa y usa los helpers de suscripcion-vista en tabla y drawer", () => {
    expect(html).toContain("suscripcion-vista.js");
    expect(html).toContain("etiquetaPlanSuscripcion");
    expect(html).toContain("badgeEstadoCobro");
    expect(html).toContain("etiquetaOrigenSuscripcion");
    expect(html).toContain("truncarProveedorRef");
    expect(html).toContain("tieneMercadopagoActivo");
    expect(html).toContain("formatearCambioProgramado");
  });

  it("incluye campos del drawer, boton copiar, advertencia MP y tokens Tema Papel", () => {
    expect(html).toContain('id="plan-mp-aviso"');
    expect(html).toContain("data-copiar");
    expect(html).toContain("Origen");
    expect(html).toContain("Próximo cobro");
    expect(html).toContain("Cambio programado");
    expect(html).toContain("Ref. proveedor");
    expect(html).toContain(":global(.neutro) { background: var(--tema-linea); color: var(--tema-texto); }");
    expect(html).toContain("overscroll-behavior: contain");
  });
});
