import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pillsPanel, moduloIndice, MODULOS_INDICE, BARRA_TABLERO, ENTRADAS_MAS } from "../src/lib/panel-modulos.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

const COMPONENTES_PANEL = readdirSync(join(RAIZ, "src/components/panel"))
  .filter((f) => f.endsWith(".astro"))
  .map((f) => `src/components/panel/${f}`);
const fuentePanel = (): string => [leer("src/pages/panel.astro"), ...COMPONENTES_PANEL.map(leer)].join("\n");

const PANTALLAS = [
  "src/pages/panel/caja.astro",
  "src/pages/panel/stock.astro",
  "src/pages/panel/precios.astro",
  "src/pages/panel/configuracion.astro",
  "src/pages/panel/proveedores.astro",
  "src/pages/panel/fiado.astro",
  "src/pages/panel/devoluciones.astro",
  "src/pages/panel/consumos.astro",
  "src/pages/panel/pagos.astro",
  "src/pages/panel/reportes.astro",
  "src/pages/panel/alertas/umbrales.astro",
  "src/pages/panel/alertas/destinatarios.astro",
  "src/pages/panel/bot/config.astro",
  "src/pages/panel/bot/historial.astro",
  "src/pages/panel/plan.astro",
  "src/pages/panel/ventas-pendientes.astro",
] as const;

// P1-39 counts + P1-63 tickets/returns: pantallas reales ya llaman esas rutas.
const API_PERMITIDA =
  /^\/api\/(cash\/|products|lots|locations(?:\/|$)|stock\/|prices\/|suppliers|purchase-orders|supplier-invoices\/|credit\/|service-accounts|utility-bills\/|payment-orders(?:\/|$)|payees|email-drafts(?:\/|$)|analytics\/|alertas\/(destinatarios|historial)|bot-modulos|plan\/|sync\/|whatsapp\/(vinculos|vincular-code|desvincular|historial)|tickets|returns|counts(?:\/|$|\?))/;

function archivoDeHref(href: string): string | null {
  const ruta = href.split("?")[0] ?? "";
  if (!ruta.startsWith("/")) return null;
  const rel = ruta === "/" ? "index" : ruta.slice(1);
  const candidatos = [join("src", "pages", `${rel}.astro`), join("src", "pages", rel, "index.astro")];
  return candidatos.find((c) => existsSync(join(RAIZ, c))) ?? null;
}

