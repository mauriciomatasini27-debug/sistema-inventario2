import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const leer = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");

describe("ConfirmDialog: diálogo accesible con <dialog> nativo", () => {
  const astro = leer("src/components/ui/ConfirmDialog.astro");
  const hojaAstro = leer("src/components/ui/HojaModal.astro");
  const dom = leer("src/lib/confirmar-dom.ts");
  const hojaDom = leer("src/lib/hoja-modal.ts");

  it("usa showModal y cierra con Esc como cancelación", () => {
    expect(dom).toContain("conectarHojaModal");
    expect(hojaDom).toContain(".showModal()");
    expect(hojaDom).toContain('addEventListener("cancel"');
  });

  it("relaciona título y mensaje con aria-labelledby y aria-describedby", () => {
    expect(astro).toContain('ariaLabelledBy="confirmar-titulo"');
    expect(astro).toContain('descripcionId="confirmar-mensaje"');
    expect(hojaAstro).toContain("aria-labelledby=");
    expect(hojaAstro).toContain("aria-describedby=");
  });

  it("el diálogo y su id coinciden entre markup y controlador", () => {
    expect(astro).toContain('id="confirmar-dialogo"');
    expect(dom).toContain('"confirmar-dialogo"');
  });

  it("atrapa Tab dentro del diálogo y devuelve el foco al elemento previo", () => {
    expect(dom).toContain('"Tab"');
    expect(dom).toContain("focusablesDe");
    expect(dom).toContain("focus()");
    expect(hojaDom).toContain("focus()");
  });

  it("deshabilita Confirmar hasta que puedaConfirmar sea true", () => {
    expect(dom).toContain("puedeConfirmar");
    expect(dom).toContain(".disabled =");
  });

  it("respeta prefers-reduced-motion y botones de 44px", () => {
    expect(hojaAstro).toContain("prefers-reduced-motion");
    expect(astro).toContain("min-height: 44px");
  });

  it("no usa hex ni rgb hardcodeado (tokens de Tema Papel)", () => {
    const sinVars = astro.replace(/var\([^)]*\)/g, "");
    expect(sinVars).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(sinVars).not.toMatch(/\brgba?\s*\(/i);
  });
});

describe("T-UI-02: las 5 acciones destructivas pasan por confirmar", () => {
  const acciones = [
    { nombre: "edición masiva por sector", archivo: "src/pages/panel/_secciones/AlertasUmbrales.astro", critico: true },
    { nombre: "apagar módulo del bot", archivo: "src/components/panel/BotModulosCard.astro", critico: true },
    { nombre: "egreso de caja", archivo: "src/pages/panel/caja.astro", critico: false },
    { nombre: "pagar factura", archivo: "src/pages/panel/_secciones/ServiciosFacturas.astro", critico: false },
    { nombre: "registrar cobro", archivo: "src/pages/panel/fiado.astro", critico: false },
  ];

  it("cada acción llama a confirmar y las críticas piden el nombre", () => {
    for (const accion of acciones) {
      const src = leer(accion.archivo);
      expect(src, accion.nombre + " usa confirmar").toContain("confirmar(");
      if (accion.critico) {
        expect(src, accion.nombre + " exige nombreRequerido").toContain("nombreRequerido");
      }
    }
  });

  it("el egreso de caja solo confirma cuando el tipo es egreso", () => {
    const caja = leer("src/pages/panel/caja.astro");
    expect(caja).toContain('"egreso"');
    expect(caja.indexOf("confirmar(")).toBeGreaterThan(caja.indexOf('"egreso"'));
  });

  it("cerrar jornada confirma antes del POST /api/cash/close", () => {
    const caja = leer("src/pages/panel/caja.astro");
    const marca = caja.indexOf('$("cierre-enviar")?.addEventListener');
    const bloque = caja.slice(marca);
    const confirmarEn = bloque.indexOf("confirmar(");
    const postEn = bloque.indexOf('fetch("/api/cash/close"');
    expect(marca).toBeGreaterThan(-1);
    expect(confirmarEn).toBeGreaterThan(-1);
    expect(postEn).toBeGreaterThan(confirmarEn);
    expect(bloque).toContain('close_type: "manual"');
  });

  it("conciliar y resolver confirman antes del POST", () => {
    const caja = leer("src/pages/panel/caja.astro");
    for (const accion of [
      { marca: '$("conciliar-form")?.addEventListener', post: 'fetch("/api/cash/shifts/conciliate"' },
      { marca: '$("resolver-form")?.addEventListener', post: 'fetch("/api/cash/shifts/resolve"' },
    ]) {
      const bloque = caja.slice(caja.indexOf(accion.marca));
      expect(bloque.indexOf("confirmar("), accion.marca).toBeGreaterThan(-1);
      expect(bloque.indexOf(accion.post), accion.marca).toBeGreaterThan(bloque.indexOf("confirmar("));
    }
  });

  it("la devolución de una venta confirma antes del POST", () => {
    const src = leer("src/pages/panel/devoluciones.astro");
    const confirmarEn = src.indexOf("confirmar(");
    const postEn = src.indexOf('fetch("/api/returns"');
    expect(confirmarEn).toBeGreaterThan(-1);
    expect(postEn).toBeGreaterThan(confirmarEn);
  });

  it("cada layout que monta las acciones incluye ConfirmDialog una vez", () => {
    expect(leer("src/components/panel/PanelShell.astro")).toContain("<ConfirmDialog />");
    expect(leer("src/pages/panel.astro")).toContain("PanelShell");
    expect(leer("src/pages/panel.astro")).not.toContain("<ConfirmDialog />");
  });
});
