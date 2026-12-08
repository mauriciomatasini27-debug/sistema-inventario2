import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { rolParaNav } from "../src/lib/panel-modulos.js";
import { POST as postPrepararOrden } from "../src/pages/api/payment-orders/prepare.js";
import { redireccionLegacy } from "../src/lib/panel-rutas.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-601: /panel/proveedores con Proveedores · Pagos", () => {
  it("usa Segmented Control y separa Proveedores de Pagos", () => {
    const pagina = leer("src/pages/panel/proveedores.astro");
    expect(pagina).toContain("<SegmentedControl");
    expect(pagina).toContain("Proveedores");
    expect(pagina).toContain("Pagos");
    expect(pagina).toContain("<ProveedoresListado");
    expect(pagina).toContain("<ProveedoresPagos");
    expect(pagina).toContain("esDueno");
  });

  it("conserva alta, cuenta corriente, pagos y órdenes", () => {
    const listado = leer("src/pages/panel/_secciones/ProveedoresListado.astro");
    const pagos = leer("src/pages/panel/_secciones/ProveedoresPagos.astro");
    expect(listado).toContain('id="prov-form"');
    expect(listado).toContain('id="cta-q"');
    expect(pagos).toContain('id="pagos-body"');
    expect(pagos).toContain('id="pago-form"');
    expect(pagos).toContain("data-dueno");
  });

  it("confirmar Ya pagué y cancelar quedan solo para Dueño", () => {
    const pagos = leer("src/pages/panel/_secciones/ProveedoresPagos.astro");
    expect(pagos).toContain('esDuenoActual && (o.estado === "preparada" || o.estado === "vencida")');
    expect(pagos).toContain("confirmar({");
  });

  it("Empleado no ve pago-form: preparar orden queda solo para Dueño", () => {
    const pagos = leer("src/pages/panel/_secciones/ProveedoresPagos.astro");
    const iGate = pagos.indexOf("esDueno && (");
    expect(iGate).toBeGreaterThan(-1);
    expect(pagos.indexOf('id="pago-form"'), "pago-form").toBeGreaterThan(iGate);
  });

  it("rolParaNav devuelve empleado para sesiones no Dueño y prepare exige Idempotency-Key", async () => {
    expect(rolParaNav({ estado: "sesion", rol: "empleado", permisos: [] }).rol).toBe("empleado");
    expect(rolParaNav({ estado: "sin_permiso" }).rol).toBe("empleado");
    expect(rolParaNav({ estado: "sesion", rol: "dueno", permisos: [] }).rol).toBe("dueno");

    const res = (await postPrepararOrden(
      ctx("http://x/api/payment-orders/prepare", {
        method: "POST",
        body: { payee_id: "p-1", concepto: "Test", monto_centavos: 100 },
      }),
    )) as Response;
    expect(res.status).toBe(422);
  });

  it("pagos y cierre de órdenes usan Idempotency-Key y confirmación explícita", () => {
    const listado = leer("src/pages/panel/_secciones/ProveedoresListado.astro");
    expect(listado).toContain("/api/supplier-invoices/payments");
    expect(listado).toContain("/api/purchase-orders/close");
    expect(listado).toContain('"Idempotency-Key"');
    expect(listado).toContain("confirmar(");
  });

  it("/panel/pagos redirige 302 no-store a proveedores?seccion=pagos", () => {
    const res = redireccionLegacy(new URL("http://x/panel/pagos?foo=1", "http://x"));
    const location = new URL(res?.headers.get("Location") ?? "", "http://x");
    expect(res?.status).toBe(302);
    expect(res?.headers.get("Cache-Control")).toBe("no-store");
    expect(location.pathname).toBe("/panel/proveedores");
    expect(location.searchParams.get("seccion")).toBe("pagos");
    expect(location.searchParams.get("foo")).toBe("1");
  });

  it("DS-S23-F9: aplica contratos Tema Papel en proveedores y pagos", () => {
    const pagina = leer("src/pages/panel/proveedores.astro");
    const listado = leer("src/pages/panel/_secciones/ProveedoresListado.astro");
    const pagos = leer("src/pages/panel/_secciones/ProveedoresPagos.astro");

    expect(pagina).toContain("proveedores-contenido");
    expect(listado).toContain('class="btn-secundario"');
    expect(listado).toContain('class="btn-secundario btn-peligro"');
    expect(listado).not.toContain('style="font-family:monospace"');
    expect(listado).toContain("tnum");

    expect(pagos).toContain("tabla-scroll");
    expect(pagos).toContain("var(--tema-linea)");
    expect(pagos).not.toContain("var(--tema-borde)");
    expect(pagos).toContain('desde{" "}');
    expect(pagos).toContain("btn-secundario btn-peligro");
    expect(pagos).toContain("tnum");
  });
});
