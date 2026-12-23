import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { conModoTenant, conTenant } from "../src/lib/tenant-mode.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { POST as POSTWizard, GET as GETWizard } from "../src/pages/api/fiscal/wizard.js";
import { POST as POSTSettings } from "../src/pages/api/fiscal/settings.js";
import { POST as POSTDelegacionConfirmada } from "../src/pages/api/fiscal/delegacion-confirmada.js";
import { POST as POSTProveedorCompleto } from "../src/pages/api/fiscal/delegacion/proveedor-completo.js";
import { POST as POSTRevocada } from "../src/pages/api/fiscal/delegacion/revocada.js";
import { POST as POSTEmitir } from "../src/pages/api/fiscal/emitir.js";
import { POST as POSTNd } from "../src/pages/api/fiscal/nd.js";
import { POST as POSTRetry } from "../src/pages/api/fiscal/retry.js";
import { GET as GETCustomers, POST as POSTCustomers } from "../src/pages/api/fiscal/customers.js";

// shared sin URL compartida resuelve planes en memoria; multi exigiría una base viva.
const MULTI = { multi: false, shared: true, tenantPorDefecto: "slice0" } as const;
const MULTI_SIN_BASE = { multi: true, shared: false, tenantPorDefecto: "slice0" } as const;

type Handler = (c: ReturnType<typeof ctx>) => Promise<Response> | Response;

const ENDPOINTS: ReadonlyArray<readonly [string, string, Handler, "GET" | "POST"]> = [
  ["wizard POST", "/api/fiscal/wizard", POSTWizard as Handler, "POST"],
  ["wizard GET", "/api/fiscal/wizard", GETWizard as Handler, "GET"],
  ["settings POST", "/api/fiscal/settings", POSTSettings as Handler, "POST"],
  ["delegacion-confirmada", "/api/fiscal/delegacion-confirmada", POSTDelegacionConfirmada as Handler, "POST"],
  ["proveedor-completo", "/api/fiscal/delegacion/proveedor-completo", POSTProveedorCompleto as Handler, "POST"],
  ["revocada", "/api/fiscal/delegacion/revocada", POSTRevocada as Handler, "POST"],
  ["emitir", "/api/fiscal/emitir", POSTEmitir as Handler, "POST"],
  ["nd", "/api/fiscal/nd", POSTNd as Handler, "POST"],
  ["retry", "/api/fiscal/retry", POSTRetry as Handler, "POST"],
  ["customers GET", "/api/fiscal/customers?cuit=20111111112", GETCustomers as Handler, "GET"],
  ["customers POST", "/api/fiscal/customers", POSTCustomers as Handler, "POST"],
];

function pedido(url: string, metodo: "GET" | "POST") {
  return metodo === "GET" ? ctx(url, { method: "GET" }) : ctx(url, { method: "POST", body: {} });
}

const emitir = POSTEmitir as Handler;

describe("P10-110: gate de Plan Plus/Pro en la API fiscal (multi-tenant)", () => {
  beforeEach(() => {
    delete process.env.TENANT_DATABASE_URL;
    olvidarPlanesEnMemoria();
  });
  afterEach(() => olvidarPlanesEnMemoria());

  for (const [nombre, url, handler, metodo] of ENDPOINTS) {
    it(`${nombre}: 403 plan_requerido en Básico, prueba Plus, pendiente Plus y sin plan`, async () => {
      const cobro = crearProveedorCobro();
      await cobro.crearSuscripcion({ tenantId: "t-basico", planId: "basico" });
      await cobro.crearSuscripcion({ tenantId: "t-prueba-plus", planId: "plus", estadoCobro: "prueba" });
      await cobro.crearSuscripcion({ tenantId: "t-pendiente-plus", planId: "plus", estadoCobro: "pendiente" });
      for (const tenantId of ["t-basico", "t-prueba-plus", "t-pendiente-plus", "t-sin-plan"]) {
        const res = await conModoTenant(MULTI, () => conTenant(tenantId, async () => handler(pedido(url, metodo))));
        expect(res.status, `${nombre} ${tenantId}`).toBe(403);
        expect(await res.json()).toMatchObject({ codigo: "plan_requerido", plan_requerido: "plus" });
      }
    });

    it(`${nombre}: en Plan Plus pago y Plan Pro activo el gate deja pasar`, async () => {
      const cobro = crearProveedorCobro();
      await cobro.crearSuscripcion({ tenantId: "t-plus", planId: "plus" });
      await cobro.crearSuscripcion({ tenantId: "t-pro", planId: "pro" });
      for (const tenantId of ["t-plus", "t-pro"]) {
        const res = await conModoTenant(MULTI, () => conTenant(tenantId, async () => handler(pedido(url, metodo))));
        const cuerpo = (await res.clone().json().catch(() => ({}))) as { codigo?: string };
        expect(cuerpo.codigo, `${nombre} ${tenantId}`).not.toBe("plan_requerido");
      }
    });
  }

  it("multi sin base viva responde 503 y no deja pasar", async () => {
    const res = await conModoTenant(MULTI_SIN_BASE, () => conTenant("t-x", async () => emitir(pedido("/api/fiscal/emitir", "POST"))));
    expect(res.status).toBe(503);
  });

  it("sin comercio resuelto en multi falla cerrado", async () => {
    const res = await conModoTenant(MULTI, async () => emitir(pedido("/api/fiscal/emitir", "POST")));
    expect(res.status).toBe(403);
  });
});

describe("P10-110: single-tenant sin planes no se bloquea", () => {
  it("fuera de multi/shared el gate no aplica", async () => {
    delete process.env.TENANT_MODE;
    const res = await emitir(pedido("/api/fiscal/emitir", "POST"));
    const cuerpo = (await res.json()) as { codigo?: string };
    expect(cuerpo.codigo).not.toBe("plan_requerido");
  });
});
