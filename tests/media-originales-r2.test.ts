import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  construirClaveOriginal,
  FakeObjectStorage,
  R2ObjectStorage,
  obtenerObjectStorage,
  setObjectStorageParaTests,
} from "../src/lib/media/storage.js";
import { POST as postUploadUrl } from "../src/pages/api/media/upload-url.js";
import { GET as getOriginalReadUrl } from "../src/pages/api/media/originales/[id]/url.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { getTenantDb } from "../src/lib/db.js";
import { mediaOriginales } from "../src/db/schema-media.js";
import { ctx } from "./helpers/ctx.js";

const SHA_EJEMPLO = "a".repeat(64);
const SHA_COMPARTIDO = "b".repeat(64);

describe("Seam 1: ObjectStorage (claves por Tenant, R2 SigV4 y Fake)", () => {
  it("genera clave prefijada por Tenant y aisla dos Tenants con el mismo sha256", async () => {
    const storage = new FakeObjectStorage();
    const keyA = construirClaveOriginal({
      tenantId: "tenant-a",
      sha256: SHA_EJEMPLO,
      contentType: "image/jpeg",
    });
    const keyB = construirClaveOriginal({
      tenantId: "tenant-b",
      sha256: SHA_EJEMPLO,
      contentType: "image/jpeg",
    });

    expect(keyA).toBe(`facturas/tenant-a/${SHA_EJEMPLO}.jpg`);
    expect(keyB).toBe(`facturas/tenant-b/${SHA_EJEMPLO}.jpg`);
    expect(keyA).not.toBe(keyB);

    await storage.putObject({
      objectKey: keyA,
      contentType: "image/jpeg",
      body: new Uint8Array([1, 2, 3]),
    });
    await storage.putObject({
      objectKey: keyB,
      contentType: "image/jpeg",
      body: new Uint8Array([9, 8, 7]),
    });

    expect((await storage.getObject({ objectKey: keyA }))?.body).toEqual(new Uint8Array([1, 2, 3]));
    expect((await storage.getObject({ objectKey: keyB }))?.body).toEqual(new Uint8Array([9, 8, 7]));
  });

  it("rechaza path traversal en tenantId y sha256 invalido", () => {
    expect(() =>
      construirClaveOriginal({ tenantId: "../otro", sha256: SHA_EJEMPLO, contentType: "image/webp" }),
    ).toThrow();
    expect(() =>
      construirClaveOriginal({ tenantId: "tenant-a", sha256: "corto", contentType: "image/jpeg" }),
    ).toThrow();
  });

  it("R2ObjectStorage firma URLs PUT y GET de vida corta con AWS SigV4", async () => {
    const reloj = () => new Date("2026-12-02T20:00:00.000Z");
    const r2 = new R2ObjectStorage({
      endpoint: "https://acct123.r2.cloudflarestorage.com",
      bucket: "inventario-originales",
      accessKeyId: "AKIA_TEST_KEY",
      secretAccessKey: "SECRET_TEST_KEY",
      ahora: reloj,
    });

    const key = construirClaveOriginal({
      tenantId: "tenant-a",
      sha256: SHA_EJEMPLO,
      contentType: "image/webp",
    });

    const putRes = await r2.presignPut({
      objectKey: key,
      contentType: "image/webp",
      bytes: 120_000,
      ttlSegundos: 300,
    });
    const putUrl = new URL(putRes.url);
    expect(putRes.method).toBe("PUT");
    expect(putRes.expiraEn).toBe("2026-12-02T20:05:00.000Z");
    expect(putUrl.origin).toBe("https://acct123.r2.cloudflarestorage.com");
    expect(putUrl.pathname).toBe(`/inventario-originales/facturas/tenant-a/${SHA_EJEMPLO}.webp`);
    expect(putUrl.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(putUrl.searchParams.get("X-Amz-Credential")).toBe("AKIA_TEST_KEY/20261202/auto/s3/aws4_request");
    expect(putUrl.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(putUrl.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(putUrl.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(putRes.headers).toEqual({ "Content-Type": "image/webp", "Content-Length": "120000" });

    const getRes = await r2.presignGet({ objectKey: key, ttlSegundos: 180 });
    const getUrl = new URL(getRes.url);
    expect(getRes.method).toBe("GET");
    expect(getRes.expiraEn).toBe("2026-12-02T20:03:00.000Z");
    expect(getUrl.searchParams.get("X-Amz-Expires")).toBe("180");
    expect(getUrl.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(getUrl.searchParams.get("X-Amz-Signature")).not.toBe(putUrl.searchParams.get("X-Amz-Signature"));

    await expect(r2.presignGet({ objectKey: key, ttlSegundos: 3600 })).rejects.toThrow();
  });

  it("obtenerObjectStorage selecciona R2 cuando MEDIA_R2_* esta configurado y permite inyeccion en tests", () => {
    setObjectStorageParaTests(null);
    const conEnv = obtenerObjectStorage({
      MEDIA_R2_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
      MEDIA_R2_BUCKET: "originales",
      MEDIA_R2_ACCESS_KEY_ID: "ak",
      MEDIA_R2_SECRET_ACCESS_KEY: "sk",
    });
    expect(conEnv).toBeInstanceOf(R2ObjectStorage);

    const fake = new FakeObjectStorage();
    setObjectStorageParaTests(fake);
    expect(obtenerObjectStorage({})).toBe(fake);
    setObjectStorageParaTests(null);
  });
});

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

describe("Seam 2: Endpoints /api/media/upload-url y /api/media/originales/[id]/url", () => {
  let fakeStorage: FakeObjectStorage;

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
    fakeStorage = new FakeObjectStorage({
      baseUrl: "https://fake-r2.test",
      ahora: () => new Date("2026-12-02T20:00:00.000Z"),
    });
    setObjectStorageParaTests(fakeStorage);
  });

  afterEach(() => {
    setObjectStorageParaTests(null);
  });

  it("valida MIME y tamano en upload-url y rechaza formatos no permitidos o > 2 MB con 422", async () => {
    const malMime = (await postUploadUrl(
      ctx("http://x/api/media/upload-url", {
        method: "POST",
        body: {
          content_type: "image/heic",
          bytes: 1024,
          sha256: SHA_EJEMPLO,
          modulo_origen: "purchases",
        },
      }),
    )) as Response;
    expect(malMime.status).toBe(422);

    const muyGrande = (await postUploadUrl(
      ctx("http://x/api/media/upload-url", {
        method: "POST",
        body: {
          content_type: "image/jpeg",
          bytes: 2 * 1024 * 1024 + 1,
          sha256: SHA_EJEMPLO,
          modulo_origen: "purchases",
        },
      }),
    )) as Response;
    expect(muyGrande.status).toBe(422);
  });

  it("registra el Original por Tenant con clave prefijada, devuelve upload_url y permite emitir read_url de vida corta", async () => {
    const res = (await conTenant("tenant-a", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/webp",
            bytes: 45_000,
            sha256: SHA_EJEMPLO,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;

    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      id: string;
      upload_url: string;
      object_key: string;
      expira_en: string;
      sha256: string;
      content_type: string;
      bytes: number;
    };
    expect(body.id).toBeTruthy();
    expect(body.object_key).toBe(`facturas/tenant-a/${SHA_EJEMPLO}.webp`);
    expect(body.upload_url).toContain(`https://fake-r2.test/facturas/tenant-a/${SHA_EJEMPLO}.webp`);
    expect(body.upload_url).toContain("op=put");
    expect(body.expira_en).toBe("2026-12-02T20:15:00.000Z");
    expect(body.sha256).toBe(SHA_EJEMPLO);
    expect(body.content_type).toBe("image/webp");
    expect(body.bytes).toBe(45_000);

    const readRes = (await conTenant("tenant-a", () =>
      getOriginalReadUrl(
        ctx(`http://x/api/media/originales/${body.id}/url`, {
          params: { id: body.id },
        }),
      ),
    )) as Response;

    expect(readRes.status).toBe(200);
    const readBody = (await readRes.json()) as {
      id: string;
      object_key: string;
      read_url: string;
      expira_en: string;
      content_type: string;
      bytes: number;
      sha256: string;
    };
    expect(readBody.id).toBe(body.id);
    expect(readBody.object_key).toBe(body.object_key);
    expect(readBody.read_url).toContain(`https://fake-r2.test/facturas/tenant-a/${SHA_EJEMPLO}.webp`);
    expect(readBody.read_url).toContain("op=get");
    expect(readBody.expira_en).toBe("2026-12-02T20:15:00.000Z");
    expect(readBody.content_type).toBe("image/webp");
    expect(readBody.bytes).toBe(45_000);
    expect(readBody.sha256).toBe(SHA_EJEMPLO);
  });

  it("dos Tenants con el mismo sha256 no comparten objeto ni pueden leer el Original del otro", async () => {
    const resA = (await conTenant("tenant-a", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 12_000,
            sha256: SHA_COMPARTIDO,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;
    const resB = (await conTenant("tenant-b", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 12_000,
            sha256: SHA_COMPARTIDO,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;

    expect(resA.status).toBe(201);
    expect(resB.status).toBe(201);
    const bodyA = (await resA.json()) as { id: string; object_key: string };
    const bodyB = (await resB.json()) as { id: string; object_key: string };

    expect(bodyA.object_key).toBe(`facturas/tenant-a/${SHA_COMPARTIDO}.jpg`);
    expect(bodyB.object_key).toBe(`facturas/tenant-b/${SHA_COMPARTIDO}.jpg`);
    expect(bodyA.id).not.toBe(bodyB.id);

    const cruce = (await conTenant("tenant-b", () =>
      getOriginalReadUrl(
        ctx(`http://x/api/media/originales/${bodyA.id}/url`, {
          params: { id: bodyA.id },
        }),
      ),
    )) as Response;
    expect(cruce.status).toBe(404);
  });

  it("es idempotente al re-solicitar upload-url para el mismo tenant y sha256 y devuelve 400/404 ante id invalido", async () => {
    const primero = (await conTenant("tenant-a", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 10_000,
            sha256: SHA_EJEMPLO,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;
    const segundo = (await conTenant("tenant-a", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 10_000,
            sha256: SHA_EJEMPLO,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;
    const b1 = (await primero.json()) as { id: string };
    const b2 = (await segundo.json()) as { id: string };
    expect(b2.id).toBe(b1.id);

    const sinId = (await conTenant("tenant-a", () =>
      getOriginalReadUrl(ctx("http://x/api/media/originales//url", { params: {} })),
    )) as Response;
    expect(sinId.status).toBe(400);

    const noUuid = (await conTenant("tenant-a", () =>
      getOriginalReadUrl(ctx("http://x/api/media/originales/no-es-uuid/url", { params: { id: "no-es-uuid" } })),
    )) as Response;
    expect(noUuid.status).toBe(404);
  });

  it("falla cerrado con 503 en modo multi sin R2 configurado o sin base de datos", async () => {
    process.env.TENANT_MODE = "multi";
    setObjectStorageParaTests(null);
    const sinR2 = (await conTenant("tenant-a", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 10_000,
            sha256: SHA_EJEMPLO,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;
    expect(sinR2.status).toBe(503);

    setObjectStorageParaTests(fakeStorage);
    const sinDbUpload = (await conTenant("tenant-a", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 10_000,
            sha256: SHA_EJEMPLO,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;
    expect(sinDbUpload.status).toBe(503);

    const sinDbRead = (await conTenant("tenant-a", () =>
      getOriginalReadUrl(
        ctx("http://x/api/media/originales/00000000-0000-4000-8000-000000000001/url", {
          params: { id: "00000000-0000-4000-8000-000000000001" },
        }),
      ),
    )) as Response;
    expect(sinDbRead.status).toBe(503);
  });
});

const hayPG = Boolean(process.env.PG_TEST_URL_A && process.env.PG_TEST_URL_B);

describe.skipIf(!hayPG)("Seam 2 (Postgres A/B): registro de Originales aislado por Tenant en DB", () => {
  const shaPg = "c".repeat(64);

  beforeEach(() => {
    process.env.TENANT_MODE = "multi";
    process.env["TENANT_DATABASE_URL_tenant-a"] = process.env.PG_TEST_URL_A ?? "";
    process.env["TENANT_DATABASE_URL_tenant-b"] = process.env.PG_TEST_URL_B ?? "";
    setObjectStorageParaTests(
      new FakeObjectStorage({
        baseUrl: "https://fake-r2.pg",
        ahora: () => new Date("2026-12-02T20:00:00.000Z"),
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

  it("persiste Originales con igual sha256 en bases separadas de tenant-a y tenant-b y emite URL firmada de lectura", async () => {
    const resA = (await conTenant("tenant-a", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 33_333,
            sha256: shaPg,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;
    const resB = (await conTenant("tenant-b", () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 33_333,
            sha256: shaPg,
            modulo_origen: "purchases",
          },
        }),
      ),
    )) as Response;

    expect(resA.status).toBe(201);
    expect(resB.status).toBe(201);
    const bodyA = (await resA.json()) as { id: string; object_key: string };
    const bodyB = (await resB.json()) as { id: string; object_key: string };
    expect(bodyA.object_key).toBe(`facturas/tenant-a/${shaPg}.jpg`);
    expect(bodyB.object_key).toBe(`facturas/tenant-b/${shaPg}.jpg`);

    const readA = (await conTenant("tenant-a", () =>
      getOriginalReadUrl(
        ctx(`http://x/api/media/originales/${bodyA.id}/url`, {
          params: { id: bodyA.id },
        }),
      ),
    )) as Response;
    expect(readA.status).toBe(200);
    const readABody = (await readA.json()) as { object_key: string; read_url: string };
    expect(readABody.object_key).toBe(bodyA.object_key);
    expect(readABody.read_url).toContain("op=get");

    const cruce = (await conTenant("tenant-b", () =>
      getOriginalReadUrl(
        ctx(`http://x/api/media/originales/${bodyA.id}/url`, {
          params: { id: bodyA.id },
        }),
      ),
    )) as Response;
    expect(cruce.status).toBe(404);
  });
});
