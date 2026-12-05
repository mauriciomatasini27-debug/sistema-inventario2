import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { GET as getCallback } from "../src/pages/api/integrations/callback.js";
import { PATCH as patchRemitente } from "../src/pages/api/integrations/remitentes.js";
import { resolverSeccionServicios, segmentosServicios } from "../src/lib/panel-servicios.js";
import { redireccionLegacy } from "../src/lib/panel-rutas.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-596: /panel/servicios base y Facturas", () => {
  it("usa Segmented Control Facturas · Conexiones y cae limpio a Facturas para Empleado", () => {
    const pagina = leer("src/pages/panel/servicios.astro");
    expect(pagina).toContain("<SegmentedControl");
    expect(pagina).toContain("segmentosServicios");
    expect(pagina).toContain("<ServiciosFacturas");
    expect(resolverSeccionServicios("conexiones", false)).toBe("facturas");
    expect(segmentosServicios(false, "facturas")).toEqual([
      {
        valor: "facturas",
        etiqueta: "Facturas",
        href: "/panel/servicios?seccion=facturas",
        activo: true,
      },
    ]);
  });

  it("conserva la sección Facturas (ficha Original/Copia Photos, borradores, cuentas, pagos)", () => {
    const facturas = leer("src/pages/panel/_secciones/ServiciosFacturas.astro");
    for (const id of ["ficha-factura", "consumos-borradores", "consumos-cuentas", "pago-form"]) {
      expect(facturas, id).toContain(`id="${id}"`);
    }
    expect(facturas).toContain("Ver copia en Photos");
  });

  it("/panel/consumos redirige a /panel/servicios?seccion=facturas", () => {
    const res = redireccionLegacy(new URL("http://x/panel/consumos?foo=1", "http://x"));
    const location = new URL(res?.headers.get("Location") ?? "", "http://x");
    expect(res?.status).toBe(302);
    expect(res?.headers.get("Cache-Control")).toBe("no-store");
    expect(location.pathname).toBe("/panel/servicios");
    expect(location.searchParams.get("seccion")).toBe("facturas");
    expect(location.searchParams.get("foo")).toBe("1");
  });
});

describe("PANEL-597: /panel/servicios Conexiones", () => {
  it("monta Gmail, remitentes y Photos solo para Dueño", () => {
    const pagina = leer("src/pages/panel/servicios.astro");
    expect(pagina).toContain("<IntegracionGmail");
    expect(pagina).toContain("<RemitentesGmail");
    expect(pagina).toContain("esDuenoRol");
  });

  it("los remitentes usan switches JSON con reversión optimista, sin POST que recargue", () => {
    const remitentes = leer("src/components/panel/RemitentesGmail.astro");
    expect(remitentes).toContain('role="switch"');
    expect(remitentes).toContain("/api/integrations/remitentes");
    expect(remitentes).not.toContain('method="post"');
    expect(remitentes).toContain("aplicar(antes)");
  });

  it("el endpoint de remitentes exige Dueño: sin sesión responde 403", async () => {
    const res = (await patchRemitente(
      ctx("http://x/api/integrations/remitentes", {
        method: "PATCH",
        body: { filtro_id: "f-1", activo: true },
      }),
    )) as Response;
    expect(res.status).toBe(403);
  });

  it("los callbacks OAuth vuelven a Conexiones y las rutas viejas redirigen", async () => {
    const callbackRes = (await getCallback(
      ctx("http://x/api/integrations/callback?error=access_denied"),
    )) as Response;
    expect(callbackRes.status).toBe(303);
    expect(callbackRes.headers.get("Location")).toContain("/panel/servicios?seccion=conexiones");

    for (const [ruta, sub] of [
      ["/panel/integraciones", null],
      ["/panel/integraciones-remitentes", "remitentes"],
    ] as const) {
      const res = redireccionLegacy(new URL(`http://x${ruta}?foo=1`, "http://x"));
      const location = new URL(res?.headers.get("Location") ?? "", "http://x");
      expect(res?.status).toBe(302);
      expect(res?.headers.get("Cache-Control")).toBe("no-store");
      expect(location.pathname).toBe("/panel/servicios");
      expect(location.searchParams.get("seccion")).toBe("conexiones");
      if (sub) expect(location.searchParams.get("sub")).toBe(sub);
      expect(location.searchParams.get("foo")).toBe("1");
    }
  });
});
