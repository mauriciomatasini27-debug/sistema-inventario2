import { describe, expect, it } from "vitest";
import {
  construirTarjetasInicio,
  destinoHashLegacyPanel,
  interpretarResumenInicio,
  interpretarSaldoCaja,
  redireccionTemporalPanel,
  resolverInclusionBotInicio,
} from "../src/lib/panel-inicio.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";

describe("PANEL-590: Tarjetas de acceso — orden fijo, roles y plan (SSR)", () => {
  it("devuelve las 9 tarjetas en orden fijo para Dueño cuando Bot está incluido", () => {
    const tarjetas = construirTarjetasInicio({
      rol: "dueno",
      permisos: [],
      botInclusion: { incluida: true, cupo: 100, planId: "basico" },
      enMora: false,
    });

    expect(tarjetas.map((t) => t.id)).toEqual([
      "caja",
      "productos",
      "fiado",
      "reportes",
      "devoluciones",
      "proveedores",
      "servicios",
      "bot",
      "ajustes",
    ]);
    expect(tarjetas.map((t) => t.href)).toEqual([
      "/panel/caja",
      "/panel/productos",
      "/panel/fiado",
      "/panel/reportes",
      "/panel/devoluciones",
      "/panel/proveedores",
      "/panel/servicios",
      "/panel/bot",
      "/panel/ajustes",
    ]);
    expect(tarjetas.find((t) => t.id === "caja")?.estadoInicial).toBe("cargando");
    expect(tarjetas.find((t) => t.id === "productos")?.estadoInicial).toBe("cargando");
    expect(tarjetas.find((t) => t.id === "reportes")?.estadoInicial).toBe("cargando");
    expect(tarjetas.find((t) => t.id === "bot")?.estadoInicial).toBe("listo");
  });

  it("Empleado ve 8 tarjetas sin Ajustes cuando Bot está incluido, y sin Bot cuando está fuera de plan", () => {
    const conBot = construirTarjetasInicio({
      rol: "empleado",
      permisos: ["ver_saldos_caja"],
      botInclusion: { incluida: true, cupo: 100, planId: "basico" },
    });
    expect(conBot).toHaveLength(8);
    expect(conBot.some((t) => t.id === "ajustes")).toBe(false);
    expect(conBot.some((t) => t.id === "bot")).toBe(true);

    const sinBot = construirTarjetasInicio({
      rol: "empleado",
      permisos: [],
      botInclusion: { incluida: false, cupo: null, planId: "basico" },
    });
    expect(sinBot).toHaveLength(7);
    expect(sinBot.some((t) => t.id === "ajustes")).toBe(false);
    expect(sinBot.some((t) => t.id === "bot")).toBe(false);
  });

  it("Caja sin permiso ver_saldos_caja queda en sin_permiso, sin pill ni carga viva", () => {
    const tarjetas = construirTarjetasInicio({
      rol: "empleado",
      permisos: ["registrar_devoluciones"],
      botInclusion: { incluida: true, cupo: null, planId: "plus" },
    });
    const caja = tarjetas.find((t) => t.id === "caja");
    expect(caja?.estadoInicial).toBe("sin_permiso");
    expect(caja?.esViva).toBe(false);
    expect(caja?.pillTexto).toBeNull();
  });

  it("Dueño con Bot fuera de plan ve tarjeta fuera_de_plan navegable con pill de plan, Pausado o Plan", () => {
    const conPlan = construirTarjetasInicio({
      rol: "dueno",
      permisos: [],
      botInclusion: { incluida: false, cupo: null, planId: null },
      nombrePlanRequerido: "Plus",
    });
    const botPlan = conPlan.find((t) => t.id === "bot");
    expect(botPlan?.estadoInicial).toBe("fuera_de_plan");
    expect(botPlan?.href).toBe("/panel/bot");
    expect(botPlan?.pillTexto).toBe("Plus");
    expect(botPlan?.pillConCandado).toBe(true);

    const enMora = construirTarjetasInicio({
      rol: "dueno",
      permisos: [],
      botInclusion: { incluida: false, cupo: null, planId: "basico" },
      enMora: true,
      nombrePlanRequerido: "Básico",
    });
    const botMora = enMora.find((t) => t.id === "bot");
    expect(botMora?.estadoInicial).toBe("fuera_de_plan");
    expect(botMora?.pillTexto).toBe("Pausado");
    expect(botMora?.pillConCandado).toBe(false);

    const sinNombre = construirTarjetasInicio({
      rol: "dueno",
      permisos: [],
      botInclusion: { incluida: false, cupo: null, planId: null },
    });
    expect(sinNombre.find((t) => t.id === "bot")?.pillTexto).toBe("Plan");
  });

  it("resolverInclusionBotInicio hace fail-open ante BaseNoDisponible", async () => {
    const resFailOpen = await resolverInclusionBotInicio("tenant-1", {
      planIncluyeFn: async () => {
        throw new BaseNoDisponible("sin db");
      },
    });
    expect(resFailOpen.incluida).toBe(true);

    const resReal = await resolverInclusionBotInicio("tenant-1", {
      planIncluyeFn: async () => ({ incluida: false, cupo: null, planId: "basico" }),
    });
    expect(resReal).toEqual({ incluida: false, cupo: null, planId: "basico" });
  });

  it("destinoHashLegacyPanel mapea los 3 hashes legacy de /panel", () => {
    expect(destinoHashLegacyPanel("#caja")).toBe("/panel/caja");
    expect(destinoHashLegacyPanel("#fiado")).toBe("/panel/fiado");
    expect(destinoHashLegacyPanel("#reportes")).toBe("/panel/reportes");
    expect(destinoHashLegacyPanel("#otro")).toBeNull();
    expect(destinoHashLegacyPanel("")).toBeNull();
  });
});

