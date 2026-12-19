import { describe, expect, it } from "vitest";
import {
  CATALOGO_CATEGORIAS_CAJA,
  GRUPOS_CONTABLES,
  es_categoria_caja,
  es_gasto_fijo,
  grupo_contable_de,
} from "../src/modules/cash/caja.js";
import {
  categoria_caja_de_orden,
  confirmar_pago,
  normalizar_categoria_orden,
  preparar_orden,
  type PaymentOrder,
} from "../src/modules/payments/ordenes.js";
import type { Payee } from "../src/modules/payments/beneficiarios.js";
import { prepareOrderSchema } from "../src/lib/validation.js";

describe("ADR-0142 T2: catálogo cerrado de categorías y Grupo contable", () => {
  it("clasifica cada categoría de egreso en su Grupo contable exacto", () => {
    expect(grupo_contable_de("pago_proveedor")).toBe("mercaderia");
    expect(grupo_contable_de("sin_factura")).toBe("mercaderia");

    for (const cat of [
      "luz",
      "gas",
      "agua",
      "internet",
      "telefono",
      "alquiler",
      "tasas_municipales",
      "arca",
      "servicios",
      "sueldos",
      "gasto_operativo",
    ] as const) {
      expect(grupo_contable_de(cat)).toBe("gasto_fijo");
      expect(es_gasto_fijo(cat)).toBe(true);
    }

    expect(grupo_contable_de("iibb")).toBe("variable_venta");
    expect(grupo_contable_de("retiro_dueno")).toBe("retiro_dueno");
  });

  it("incluye categorías operativas/internas en el catálogo cerrado pero fuera de gasto_fijo", () => {
    const operativas = [
      "venta",
      "venta_mostrador",
      "cobro_fiado",
      "devolucion_venta",
      "reversion",
      "vencimiento",
      "retiro_caja",
    ] as const;

    for (const cat of operativas) {
      expect(es_categoria_caja(cat)).toBe(true);
      expect(CATALOGO_CATEGORIAS_CAJA.has(cat)).toBe(true);
      expect(grupo_contable_de(cat)).toBe("sin_grupo");
      expect(es_gasto_fijo(cat)).toBe(false);
    }
  });

  it("excluye mercaderia, variable_venta y retiro_dueno de gastos fijos y resuelve históricas a sin_grupo", () => {
    expect(es_gasto_fijo("pago_proveedor")).toBe(false);
    expect(es_gasto_fijo("sin_factura")).toBe(false);
    expect(es_gasto_fijo("iibb")).toBe(false);
    expect(es_gasto_fijo("retiro_dueno")).toBe(false);

    for (const historica of ["manual", "general", "caja_chica", "sueldo_mensual", "impuestos", "toString", "constructor", ""]) {
      expect(es_categoria_caja(historica)).toBe(false);
      expect(grupo_contable_de(historica)).toBe("sin_grupo");
      expect(es_gasto_fijo(historica)).toBe(false);
    }

    // Fuente única de verdad: las 15 categorías de egreso + 7 operativas = 22
    expect(Object.keys(GRUPOS_CONTABLES)).toHaveLength(15);
    expect(CATALOGO_CATEGORIAS_CAJA.size).toBe(22);
  });
});