function urlsFetch(src: string): string[] {
  return [...src.matchAll(/fetch\(\s*"([^"]+)"/g)]
    .map((m) => m[1])
    .filter((u): u is string => u !== undefined);
}

describe("panel: cada pill resuelve a una página real", () => {
  it("NavTablero arma la barra de cinco desde el módulo compartido, sin anclas #", () => {
    const nav = leer("src/components/panel/NavTablero.astro");
    expect(nav).toContain("BARRA_TABLERO");
    expect(nav).toContain("gruposMasVisibles");
    for (const label of ["Inicio", "Productos", "Vender", "Fiado", "Más"]) {
      expect(BARRA_TABLERO.map((a) => a.label)).toContain(label);
    }
    expect(fuentePanel()).not.toMatch(/href:\s*"#/);
    expect(nav).not.toContain("/panel/clientes");
  });

  it("venta usa la misma nav y caja esconde el saldo sin permiso", () => {
    const venta = leer("src/pages/venta.astro");
    expect(venta).toContain("<NavTablero");
    expect(venta).toContain("puedeVerSaldoCaja");
    expect(venta).toContain("puedeCrearProductos");
    expect(venta).toContain('id="cobrar"');
    const caja = leer("src/pages/panel/caja.astro");
    expect(caja).toContain('id="saldo-caja"');
    expect(caja).toContain("puedeVerSaldoCaja");
    const stock = leer("src/pages/panel/stock.astro");
    expect(stock).not.toContain("data-puede-crear");
    expect(stock).toContain('<option value="agregar">Agregar producto</option>');
    expect(stock).toContain('id="codigo-producto"');
  });

  it("spec 433 T2: el formulario de importar es visible para el Empleado (rojo si vuelve el gate)", () => {
    const importar = leer("src/pages/panel/stock/importar.astro");
    expect(importar).toContain('<form id="form-importar">');
    expect(importar).not.toContain("hidden={!puedeCrear}");
    expect(importar).not.toContain("No tenés permiso para dar de alta productos.");
  });

  it("cada destino de Más existe como página", () => {
    const faltantes = ENTRADAS_MAS.filter((e) => !e.dialogo)
      .map((e) => e.href)
      .filter((h) => archivoDeHref(h) === null);
    expect(faltantes).toEqual([]);
  });

  it("todo href de pillsPanel existe como archivo de página", () => {
    const faltantes = pillsPanel("dashboard")
      .map((p) => p.href)
      .filter((h) => archivoDeHref(h) === null);
    expect(faltantes).toEqual([]);
  });

  it("cada ancla interna del panel tiene su id en la composición", () => {
    const panel = fuentePanel();
    const anclas = [...panel.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    const ids = new Set([...panel.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const muertas = anclas.filter((a): a is string => a !== undefined && !ids.has(a));
    expect(muertas).toEqual([]);
  });

  it("existen las pantallas nuevas y el placeholder", () => {
    for (const f of [...PANTALLAS, "src/pages/panel/pronto.astro"]) {
      expect(existsSync(join(RAIZ, f)), f).toBe(true);
    }
  });

  it("los enlaces ↗ de los módulos apuntan a /panel/<modulo>, no a anclas", () => {
    const panel = fuentePanel();
    const modulos = ["caja", "stock", "precios", "proveedores", "consumos", "fiado", "reportes"] as const;
    for (const m of modulos) {
      expect(panel, m).toContain(`href={hrefModulo("${m}")}`);
      expect(panel, m).not.toContain(`href="#${m}"`);
    }
  });
});

describe("pantallas de módulo: solo APIs existentes, tokens y táctil", () => {
  it("cada pantalla llama solo APIs permitidas", () => {
    for (const f of PANTALLAS) {
      const urls = urlsFetch(leer(f));
      expect(urls.length, f).toBeGreaterThan(0);
      expect(
        urls.filter((u) => !API_PERMITIDA.test(u)),
        f,
      ).toEqual([]);
    }
  });

  it("devoluciones.astro no arma sale_id ni Idempotency-Key", () => {
    const src = leer("src/pages/panel/devoluciones.astro");
    expect(src).not.toContain("sale_id");
    expect(src).not.toContain("Idempotency-Key");
    expect(src).toContain('fetch("/api/tickets?incluir_devoluciones=1&numero="');
    expect(src).toContain('fetch("/api/returns"');
  });

  it("el shell usa tokens de Tema Papel y ninguna pantalla tiene colores hardcodeados", () => {
    expect(leer("src/components/panel/PanelShell.astro")).toContain("var(--color-");
    for (const f of PANTALLAS) {
      const sinTokens = leer(f).replace(/var\(--color-[^)]*\)/g, "");
      expect(sinTokens, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });

  it("el shell ofrece táctil >=44px y layout responsive", () => {
    const shell = leer("src/components/panel/PanelShell.astro");
    expect(shell).toContain("min-height: 44px");
    expect(shell).toContain("@media");
  });

  it("el placeholder respeta ?m y no llama APIs", () => {
    const src = leer("src/pages/panel/pronto.astro");
    expect(src).toContain('searchParams.get("m")');
    expect(urlsFetch(src)).toEqual([]);
  });

  it("umbrales de alerta ya no se enlaza desde stock: queda en Más y en la tarjeta de stock", () => {
    const destino = "/panel/alertas/umbrales";
    expect(archivoDeHref(destino)).toBe("src/pages/panel/alertas/umbrales.astro");
    const stock = leer("src/pages/panel/stock.astro");
    expect(stock).not.toContain(destino);
    expect(leer("src/components/panel/StockCard.astro")).toContain(`href="${destino}"`);
  });

  it("el historial de alertas se enlaza desde la tarjeta y desde umbrales", () => {
    const destino = "/panel/alertas/historial";
    expect(archivoDeHref(destino)).toBe("src/pages/panel/alertas/historial.astro");
    expect(leer("src/components/panel/AlertasCard.astro")).toContain(`href="${destino}"`);
    expect(leer("src/pages/panel/alertas/umbrales.astro")).toContain(`href="${destino}"`);
    expect(MODULOS_INDICE.map((m) => m.href)).not.toContain(destino);
  });

  it("ajustes enlaza Gmail y la delegación ARCA fuera del índice de plan", () => {
    const gmail = "/panel/integraciones";
    const arca = "/panel/fiscal/delegacion";
    expect(archivoDeHref(gmail)).toBe("src/pages/panel/integraciones.astro");
    expect(archivoDeHref(arca)).toBe("src/pages/panel/fiscal/delegacion.astro");
    const ajustes = leer("src/components/panel/AjustesCard.astro");
    expect(ajustes).toContain(`href="${gmail}"`);
    expect(ajustes).toContain(`href="${arca}"`);
    const hrefs = MODULOS_INDICE.map((m) => m.href);
    expect(hrefs).not.toContain(gmail);
    expect(hrefs).not.toContain(arca);
  });

  it("stock.astro no muestra la palabra centavos al usuario", () => {
    const src = leer("src/pages/panel/stock.astro");
    const markup = src.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]*>/g, " ");
    expect(markup).not.toMatch(/centavos/i);
    const scripts = [...src.matchAll(/<script[\s\S]*?<\/script>/gi)].map((m) => m[0]).join("\n");
    const textos = [...scripts.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)].map(
      (m) => m[1] ?? m[2] ?? m[3] ?? "",
    );
    expect(textos.filter((t) => /centavos/i.test(t))).toEqual([]);
  });

  it("precios.astro muestra montos en pesos y no la palabra centavos al usuario", () => {
    const src = leer("src/pages/panel/precios.astro");
    const markup = src.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]*>/g, " ");
    expect(markup).not.toMatch(/centavos/i);
    const scripts = [...src.matchAll(/<script[\s\S]*?<\/script>/gi)].map((m) => m[0]).join("\n");
    const textos = [...scripts.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)].map(
      (m) => m[1] ?? m[2] ?? m[3] ?? "",
    );
    expect(textos.filter((t) => /centavos/i.test(t))).toEqual([]);
    expect(src).toContain("formatearPesos");
  });

  it("proveedores cierra la orden creada en la misma pantalla", () => {
    const src = leer("src/pages/panel/proveedores.astro");
    expect(src).toContain('id="oc-cerrar-form"');
    expect(src).toContain('data-campo="order_id"');
    expect(src).toContain('data-campo="quien"');
    expect(src).toContain('$("oc-cerrar-id").value = j.order_id');
    const inicio = src.indexOf('fetch("/api/purchase-orders/close"');
    expect(inicio).toBeGreaterThan(-1);
    const bloque = src.slice(inicio, inicio + 450);
    expect(bloque).toContain('"Content-Type": "application/json"');
    expect(bloque).not.toContain("Idempotency-Key");
    expect(src.slice(Math.max(0, inicio - 700), inicio)).toContain("confirmar(");
  });

  it("proveedores registra el pago desde la cuenta del proveedor", () => {
    const src = leer("src/pages/panel/proveedores.astro");
    expect(src).toContain('id="pago-form"');
    for (const campo of ["supplier_cuit", "monto_centavos", "metodo", "fecha_iso", "creado_por", "factura_id"]) {
      expect(src).toContain(`data-campo="${campo}"`);
    }
    const desdeCuenta = src.indexOf("const cargarCuenta");
    const hastaBuscar = src.indexOf('$("cta-buscar")', desdeCuenta);
    expect(hastaBuscar).toBeGreaterThan(desdeCuenta);
    expect(src.slice(desdeCuenta, hastaBuscar)).toContain('$("pago-cuit").value = cuit');
    const inicio = src.indexOf('fetch("/api/supplier-invoices/payments"');
    expect(inicio).toBeGreaterThan(-1);
    const bloque = src.slice(inicio, inicio + 520);
    expect(bloque).toContain('"Content-Type": "application/json"');
    expect(bloque).toContain("Idempotency-Key");
    expect(src.slice(Math.max(0, inicio - 900), inicio)).toContain("confirmar(");
    expect(src).toContain("El pago supera el saldo de la factura.");
    const despues = src.slice(inicio, inicio + 1400);
    expect(despues).toContain("cargarCuenta(");
  });

  it("ajustes enlaza a /panel/plan y la pantalla muestra el medidor en texto", () => {
    const destino = "/panel/plan";
    expect(archivoDeHref(destino)).toBe("src/pages/panel/plan.astro");
    expect(leer("src/components/panel/AjustesCard.astro")).toContain(`href="${destino}"`);
    const pantalla = leer("src/pages/panel/plan.astro");
    expect(pantalla).toContain('role="meter"');
    expect(pantalla).toContain("aria-valuenow");
    expect(pantalla).toContain("tabular-nums");
    expect(pantalla).toContain("fetch(\"/api/plan/resumen\")");
  });

  it("caja lee y cierra la jornada en /api/cash/close", () => {
    const caja = leer("src/pages/panel/caja.astro");
    expect(caja).toContain('fetch("/api/cash/close?fecha="');
    expect(caja).toContain("fechaAR");
    expect(caja).toContain("Cerrar jornada");
    const bloque = caja.slice(caja.indexOf('$("cierre-enviar").addEventListener'));
    expect(bloque).toContain('fetch("/api/cash/close"');
    expect(bloque).toContain('close_type: "manual"');
    expect(bloque).toContain("Idempotency-Key");
    expect(bloque).toContain('"Content-Type": "application/json"');
  });

  it("la tarjeta de bot enlaza a /panel/bot/config y la pantalla ofrece vincular", () => {
    const destino = moduloIndice("bot").href;
    expect(destino).toBe("/panel/bot/config");
    expect(archivoDeHref(destino)).toBe("src/pages/panel/bot/config.astro");
    expect(leer("src/components/panel/BotModulosCard.astro")).toContain("href={bot.href}");
    const pantalla = leer("src/pages/panel/bot/config.astro");
    expect(pantalla).toContain("Vincular WhatsApp");
    expect(pantalla).toContain("Generar código");
  });
});

describe("panel: sin números demo ni porcentajes inventados", () => {
  it("HeatCard y KpiStrip ya no marcan widgets como demo", () => {
    expect(leer("src/components/panel/HeatCard.astro")).not.toMatch(/demo/i);
    expect(leer("src/components/panel/KpiStrip.astro")).not.toMatch(/demo/i);
  });

  it("la segbar arranca sin porcentajes hardcodeados", () => {
    const kpi = leer("src/components/panel/KpiStrip.astro");
    const inicio = kpi.indexOf('class="segbar"');
    const fin = kpi.indexOf('class="bignums"');
    expect(inicio).toBeGreaterThan(-1);
    expect(fin).toBeGreaterThan(inicio);
    expect(kpi.slice(inicio, fin)).not.toMatch(/\d+%/);
  });
});
