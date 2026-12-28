import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const leer = (p: string): string => readFileSync(join(RAIZ, p), "utf8");

describe("P10-128: rollout anti-scroll en /panel/caja, /panel/devoluciones y /panel/fiado", () => {
  it("adopta BarraBusquedaFiltros y MarcoListaAcotada global/sticky en caja.astro preservando RBAC y bfcache", () => {
    const caja = leer("src/pages/panel/caja.astro");
    expect(caja).toContain('id="mov-barra-filtros"');
    expect(caja).toContain('id="qr-barra-filtros"');
    expect(caja).toContain(":global(#mov-marco)");
    expect(caja).toContain(":global(#venc-marco)");
    expect(caja).toContain(":global(#qr-marco)");
    expect(caja).toContain(":global(#venc-marco:has(> :empty))");
    expect(caja).toContain("overflow: visible;");
    expect(caja).toContain("border-bottom: 1px solid var(--tema-linea);");
    expect(caja).toContain("--barra-busqueda-top: 52px;");
    expect(caja).toContain('estadoQrSel === "conciliado" && est !== "conciliado"');
    expect(caja).toContain('boton.setAttribute("aria-label", "Deshacer comprobante " + numOp)');
    expect(caja).toContain("if (ev.persisted) return;");
    expect(caja).not.toMatch(/addEventListener\("pagehide",[\s\S]*?once:\s*true/);
    expect(caja).toContain("hidden={!verSaldo}");
    expect(caja).toContain('navRol.rol === "dueno" && (');
    expect(caja).not.toMatch(/:\s*#[0-9a-fA-F]{3,8}\b/);
    expect(caja).not.toMatch(/\brgba?\s*\(/);
  });

  it("acota listas en devoluciones.astro y colapsa marcos ocultos o vacíos sin colores hardcodeados", () => {
    const dev = leer("src/pages/panel/devoluciones.astro");
    expect(dev).toContain('id="dev-recientes-marco"');
    expect(dev).toContain('id="dev-lineas-marco"');
    expect(dev).toContain(".panel-shell .dev-recientes-wrap[hidden] { display: none; }");
    expect(dev).toContain("#dev-recientes-marco:has(> :empty)");
    expect(dev).toContain("#dev-lineas-marco:has(> [hidden])");
    expect(dev).toContain('id="dev-lineas"');
    expect(dev).toContain('id="dev-recientes"');
    expect(dev).toContain('id="dev-nc-panel"');
    expect(dev).not.toMatch(/:\s*#[0-9a-fA-F]{3,8}\b/);
    expect(dev).not.toMatch(/\brgba?\s*\(/);
  });

  it("adopta BarraBusquedaFiltros y MarcoListaAcotada en fiado.astro con cleanup bfcache y sin hex", () => {
    const fiado = leer("src/pages/panel/fiado.astro");
    expect(fiado).toContain('id="fiado-barra-filtros"');
    expect(fiado).toContain('id="fiado-opciones-marco"');
    expect(fiado).toContain('id="fiado-cartera-marco"');
    expect(fiado).toContain("#fiado-opciones-marco:has(> :empty)");
    expect(fiado).toContain("--barra-busqueda-top: 52px;");
    expect(fiado).toContain("clearTimeout(temporizador)");
    expect(fiado).toContain("hojaCobro?.destruir()");
    expect(fiado).toContain("if (ev.persisted) return;");
    expect(fiado).toContain('id="fiado-q"');
    expect(fiado).toContain('id="fiado-opciones"');
    expect(fiado).toContain('id="fiado-cartera"');
    expect(fiado).toContain('id="hoja-cobro"');
    expect(fiado).not.toMatch(/:\s*#[0-9a-fA-F]{3,8}\b/);
    expect(fiado).not.toMatch(/\brgba?\s*\(/);
  });
});
