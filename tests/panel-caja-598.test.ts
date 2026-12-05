import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const caja = readFileSync(join(RAIZ, "src/pages/panel/caja.astro"), "utf8");

describe("PANEL-598: /panel/caja con inset-grouped y hojas", () => {
  it("usa título colapsable, grupo inset y hojas <dialog>", () => {
    expect(caja).toContain("<TituloColapsable");
    expect(caja).toContain("<GrupoInset");
    expect(caja).toContain("<HojaModal");
    expect(caja).toContain("conectarHojaModal");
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

  it("Empleado no ve caja-acciones: acciones y sus hojas quedan solo para Dueño", () => {
    const gate = 'navRol.rol === "dueno" && (';
    const iGate = caja.indexOf(gate);
    expect(iGate).toBeGreaterThan(-1);
    for (const id of [
      "caja-acciones",
      "hoja-retiro",
      "hoja-revertir",
      "hoja-cierre",
      "hoja-turno",
      "hoja-conciliar",
      "hoja-resolver",
    ]) {
      expect(caja.indexOf(`id="${id}"`), id).toBeGreaterThan(iGate);
    }
  });

  it("el cierre de caja usa close_type manual, Idempotency-Key y confirmación", () => {
    expect(caja).toContain('close_type: "manual"');
    expect(caja).toContain('"Idempotency-Key"');
    expect(caja).toContain("confirmar(");
  });
});