describe("ADR-0142 T2: categorías en órdenes de pago (arca, iibb, pago_proveedores, sin_factura)", () => {
  const payee: Payee = {
    id: "pay-1",
    tipo: "proveedor",
    nombre: "ARCA / Rentas",
    medioPreferido: "Transferencia",
    activo: true,
  };
  const payees = new Map([[payee.id, payee]]);

  it("reemplaza impuestos por arca e iibb en prepareOrderSchema y preparar_orden", () => {
    const base = {
      payee_id: "pay-1",
      concepto: "Monotributo",
      monto_centavos: 10000,
      vence_el_ms: Date.UTC(2026, 11, 25),
      medio_sugerido: "Transferencia" as const,
      instruccion: "transferencia" as const,
      creado_por: "dueno-1",
    };

    expect(prepareOrderSchema.safeParse({ ...base, categoria: "arca" }).success).toBe(true);
    expect(prepareOrderSchema.safeParse({ ...base, categoria: "iibb" }).success).toBe(true);
    expect(prepareOrderSchema.safeParse({ ...base, categoria: "impuestos" }).success).toBe(false);

    const arca = preparar_orden({
      idempotencyKey: "k-arca",
      id: "ord-arca",
      numero: "OP-10",
      payeeId: payee.id,
      payees,
      concepto: "Monotributo",
      montoCentavos: 10000n,
      venceElMs: Date.UTC(2026, 11, 25),
      medioSugerido: "Transferencia",
      instruccion: "transferencia",
      categoria: "arca",
      creadoPor: "dueno-1",
      origen: "web",
      ahoraMs: Date.UTC(2026, 11, 19),
      vistos: new Map(),
    });
    expect(arca.ok).toBe(true);
    if (arca.ok) expect(arca.orden.categoria).toBe("arca");

    const iibb = preparar_orden({
      idempotencyKey: "k-iibb",
      id: "ord-iibb",
      numero: "OP-11",
      payeeId: payee.id,
      payees,
      concepto: "Ingresos Brutos",
      montoCentavos: 10000n,
      venceElMs: Date.UTC(2026, 11, 25),
      medioSugerido: "Transferencia",
      instruccion: "transferencia",
      categoria: "iibb",
      creadoPor: "dueno-1",
      origen: "web",
      ahoraMs: Date.UTC(2026, 11, 19),
      vistos: new Map(),
    });
    expect(iibb.ok).toBe(true);
    if (iibb.ok) expect(iibb.orden.categoria).toBe("iibb");

    const rechazada = preparar_orden({
      idempotencyKey: "k-imp",
      id: "ord-imp",
      numero: "OP-12",
      payeeId: payee.id,
      payees,
      concepto: "Impuesto viejo",
      montoCentavos: 10000n,
      venceElMs: Date.UTC(2026, 11, 25),
      medioSugerido: "Transferencia",
      instruccion: "transferencia",
      categoria: "impuestos" as unknown as PaymentOrder["categoria"],
      creadoPor: "dueno-1",
      origen: "web",
      ahoraMs: Date.UTC(2026, 11, 19),
      vistos: new Map(),
    });
    expect(rechazada.ok).toBe(false);
    if (!rechazada.ok) expect(rechazada.status).toBe(422);
  });

  it("interpreta impuestos histórico como arca, mapea pago_proveedores a pago_proveedor y conserva sin_factura", () => {
    expect(normalizar_categoria_orden("impuestos")).toBe("arca");
    expect(normalizar_categoria_orden("arca")).toBe("arca");
    expect(normalizar_categoria_orden("iibb")).toBe("iibb");

    expect(categoria_caja_de_orden("impuestos")).toBe("arca");
    expect(categoria_caja_de_orden("pago_proveedores")).toBe("pago_proveedor");
    expect(categoria_caja_de_orden("sin_factura")).toBe("sin_factura");
    expect(categoria_caja_de_orden("iibb")).toBe("iibb");

    expect(grupo_contable_de(categoria_caja_de_orden("impuestos"))).toBe("gasto_fijo");
    expect(grupo_contable_de(categoria_caja_de_orden("pago_proveedores"))).toBe("mercaderia");
    expect(grupo_contable_de(categoria_caja_de_orden("sin_factura"))).toBe("mercaderia");
    expect(grupo_contable_de(categoria_caja_de_orden("iibb"))).toBe("variable_venta");
  });

  it("confirmar_pago emite categoria_id mapeada al catálogo de caja", () => {
    const baseOrden = (categoria: PaymentOrder["categoria"]): PaymentOrder => ({
      id: `ord-${categoria}`,
      numero: "OP-12",
      payeeId: "pay-1",
      tipo: "proveedor",
      concepto: "Pago",
      montoCentavos: 5000n,
      venceElMs: Date.UTC(2026, 11, 25),
      medioSugerido: "Transferencia",
      instruccion: "transferencia",
      categoria,
      nota: "Detalle gasto",
      estado: "preparada",
      version: 1,
      idempotencyKey: `k-${categoria}`,
      eventos: [],
    });

    const cases: Array<[PaymentOrder["categoria"], string]> = [
      ["pago_proveedores", "pago_proveedor"],
      ["sin_factura", "sin_factura"],
      ["arca", "arca"],
      ["iibb", "iibb"],
    ];

    for (const [catOrden, catCaja] of cases) {
      const res = confirmar_pago({
        idempotencyKey: `pay-${catOrden}`,
        orden: baseOrden(catOrden),
        versionEsperada: 1,
        medio: "Transferencia",
        rol: "dueno",
        actor: "dueno-1",
        origen: "web",
        ahoraMs: Date.UTC(2026, 11, 19),
        vistosPagos: new Map(),
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.efecto.egreso.categoria_id).toBe(catCaja);
      }
    }
  });
});
