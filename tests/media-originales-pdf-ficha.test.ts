import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FakeObjectStorage,
  setObjectStorageParaTests,
} from "../src/lib/media/storage.js";
import {
  ErrorOriginalInvalido,
  MAX_BYTES_PDF_ORIGINAL,
  subirOriginalServidor,
} from "../src/lib/media/subir-original.js";
import { resolverOriginalFicha } from "../src/lib/panel-consumos-ficha.js";
import { GET as getOriginalDeFactura } from "../src/pages/api/utility-bills/[id]/original.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { getTenantDb } from "../src/lib/db.js";
import { mediaOriginales } from "../src/db/schema-media.js";
import { ctx } from "./helpers/ctx.js";

const BILL_ID_A = "11111111-1111-4111-8111-111111111111";
const BILL_ID_B = "22222222-2222-4222-8222-222222222222";

function pdfMinimo(contenido = "factura-servicio-edenor"): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.4\n% ${contenido}\n%%EOF\n`);
}

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

describe("Ticket 02 — Subida server-side de PDFs hasta 10 MB", () => {
  let fakeStorage: FakeObjectStorage;

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
    fakeStorage = new FakeObjectStorage({
      baseUrl: "https://fake-r2.test",
      ahora: () => new Date("2026-12-02T21:00:00.000Z"),
    });
    setObjectStorageParaTests(fakeStorage);
  });

  afterEach(() => {
    setObjectStorageParaTests(null);
  });

  it("guarda un PDF de factura de servicio en R2 bajo prefijo del Tenant y lo registra asociado a la factura", async () => {
    const bytes = pdfMinimo("luz-octubre-2026");
    const shaEsperado = createHash("sha256").update(bytes).digest("hex");

    const original = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: bytes,
        contentType: "application/pdf",
        moduloOrigen: "utilities",
        utilityBillId: BILL_ID_A,
      }),
    );

    expect(original.tenantId).toBe("tenant-a");
    expect(original.sha256).toBe(shaEsperado);
    expect(original.contentType).toBe("application/pdf");
    expect(original.bytes).toBe(bytes.byteLength);
    expect(original.objectKey).toBe(`facturas/tenant-a/${shaEsperado}.pdf`);
    expect(original.moduloOrigen).toBe("utilities");
    expect(original.utilityBillId).toBe(BILL_ID_A);

    const guardado = await fakeStorage.getObject({ objectKey: original.objectKey });
    expect(guardado).not.toBeNull();
    expect(guardado?.contentType).toBe("application/pdf");
    expect(guardado?.body).toEqual(bytes);
  });

  it("acepta un PDF de exactamente 10 MB y rechaza uno de 10 MB + 1 byte", async () => {
    const header = new TextEncoder().encode("%PDF-1.4\n");
    const exacto = new Uint8Array(MAX_BYTES_PDF_ORIGINAL);
    exacto.set(header, 0);

    const ok = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: exacto,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    expect(ok.bytes).toBe(MAX_BYTES_PDF_ORIGINAL);

    const excedido = new Uint8Array(MAX_BYTES_PDF_ORIGINAL + 1);
    excedido.set(header, 0);
    await expect(
      conTenant("tenant-a", () =>
        subirOriginalServidor({
          body: excedido,
          contentType: "application/pdf",
          utilityBillId: BILL_ID_A,
        }),
      ),
    ).rejects.toMatchObject({
      name: ErrorOriginalInvalido.name,
      codigo: "archivo_demasiado_grande",
    });
  });

  it("rechaza formatos no permitidos (incluyendo HEIC/HEIF, sin conversion) y archivo vacio", async () => {
    const heicFake = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
    ]);

    await expect(
      conTenant("tenant-a", () =>
        subirOriginalServidor({
          body: heicFake,
          contentType: "image/heic",
          utilityBillId: BILL_ID_A,
        }),
      ),
    ).rejects.toMatchObject({ codigo: "formato_no_permitido" });

    await expect(
      conTenant("tenant-a", () =>
        subirOriginalServidor({
          body: heicFake,
          contentType: "application/pdf",
          utilityBillId: BILL_ID_A,
        }),
      ),
    ).rejects.toMatchObject({ codigo: "formato_no_permitido" });

    await expect(
      conTenant("tenant-a", () =>
        subirOriginalServidor({
          body: new Uint8Array(0),
          contentType: "application/pdf",
          utilityBillId: BILL_ID_A,
        }),
      ),
    ).rejects.toMatchObject({ codigo: "archivo_vacio" });
  });

  it("aisla dos Tenants que suben el mismo PDF con identico sha256", async () => {
    const mismoPdf = pdfMinimo("mismo-archivo");

    const origA = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: mismoPdf,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    const origB = await conTenant("tenant-b", () =>
      subirOriginalServidor({
        body: mismoPdf,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_B,
      }),
    );

    expect(origA.sha256).toBe(origB.sha256);
    expect(origA.objectKey).not.toBe(origB.objectKey);
    expect(origA.objectKey.startsWith("facturas/tenant-a/")).toBe(true);
    expect(origB.objectKey.startsWith("facturas/tenant-b/")).toBe(true);
  });
});

describe("Ticket 02 — Lectura del Original en ficha (GET /api/utility-bills/[id]/original)", () => {
  let fakeStorage: FakeObjectStorage;

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
    fakeStorage = new FakeObjectStorage({
      baseUrl: "https://fake-r2.test",
      ahora: () => new Date("2026-12-02T21:00:00.000Z"),
    });
    setObjectStorageParaTests(fakeStorage);
  });

  afterEach(() => {
    setObjectStorageParaTests(null);
  });

  it("devuelve el Original propio por defecto con URL firmada de vida corta para la factura", async () => {
    const bytes = pdfMinimo("factura-gas-noviembre");
    const guardado = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: bytes,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );

    const res = (await conTenant("tenant-a", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      bill_id: string;
      fuente: string;
      original: {
        id: string;
        object_key: string;
        read_url: string;
        expira_en: string;
        sha256: string;
        content_type: string;
        bytes: number;
      };
    };
    expect(body.bill_id).toBe(BILL_ID_A);
    expect(body.fuente).toBe("original");
    expect(body.original.id).toBe(guardado.id);
    expect(body.original.object_key).toBe(guardado.objectKey);
    expect(body.original.read_url).toContain(`https://fake-r2.test/facturas/tenant-a/${guardado.sha256}.pdf`);
    expect(body.original.read_url).toContain("op=get");
    expect(body.original.expira_en).toBe("2026-12-02T21:15:00.000Z");
    expect(body.original.content_type).toBe("application/pdf");
    expect(body.original.bytes).toBe(bytes.byteLength);
  });

  it("aisla Tenants y devuelve 404 si otro Tenant consulta la factura o si no existe Original", async () => {
    await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: pdfMinimo("solo-tenant-a"),
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );

    const cruce = (await conTenant("tenant-b", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;
    expect(cruce.status).toBe(404);

    const inexistente = (await conTenant("tenant-a", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_B}/original`, {
          params: { id: BILL_ID_B },
        }),
      ),
    )) as Response;
    expect(inexistente.status).toBe(404);
  });

  it("devuelve 503 en modo multi sin base o sin storage configurado", async () => {
    process.env.TENANT_MODE = "multi";
    delete process.env["TENANT_DATABASE_URL_tenant-a"];

    const sinDb = (await conTenant("tenant-a", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;
    expect(sinDb.status).toBe(503);

    modoSingleSinDb();
    await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: pdfMinimo("para-probar-storage-503"),
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );

    const prevEndpoint = process.env.MEDIA_R2_ENDPOINT;
    delete process.env.MEDIA_R2_ENDPOINT;
    setObjectStorageParaTests({
      presignPut: () => Promise.reject(new Error("no_usado")),
      presignGet: async () => {
        const { StorageNoConfiguradoError } = await import("../src/lib/media/storage.js");
        throw new StorageNoConfiguradoError();
      },
      putObject: () => Promise.reject(new Error("no_usado")),
      getObject: () => Promise.reject(new Error("no_usado")),
    });
    const sinStorage = (await conTenant("tenant-a", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;
    if (prevEndpoint !== undefined) process.env.MEDIA_R2_ENDPOINT = prevEndpoint;
    expect(sinStorage.status).toBe(503);
    expect(await sinStorage.json()).toEqual({ error: "storage_no_configurado" });
  });
});

const hayPG = Boolean(process.env.PG_TEST_URL_A && process.env.PG_TEST_URL_B);

describe.skipIf(!hayPG)("Ticket 02 (Postgres A/B): PDF asociado a utility_bill aislado por Tenant", () => {
  const bytesPg = pdfMinimo("pdf-pg-aislamiento-ticket-02");
  const shaPg = createHash("sha256").update(bytesPg).digest("hex");

  beforeEach(() => {
    process.env.TENANT_MODE = "multi";
    process.env["TENANT_DATABASE_URL_tenant-a"] = process.env.PG_TEST_URL_A ?? "";
    process.env["TENANT_DATABASE_URL_tenant-b"] = process.env.PG_TEST_URL_B ?? "";
    setObjectStorageParaTests(
      new FakeObjectStorage({
        baseUrl: "https://fake-r2.pg",
        ahora: () => new Date("2026-12-02T21:00:00.000Z"),
      }),
    );
  });

  afterEach(async () => {
    setObjectStorageParaTests(null);
    for (const tenant of ["tenant-a", "tenant-b"] as const) {
      await conTenant(tenant, async () => {
        await getTenantDb().delete(mediaOriginales).where(eq(mediaOriginales.sha256, shaPg));
      });
    }
    modoSingleSinDb();
  });

  it("persiste PDF en la base del Tenant asociado a la factura y solo ese Tenant lo lee via URL firmada", async () => {
    const origA = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: bytesPg,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    expect(origA.utilityBillId).toBe(BILL_ID_A);

    const resA = (await conTenant("tenant-a", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;
    expect(resA.status).toBe(200);
    const bodyA = (await resA.json()) as { fuente: string; original: { object_key: string; read_url: string } };
    expect(bodyA.fuente).toBe("original");
    expect(bodyA.original.object_key).toBe(`facturas/tenant-a/${shaPg}.pdf`);
    expect(bodyA.original.read_url).toContain("op=get");

    const cruce = (await conTenant("tenant-b", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;
    expect(cruce.status).toBe(404);
  });
});

describe("Ticket 02 — Ficha de factura en /panel/consumos", () => {
  it("resuelve visor PDF o imagen para el Original propio por defecto y maneja 404/error", () => {
    const pdf = resolverOriginalFicha(200, {
      bill_id: BILL_ID_A,
      fuente: "original",
      original: {
        id: "orig-1",
        read_url: "https://r2.test/facturas/t/abc.pdf?op=get",
        expira_en: "2026-12-02T21:15:00.000Z",
        content_type: "application/pdf",
        bytes: 4096,
      },
    });
    expect(pdf).toEqual({
      estado: "listo",
      fuente: "original",
      visor: "pdf",
      readUrl: "https://r2.test/facturas/t/abc.pdf?op=get",
      expiraEn: "2026-12-02T21:15:00.000Z",
      contentType: "application/pdf",
      bytes: 4096,
    });

    const img = resolverOriginalFicha(200, {
      bill_id: BILL_ID_A,
      fuente: "original",
      original: {
        id: "orig-2",
        read_url: "https://r2.test/facturas/t/xyz.webp?op=get",
        expira_en: "2026-12-02T21:15:00.000Z",
        content_type: "image/webp",
        bytes: 2048,
      },
    });
    expect(img).toMatchObject({ estado: "listo", fuente: "original", visor: "imagen" });

    expect(resolverOriginalFicha(404, { error: "original_no_encontrado" })).toEqual({
      estado: "sin_original",
    });
    expect(resolverOriginalFicha(503, { error: "storage_no_configurado" })).toEqual({
      estado: "error",
    });
  });

  it("la vista /panel/consumos expone la ficha de factura y consume /api/utility-bills/{id}/original", () => {
    const consumos = readFileSync(
      join(process.cwd(), "src", "pages", "panel", "_secciones", "ServiciosFacturas.astro"),
      "utf8",
    );
    expect(consumos).toContain('id="ficha-factura"');
    expect(consumos).toContain('id="ficha-original-link"');
    expect(consumos).toContain('id="ficha-original-pdf"');
    expect(consumos).toContain('id="ficha-original-img"');
    expect(consumos).toContain("/api/utility-bills/");
    expect(consumos).toContain("/original");
  });
});
