import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { POST as postSuscribir } from "../src/pages/api/plan/suscribir.js";
import { redireccionLegacy } from "../src/lib/panel-rutas.js";
import { continuarReauthSeguro } from "../src/lib/reauth-destino.js";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("PANEL-594: /panel/ajustes base y Plan", () => {
  it("es Dueño-only con 302 a /panel y Segmented Control Plan · Usuarios · ARCA", () => {
    const pagina = leer("src/pages/panel/ajustes.astro");
    expect(pagina).toContain("exigirDuenoDeRequest");
    expect(pagina).toContain('status: 302');
    expect(pagina).toContain('"Cache-Control": "no-store"');
    expect(pagina).toContain("<SegmentedControl");
    expect(pagina).toContain("Plan");
    expect(pagina).toContain("Usuarios");
    expect(pagina).toContain("ARCA");
    expect(pagina).toContain("<AjustesPlan");
    expect(pagina).toContain("<AjustesUsuarios");
    expect(pagina).toContain("<AjustesArca");
  });

  it("Plan muestra cupos role=meter, hojas para cambiar/incluye y cierre con reauth sin auto-ejecución", () => {
    const plan = leer("src/pages/panel/_secciones/AjustesPlan.astro");
    expect(plan).toContain('role="meter"');
    expect(plan).toContain("<HojaModal");
    expect(plan).toContain("Cambiar plan");
    expect(plan).toContain("Qué incluye tu plan");
    expect(plan).toContain("Cerrar comercio");
    expect(plan).toContain("panel-reauth-cierre");
    expect(plan).toContain("Identidad confirmada");
    expect(plan).toContain("/panel/ajustes?seccion=plan");
  });

  it("Plan muestra precio en ARS del resumen, suscribe vía Mercado Pago y maneja retorno de back_url", () => {
    const plan = leer("src/pages/panel/_secciones/AjustesPlan.astro");
    expect(plan).toContain("plan-precio");
    expect(plan).toContain("formatearPrecioArs");
    expect(plan).toContain("accionPlanDestino");
    expect(plan).toContain("/api/plan/suscribir");
    expect(plan).toContain("init_point");
    expect(plan).toContain("mensajeErrorSuscripcionMp");
    expect(plan).toContain("estadoRetornoMp");
    expect(plan).toContain("plan-mp-retorno");
    expect(plan).not.toMatch(/20000|30000|40000/);
  });

  it("el endpoint de suscripción exige sesión de Dueño", async () => {
    const res = (await postSuscribir(
      ctx("http://x/api/plan/suscribir", {
        method: "POST",
        body: { plan: "pro" },
      }),
    )) as Response;
    expect(res.status).toBe(403);
  });

  it("/panel/plan redirige 302 no-store", () => {
    const res = redireccionLegacy(new URL("http://x/panel/plan?foo=1", "http://x"));
    const location = new URL(res?.headers.get("Location") ?? "", "http://x");
    expect(res?.status).toBe(302);
    expect(res?.headers.get("Cache-Control")).toBe("no-store");
    expect(location.pathname).toBe("/panel/ajustes");
    expect(location.searchParams.get("seccion")).toBe("plan");
    expect(location.searchParams.get("foo")).toBe("1");
  });
});

