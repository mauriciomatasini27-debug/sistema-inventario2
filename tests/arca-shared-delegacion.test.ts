import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ctx } from "./helpers/ctx.js";
import { conModoTenant, conTenant } from "../src/lib/tenant-mode.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { asegurarFiscalDoc, soloDelTenant } from "../src/lib/fiscal-db.js";
import { asegurarDoc, buscarDocPorKey, buscarFacturaParaNd, buscarNdPrevio } from "../src/lib/repos/fiscal.js";
import type { StoredFiscalDoc } from "../src/lib/store.js";
import { POST as POSTDelegacionConfirmada } from "../src/pages/api/fiscal/delegacion-confirmada.js";
import { GET as GETWizard, POST as POSTWizard } from "../src/pages/api/fiscal/wizard.js";
import { POST as POSTRevocada } from "../src/pages/api/fiscal/delegacion/revocada.js";

const SHARED = { multi: false, shared: true, tenantPorDefecto: "slice0" } as const;

function docFiscal(key: string, extra: Partial<StoredFiscalDoc> = {}): StoredFiscalDoc {
  return {
    id: crypto.randomUUID(),
    idempotency_key: key,
    sale_id: crypto.randomUUID(),
    cbte_tipo: "11",
    pto_vta: "3",
    cbte_nro: null,
    cbte_fch: "20261225",
    doc_tipo: "99",
    doc_nro: "0",
    cond_iva_receptor: "5",
    estado: "pendiente",
    cae: null,
    cae_vto: null,
    qr_payload: null,
    ...extra,
  };
}

describe("ARCA-PR8-SHARED-DELEGACION: aislamiento y delegación en TENANT_MODE=shared", () => {
  beforeEach(async () => {
    delete process.env.TENANT_DATABASE_URL;
    olvidarPlanesEnMemoria();
    await crearProveedorCobro().crearSuscripcion({ tenantId: "t-shared-arca", planId: "plus" });
  });

  afterEach(() => {
    olvidarPlanesEnMemoria();
  });

  it("delegacion-confirmada acepta { cuit } sin tenant_id en shared y bloquea tenant ajeno", async () => {
    const ok = await conModoTenant(SHARED, () =>
      conTenant("t-shared-arca", async () =>
        POSTDelegacionConfirmada(
          ctx("http://x/api/fiscal/delegacion-confirmada", { method: "POST", body: { cuit: "23361191609" } }),
        ) as Promise<Response>,
      ),
    );
    expect(ok.status).toBe(201);
    const body = (await ok.json()) as { delegacion: string; tarea: string };
    expect(body.delegacion).toBe("pendiente_proveedor");
    expect(body.tarea).toBe("delegacion:t-shared-arca:23361191609");

    const ajeno = await conModoTenant(SHARED, () =>
      conTenant("t-shared-arca", async () =>
        POSTDelegacionConfirmada(
          ctx("http://x/api/fiscal/delegacion-confirmada", {
            method: "POST",
            body: { tenant_id: "otro-tenant", cuit: "23361191609" },
          }),
        ) as Promise<Response>,
      ),
    );
    expect(ajeno.status).toBe(403);
  });

  it("wizard GET/POST resuelve el tenant de sesión en shared y rechaza tenant_id ajeno", async () => {
    const getOk = await conModoTenant(SHARED, () =>
      conTenant("t-shared-arca", async () =>
        GETWizard(ctx("http://x/api/fiscal/wizard", { method: "GET" })) as Promise<Response>,
      ),
    );
    expect(getOk.status).toBe(200);

    const getAjeno = await conModoTenant(SHARED, () =>
      conTenant("t-shared-arca", async () =>
        GETWizard(ctx("http://x/api/fiscal/wizard?tenant_id=otro-tenant", { method: "GET" })) as Promise<Response>,
      ),
    );
    expect(getAjeno.status).toBe(403);

    const postAjeno = await conModoTenant(SHARED, () =>
      conTenant("t-shared-arca", async () =>
        POSTWizard(
          ctx("http://x/api/fiscal/wizard", {
            method: "POST",
            body: { tenant_id: "otro-tenant", accion: "pausar" },
          }),
        ) as Promise<Response>,
      ),
    );
    expect(postAjeno.status).toBe(403);
  });

  it("delegacion/revocada acepta {} sin tenant_id en shared y rechaza tenant_id ajeno", async () => {
    const ok = await conModoTenant(SHARED, () =>
      conTenant("t-shared-arca", async () =>
        POSTRevocada(ctx("http://x/api/fiscal/delegacion/revocada", { method: "POST", body: {} })) as Promise<Response>,
      ),
    );
    expect(ok.status).toBe(200);

    const ajeno = await conModoTenant(SHARED, () =>
      conTenant("t-shared-arca", async () =>
        POSTRevocada(
          ctx("http://x/api/fiscal/delegacion/revocada", { method: "POST", body: { tenant_id: "otro-tenant" } }),
        ) as Promise<Response>,
      ),
    );
    expect(ajeno.status).toBe(403);
  });

  it("fiscal-db en shared excluye docs huérfanos en soloDelTenant y exige dueño en asegurarFiscalDoc", async () => {
    const huerfano = docFiscal("huerfano-shared");
    const filtrados = conModoTenant(SHARED, () => soloDelTenant([huerfano], "t-shared-arca"));
    expect(filtrados).toHaveLength(0);

    await expect(
      conModoTenant(SHARED, () => asegurarFiscalDoc(huerfano)),
    ).rejects.toThrow("Falta tenant");
  });

  it("repos/fiscal en shared no filtra docs en memoria entre tenants", async () => {
    const saleAjena = crypto.randomUUID();
    const ndKey = `nd:hdr-${crypto.randomUUID()}:12`;
    const hdr = ndKey.slice(3, -3);
    await conModoTenant(SHARED, () =>
      conTenant("tenant-ajeno", async () => {
        await asegurarDoc(docFiscal(`fac-${saleAjena}`, { sale_id: saleAjena, tenant_id: "tenant-ajeno" }), "tenant-ajeno");
        await asegurarDoc(docFiscal(ndKey, { sale_id: saleAjena, cbte_tipo: "12", tenant_id: "tenant-ajeno" }), "tenant-ajeno");
      }),
    );

    const resultados = await conModoTenant(SHARED, () =>
      conTenant("t-shared-arca", async () => ({
        porKey: await buscarDocPorKey(`fac-${saleAjena}`),
        facturaNd: await buscarFacturaParaNd(saleAjena),
        ndPrevio: await buscarNdPrevio(hdr),
      })),
    );
    expect(resultados.porKey).toBeNull();
    expect(resultados.facturaNd).toBeNull();
    expect(resultados.ndPrevio).toBeNull();
  });
});
