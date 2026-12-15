import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const caja = readFileSync(join(RAIZ, "src/pages/panel/caja.astro"), "utf8");
const productos = readFileSync(join(RAIZ, "src/pages/panel/productos.astro"), "utf8");
const panelShell = readFileSync(join(RAIZ, "src/components/panel/PanelShell.astro"), "utf8");

describe("PANEL-598: /panel/caja con ··· Más acciones y hojas", () => {
  it("usa título colapsable, menú ··· y hojas <dialog> sin GrupoInset", () => {
    expect(caja).toContain("<TituloColapsable");
    expect(caja).toContain("<HojaModal");
    expect(caja).toContain("conectarHojaModal");
    expect(caja).not.toContain("<GrupoInset");
    expect(caja).not.toContain('id="caja-acciones"');
    expect(caja).not.toContain('slot="acciones-compactas"');
  });

  it("conserva las acciones y sus IDs para no romper la lógica existente", () => {
    for (const id of [
      "saldo-caja",
      "caja-total",
      "card-movimientos",
      "export-enviar",
      "venc-form",
      "mov-form",
      "qr-form",
      "drop-form",
      "rev-form",
      "cierre-enviar",
      "turno-form",
      "conciliar-form",
      "resolver-form",
    ]) {
      expect(caja, id).toContain(`id="${id}"`);
    }
  });

  it("respeta ver_saldos_caja: el bloque de saldo arranca oculto sin permiso", () => {
    expect(caja).toContain("hidden={!verSaldo}");
    expect(caja).toContain("puedeVerSaldoCaja(navRol.rol, navRol.permisos)");
  });

  it("Empleado no ve ··· ni Más acciones: trigger, menú y hojas quedan solo para Dueño", () => {
    const gate = 'navRol.rol === "dueno" && (';
    const iTituloGate = caja.indexOf(gate);
    expect(iTituloGate).toBeGreaterThan(-1);
    expect(caja.indexOf('id="caja-abrir-acciones"')).toBeGreaterThan(iTituloGate);
    expect(caja).toContain('slot="acciones"');
    expect(caja).toContain('aria-controls="hoja-caja-acciones"');

    const iHojasGate = caja.indexOf(gate, iTituloGate + gate.length);
    expect(iHojasGate).toBeGreaterThan(iTituloGate);
    for (const id of [
      "hoja-caja-acciones",
      "hoja-retiro",
      "hoja-revertir",
      "hoja-cierre",
      "hoja-turno",
      "hoja-conciliar",
      "hoja-resolver",
    ]) {
      expect(caja.indexOf(`id="${id}"`), id).toBeGreaterThan(iHojasGate);
    }
  });

  it("Más acciones conserva los 6 ítems en orden y comparte la primitiva hoja-acciones con productos", () => {
    const inicio = caja.indexOf('<HojaModal id="hoja-caja-acciones" titulo="Más acciones">');
    const fin = caja.indexOf("</HojaModal>", inicio);
    expect(inicio).toBeGreaterThan(-1);
    expect(fin).toBeGreaterThan(inicio);
    const menu = caja.slice(inicio, fin);

    const ordenEsperado = [
      ["abrir-retiro", "Retiro a caja fuerte"],
      ["abrir-revertir", "Revertir movimiento"],
      ["abrir-cierre", "Cerrar jornada"],
      ["abrir-turno", "Abrir turno"],
      ["abrir-conciliar", "Conciliar turno"],
      ["abrir-resolver", "Resolver disputa"],
    ] as const;

    let pos = -1;
    for (const [id, etiqueta] of ordenEsperado) {
      const idx = menu.indexOf(`id="${id}"`);
      expect(idx, id).toBeGreaterThan(pos);
      expect(menu, etiqueta).toContain(`>${etiqueta}</button>`);
      pos = idx;
    }

    expect(caja).toContain('class="hoja-acciones"');
    expect(caja).toContain('class="hoja-accion"');
    expect(productos).toContain('class="hoja-acciones"');
    expect(productos).toContain('class="hoja-accion"');
    expect(panelShell).toContain(":not(.hoja-accion)");
  });

  it("el cierre de caja usa close_type manual, Idempotency-Key y confirmación", () => {
    expect(caja).toContain('close_type: "manual"');
    expect(caja).toContain('"Idempotency-Key"');
    expect(caja).toContain("confirmar(");
  });
});