describe("PANEL-590: máquina de estados y formato de datos vivos", () => {
  it("interpretarSaldoCaja redondea centavos a pesos enteros antes de elegir tono/texto y usa es-AR compacto sin ellipsis", () => {
    // -40 centavos (-0.40 pesos) -> redondea a 0 pesos => vacio neutro "$0", NO negativo peligro
    const casiCeroNeg = interpretarSaldoCaja({ total: "-40" });
    expect(casiCeroNeg).toEqual({ estado: "vacio", pillTexto: "$0", pillTono: "neutro" });

    // 1540050 centavos -> 15401 pesos -> compacto es-AR sin "..."
    const miles = interpretarSaldoCaja({ total: "1540050" });
    expect(miles.estado).toBe("listo");
    expect(miles.pillTono).toBe("exito");
    expect(miles.pillTexto).not.toContain("...");
    expect(miles.pillTexto).not.toContain("…");
    expect(miles.pillTexto).toMatch(/^\$15[.,]4/);

    // Negativo real (-250000 centavos = -2500 pesos)
    const negativo = interpretarSaldoCaja({ por_medio: { Efectivo: "-250000" } });
    expect(negativo.estado).toBe("listo");
    expect(negativo.pillTono).toBe("peligro");
    expect(negativo.pillTexto).toMatch(/^-\$2[.,]5/);
  });

  it("interpretarResumenInicio deriva Productos (stock_bajo) y Reportes (tickets_hoy)", () => {
    const conDatos = interpretarResumenInicio({ stock_bajo: 3, tickets_hoy: 12 });
    expect(conDatos.productos).toEqual({ estado: "listo", pillTexto: "3 bajos", pillTono: "alerta" });
    expect(conDatos.reportes).toEqual({ estado: "listo", pillTexto: "12 hoy", pillTono: "neutro" });

    const vacio = interpretarResumenInicio({ stock_bajo: 0, tickets_hoy: 0 });
    expect(vacio.productos).toEqual({ estado: "vacio", pillTexto: "Stock OK", pillTono: "neutro" });
    expect(vacio.reportes).toEqual({ estado: "vacio", pillTexto: "0 hoy", pillTono: "neutro" });
  });

  it("redireccionTemporalPanel devuelve 302 no-store preservando query params", () => {
    const res = redireccionTemporalPanel(new URL("http://localhost/panel/productos?foo=1&bar=2"), "/panel/stock");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/panel/stock?foo=1&bar=2");
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const sinQuery = redireccionTemporalPanel(new URL("http://localhost/panel/bot"), "/panel/bot/config");
    expect(sinQuery.headers.get("Location")).toBe("/panel/bot/config");
  });
});