describe("PANEL-595: Usuarios y ARCA", () => {
  it("Usuarios invita en hoja, muestra Cupo lleno y reauth sin auto-ejecutar", () => {
    const usuarios = leer("src/pages/panel/_secciones/AjustesUsuarios.astro");
    expect(usuarios).toContain("<HojaModal");
    expect(usuarios).toContain("+ Invitar");
    expect(usuarios).toContain("Cupo lleno");
    expect(usuarios).toContain("Ver planes");
    expect(usuarios).toContain("panel-reauth-invitar");
    expect(usuarios).toContain("/panel/ajustes?seccion=usuarios");
  });

  it("ARCA pide el CUIT en hoja y elimina window.prompt", () => {
    const arca = leer("src/pages/panel/_secciones/AjustesArca.astro");
    expect(arca).toContain("<HojaModal");
    expect(arca).toContain("cuit-form");
    expect(arca).toContain("aria-invalid");
    expect(arca).not.toContain("window.prompt");
    expect(arca).toContain('aria-pressed');
  });

  it("las rutas viejas de usuarios y delegación redirigen 302 no-store", () => {
    for (const [ruta, seccion] of [
      ["/panel/usuarios", "usuarios"],
      ["/panel/fiscal/delegacion", "arca"],
    ] as const) {
      const res = redireccionLegacy(new URL(`http://x${ruta}?foo=1`, "http://x"));
      const location = new URL(res?.headers.get("Location") ?? "", "http://x");
      expect(res?.status).toBe(302);
      expect(res?.headers.get("Cache-Control")).toBe("no-store");
      expect(location.pathname).toBe("/panel/ajustes");
      expect(location.searchParams.get("seccion")).toBe(seccion);
      expect(location.searchParams.get("foo")).toBe("1");
    }
  });

  it("reauth solo acepta destinos internos de /panel o /venta", () => {
    expect(continuarReauthSeguro("/panel/ajustes?seccion=usuarios")).toBe("/panel/ajustes?seccion=usuarios");
    expect(continuarReauthSeguro("/venta?foo=1")).toBe("/venta?foo=1");
    expect(continuarReauthSeguro("//evil.com")).toBeUndefined();
    expect(continuarReauthSeguro("/\\evil.com")).toBeUndefined();
    expect(continuarReauthSeguro("https://evil.com")).toBeUndefined();
    expect(continuarReauthSeguro("/api/plan/cerrar-cuenta")).toBeUndefined();
    expect(continuarReauthSeguro("")).toBeUndefined();
  });
});

describe("DS-S23-F8: pulido visual Tema Papel en /panel/ajustes", () => {
  it("mantiene separación entre SegmentedControl y tarjetas, jerarquía de botones, .tnum y tokens válidos", () => {
    const pagina = leer("src/pages/panel/ajustes.astro");
    const plan = leer("src/pages/panel/_secciones/AjustesPlan.astro");
    const usuarios = leer("src/pages/panel/_secciones/AjustesUsuarios.astro");
    const arca = leer("src/pages/panel/_secciones/AjustesArca.astro");

    expect(pagina).toContain("ajustes-contenido");
    expect(plan).toContain('id="plan-ver-incluye" class="btn-secundario"');
    expect(plan).toContain('id="abrir-cerrar-comercio" class="btn-secundario cierre-boton"');
    expect(plan).toContain("plan-renovacion");
    expect(plan).toContain("nota tnum");
    expect(usuarios).toContain('id="copiar" class="btn-secundario"');
    expect(usuarios).toContain('boton.className = "btn-secundario"');
    expect(usuarios).toContain('class="estado tnum" id="cupo"');
    expect(arca).not.toContain("--estado-alerta");
    expect(arca).toContain("--estado-aviso");
    expect(arca).toContain('class="tnum"');
  });
});

describe("Ticket 05: aviso de prueba gratis y vencimiento en /panel y Plan", () => {
  it("/panel muestra aviso de prueba o vencimiento solo al Dueño con enlace a /panel/ajustes?seccion=plan", () => {
    const panel = leer("src/pages/panel.astro");
    expect(panel).toContain("avisoPruebaPanel");
    expect(panel).toContain("estadoPrueba");
    expect(panel).toContain("esDuenoDelComercio");
    expect(panel).toContain('id="inicio-prueba-banner"');
    expect(panel).toContain("avisoPrueba.href");
  });

  it("AjustesPlan muestra el estado de prueba o vencimiento y guía a Mercado Pago", () => {
    const plan = leer("src/pages/panel/_secciones/AjustesPlan.astro");
    expect(plan).toContain('id="plan-prueba"');
    expect(plan).toContain("pintarPrueba");
    expect(plan).toContain("prueba_vencida");
    expect(plan).toContain("Elegir plan y pagar");
    expect(plan).toContain("Mercado Pago");
  });
});
