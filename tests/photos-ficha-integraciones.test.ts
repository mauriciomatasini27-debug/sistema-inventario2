import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  crearClientePhotos,
  ErrorPhotosTransitorio,
} from "../src/modules/integraciones/photos-cliente.js";
import {
  FakeObjectStorage,
  setObjectStorageParaTests,
} from "../src/lib/media/storage.js";
import { subirOriginalServidor } from "../src/lib/media/subir-original.js";
import {
  contarCopiasPendientesPhotos,
  marcarOriginalPhotosPendiente,
  obtenerOriginalPorFactura,
  registrarExitoCopiaPhotos,
  registrarFalloCopiaPhotos,
} from "../src/lib/repos/media-originales.js";
import { leerSaludConexionPhotos } from "../src/lib/repos/google-conexiones.js";
import { getTenantDb } from "../src/lib/db.js";
import { mediaOriginales } from "../src/db/schema-media.js";
import { eq } from "drizzle-orm";
import {
  resolverCopiaPhotosFicha,
  resolverRespuestaCopiaPhotos,
} from "../src/lib/panel-consumos-ficha.js";
import { GET as getOriginalDeFactura } from "../src/pages/api/utility-bills/[id]/original.js";
import { crearGetCopiaPhotos } from "../src/pages/api/utility-bills/[id]/photos-copia.js";
import { resetStore } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { ctx } from "./helpers/ctx.js";

const BILL_ID_A = "11111111-1111-4111-8111-111111111111";

function pdfMinimo(contenido = "factura-luz-diciembre"): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.4\n% ${contenido}\n%%EOF\n`);
}

function modoSingleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-b"];
}

describe("Ticket 07 — Cliente Photos getMediaItem (readonly.appcreateddata)", () => {
  it("obtiene URL temporal del mediaItem creado por la app y devuelve null si fue borrado en Google (404)", async () => {
    const urlsLlamadas: string[] = [];
    const fetchCliente: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      urlsLlamadas.push(url);
      if (url.endsWith("/v1/mediaItems/item-ok")) {
        return new Response(
          JSON.stringify({
            id: "item-ok",
            baseUrl: "https://lh3.googleusercontent.com/lr/temporal-123",
            productUrl: "https://photos.google.com/lr/photo/item-ok",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/v1/mediaItems/item-borrado")) {
        return new Response(JSON.stringify({ error: { code: 404, message: "Not Found" } }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("rate limit", { status: 429 });
    };

    const cliente = crearClientePhotos({ accessToken: "ya29.test", fetchImpl: fetchCliente });

    const ok = await cliente.getMediaItem({ mediaItemId: "item-ok" });
    expect(ok).toEqual({
      id: "item-ok",
      baseUrl: "https://lh3.googleusercontent.com/lr/temporal-123",
      productUrl: "https://photos.google.com/lr/photo/item-ok",
    });

    const borrado = await cliente.getMediaItem({ mediaItemId: "item-borrado" });
    expect(borrado).toBeNull();

    await expect(cliente.getMediaItem({ mediaItemId: "item-429" })).rejects.toBeInstanceOf(
      ErrorPhotosTransitorio,
    );
    expect(urlsLlamadas[0]).toBe("https://photoslibrary.googleapis.com/v1/mediaItems/item-ok");
  });
});

describe("Ticket 07 — Copia secundaria en Photos y resiliencia ante borrado en Google", () => {
  let fakeStorage: FakeObjectStorage;

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
    fakeStorage = new FakeObjectStorage({
      baseUrl: "https://fake-r2.test",
      ahora: () => new Date("2026-12-03T00:00:00.000Z"),
    });
    setObjectStorageParaTests(fakeStorage);
  });

  afterEach(() => {
    setObjectStorageParaTests(null);
  });

  it("devuelve URL temporal secundaria de Photos cuando la copia existe", async () => {
    const original = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: pdfMinimo("luz-copiada"),
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    await conTenant("tenant-a", () =>
      registrarExitoCopiaPhotos({
        id: original.id,
        mediaItemId: "media-item-1",
        albumId: "album-luz-1",
      }),
    );

    const getCopia = crearGetCopiaPhotos({
      obtenerAccessToken: async () => ({ ok: true, token: "ya29.photos" }),
      crearCliente: () => ({
        getMediaItem: async ({ mediaItemId }) => ({
          id: mediaItemId,
          baseUrl: "https://lh3.googleusercontent.com/lr/url-temporal",
          productUrl: "https://photos.google.com/lr/photo/media-item-1",
        }),
      }),
    });

    const res = (await conTenant("tenant-a", () =>
      getCopia(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/photos-copia`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      bill_id: BILL_ID_A,
      fuente: "photos",
      copia: {
        media_item_id: "media-item-1",
        album_id: "album-luz-1",
        base_url: "https://lh3.googleusercontent.com/lr/url-temporal",
        product_url: "https://photos.google.com/lr/photo/media-item-1",
      },
    });
  });

  it("si el Dueño borra la Copia en Photos desde Google, no altera ni borra la factura ni su Original", async () => {
    const bytes = pdfMinimo("original-intacto");
    const shaEsperado = createHash("sha256").update(bytes).digest("hex");
    const original = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: bytes,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    await conTenant("tenant-a", () =>
      registrarExitoCopiaPhotos({
        id: original.id,
        mediaItemId: "media-borrado-en-google",
        albumId: "album-luz-1",
      }),
    );

    const getCopia = crearGetCopiaPhotos({
      obtenerAccessToken: async () => ({ ok: true, token: "ya29.photos" }),
      crearCliente: () => ({
        getMediaItem: async () => null,
      }),
    });

    const resCopia = (await conTenant("tenant-a", () =>
      getCopia(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/photos-copia`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;

    expect(resCopia.status).toBe(404);
    expect(await resCopia.json()).toEqual({
      error: "copia_borrada_en_google",
      original_disponible: true,
    });

    // El registro del Original y su objeto en R2 siguen intactos y accesibles
    const registroDespues = await conTenant("tenant-a", () => obtenerOriginalPorFactura(BILL_ID_A));
    expect(registroDespues).not.toBeNull();
    expect(registroDespues?.sha256).toBe(shaEsperado);
    expect(registroDespues?.objectKey).toBe(original.objectKey);

    const resOriginal = (await conTenant("tenant-a", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;
    expect(resOriginal.status).toBe(200);
    const bodyOriginal = (await resOriginal.json()) as {
      fuente: string;
      original: { read_url: string; sha256: string };
    };
    expect(bodyOriginal.fuente).toBe("original");
    expect(bodyOriginal.original.sha256).toBe(shaEsperado);
    expect(bodyOriginal.original.read_url).toContain(original.objectKey);
  });

  it("GET /api/utility-bills/[id]/original incluye el estado de Copia en Photos sin desplazar al Original", async () => {
    const original = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: pdfMinimo("luz-pendiente"),
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    await conTenant("tenant-a", () => marcarOriginalPhotosPendiente(original.id));

    const resPendiente = (await conTenant("tenant-a", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;
    expect(resPendiente.status).toBe(200);
    const bodyPendiente = (await resPendiente.json()) as {
      fuente: string;
      photos: { estado: string | null; media_item_id: string | null; album_id: string | null };
    };
    expect(bodyPendiente.fuente).toBe("original");
    expect(bodyPendiente.photos).toEqual({
      estado: "pendiente",
      media_item_id: null,
      album_id: null,
    });

    await conTenant("tenant-a", () =>
      registrarExitoCopiaPhotos({
        id: original.id,
        mediaItemId: "media-ok-2",
        albumId: "album-ok-2",
      }),
    );

    const resCopiado = (await conTenant("tenant-a", () =>
      getOriginalDeFactura(
        ctx(`http://x/api/utility-bills/${BILL_ID_A}/original`, {
          params: { id: BILL_ID_A },
        }),
      ),
    )) as Response;
    const bodyCopiado = (await resCopiado.json()) as {
      fuente: string;
      photos: { estado: string | null; media_item_id: string | null; album_id: string | null };
    };
    expect(bodyCopiado.fuente).toBe("original");
    expect(bodyCopiado.photos).toEqual({
      estado: "copiado",
      media_item_id: "media-ok-2",
      album_id: "album-ok-2",
    });
  });

  it("GET /api/utility-bills/[id]/photos-copia aisla Tenants y maneja bordes (sin copia, desconectado, error Photos, sin DB)", async () => {
    const original = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: pdfMinimo("luz-bordes"),
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );

    const getOk = crearGetCopiaPhotos({
      obtenerAccessToken: async () => ({ ok: true, token: "ya29.photos" }),
      crearCliente: () => ({
        getMediaItem: async () => ({
          id: "m-1",
          baseUrl: "https://lh3.googleusercontent.com/lr/ok",
          productUrl: null,
        }),
      }),
    });

    // Sin copia todavía -> 404 sin_copia_en_photos
    const resSinCopia = (await conTenant("tenant-a", () =>
      getOk(ctx(`http://x/api/utility-bills/${BILL_ID_A}/photos-copia`, { params: { id: BILL_ID_A } })),
    )) as Response;
    expect(resSinCopia.status).toBe(404);
    expect(await resSinCopia.json()).toEqual({ error: "sin_copia_en_photos", original_disponible: true });

    await conTenant("tenant-a", () =>
      registrarExitoCopiaPhotos({ id: original.id, mediaItemId: "m-1", albumId: "a-1" }),
    );

    // Otro Tenant -> 404 original_no_encontrado
    const resOtroTenant = (await conTenant("tenant-b", () =>
      getOk(ctx(`http://x/api/utility-bills/${BILL_ID_A}/photos-copia`, { params: { id: BILL_ID_A } })),
    )) as Response;
    expect(resOtroTenant.status).toBe(404);

    // Photos desconectado -> 409 photos_no_conectado
    const getDesconectado = crearGetCopiaPhotos({
      obtenerAccessToken: async () => ({ ok: false, motivo: "no_conectado" }),
    });
    const resDesconectado = (await conTenant("tenant-a", () =>
      getDesconectado(ctx(`http://x/api/utility-bills/${BILL_ID_A}/photos-copia`, { params: { id: BILL_ID_A } })),
    )) as Response;
    expect(resDesconectado.status).toBe(409);
    expect(await resDesconectado.json()).toEqual({ error: "photos_no_conectado", original_disponible: true });

    // Error transitorio de Photos -> 502 photos_no_disponible
    const getErrorPhotos = crearGetCopiaPhotos({
      obtenerAccessToken: async () => ({ ok: true, token: "ya29.photos" }),
      crearCliente: () => ({
        getMediaItem: async () => {
          throw new ErrorPhotosTransitorio("quota_exceeded", "429", 429);
        },
      }),
    });
    const resError = (await conTenant("tenant-a", () =>
      getErrorPhotos(ctx(`http://x/api/utility-bills/${BILL_ID_A}/photos-copia`, { params: { id: BILL_ID_A } })),
    )) as Response;
    expect(resError.status).toBe(502);
    expect(await resError.json()).toEqual({ error: "photos_no_disponible", original_disponible: true });

    // Base no disponible en modo multi -> 503
    process.env.TENANT_MODE = "multi";
    delete process.env["TENANT_DATABASE_URL_tenant-a"];
    const resSinDb = (await conTenant("tenant-a", () =>
      getOk(ctx(`http://x/api/utility-bills/${BILL_ID_A}/photos-copia`, { params: { id: BILL_ID_A } })),
    )) as Response;
    expect(resSinDb.status).toBe(503);
    modoSingleSinDb();
  });
});

describe("Ticket 07 — Marca discreta y vista secundaria de Copia en Photos en ficha", () => {
  it("resuelve 'Copiado en Photos', 'Copia pendiente' o null según el estado", () => {
    expect(
      resolverCopiaPhotosFicha({
        photos: { estado: "copiado", media_item_id: "m-1", album_id: "a-1" },
      }),
    ).toEqual({
      estado: "copiado",
      etiqueta: "Copiado en Photos",
      tieneCopiaConsultable: true,
    });

    expect(
      resolverCopiaPhotosFicha({
        photos: { estado: "pendiente", media_item_id: null, album_id: null },
      }),
    ).toEqual({
      estado: "pendiente",
      etiqueta: "Copia pendiente",
      tieneCopiaConsultable: false,
    });

    expect(resolverCopiaPhotosFicha({ photos: { estado: null, media_item_id: null, album_id: null } })).toBeNull();
    expect(resolverCopiaPhotosFicha({})).toBeNull();
  });

  it("resuelve respuesta de copia secundaria (disponible, borrada en Google, error)", () => {
    expect(
      resolverRespuestaCopiaPhotos(200, {
        fuente: "photos",
        copia: {
          media_item_id: "m-1",
          base_url: "https://lh3.googleusercontent.com/lr/tmp",
        },
      }),
    ).toEqual({
      estado: "disponible",
      url: "https://lh3.googleusercontent.com/lr/tmp",
    });

    expect(
      resolverRespuestaCopiaPhotos(404, {
        error: "copia_borrada_en_google",
        original_disponible: true,
      }),
    ).toEqual({
      estado: "borrada_en_google",
      mensaje: "La copia ya no está en Google Photos. Tu factura y su Original siguen completos acá.",
    });

    expect(resolverRespuestaCopiaPhotos(502, { error: "photos_no_disponible" })).toEqual({
      estado: "no_disponible",
      mensaje: "No se pudo abrir la copia en Google Photos. El Original sigue disponible.",
    });
  });

  it("la vista /panel/consumos muestra marca discreta de Photos y acción secundaria sin desplazar el Original", () => {
    const consumos = readFileSync(
      join(process.cwd(), "src", "pages", "panel", "_secciones", "ServiciosFacturas.astro"),
      "utf8",
    );
    expect(consumos).toContain('id="ficha-photos-estado"');
    expect(consumos).toContain('id="ficha-photos-ver"');
    expect(consumos).toContain('id="ficha-photos-aviso"');
    expect(consumos).toContain("/photos-copia");
    expect(consumos).toContain("resolverCopiaPhotosFicha");
    expect(consumos).toContain("resolverRespuestaCopiaPhotos");
  });
});

describe("Ticket 07 — Contador de copias pendientes en Integraciones", () => {
  let fakeStorage: FakeObjectStorage;

  beforeEach(() => {
    modoSingleSinDb();
    resetStore();
    fakeStorage = new FakeObjectStorage({
      baseUrl: "https://fake-r2.test",
      ahora: () => new Date("2026-12-03T00:00:00.000Z"),
    });
    setObjectStorageParaTests(fakeStorage);
  });

  afterEach(() => {
    setObjectStorageParaTests(null);
  });

  it("cuenta solo copias pendientes de facturas de servicios del Tenant (incluyendo las que agotaron reintentos)", async () => {
    const bill2 = "22222222-2222-4222-8222-222222222222";
    const bill3 = "33333333-3333-4333-8333-333333333333";

    const pend1 = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: pdfMinimo("pendiente-1"),
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    await conTenant("tenant-a", () => marcarOriginalPhotosPendiente(pend1.id));

    const pendAgotado = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: pdfMinimo("pendiente-agotado"),
        contentType: "application/pdf",
        utilityBillId: bill2,
      }),
    );
    await conTenant("tenant-a", () => marcarOriginalPhotosPendiente(pendAgotado.id));
    await conTenant("tenant-a", () =>
      registrarFalloCopiaPhotos({
        id: pendAgotado.id,
        error: "quota_exceeded",
        incrementarIntentos: false,
        intentosForzados: 3,
      }),
    );

    const copiado = await conTenant("tenant-a", () =>
      subirOriginalServidor({
        body: pdfMinimo("ya-copiado"),
        contentType: "application/pdf",
        utilityBillId: bill3,
      }),
    );
    await conTenant("tenant-a", () =>
      registrarExitoCopiaPhotos({
        id: copiado.id,
        mediaItemId: "m-copiado",
        albumId: "a-copiado",
      }),
    );

    const otroTenant = await conTenant("tenant-b", () =>
      subirOriginalServidor({
        body: pdfMinimo("pendiente-otro-tenant"),
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    await conTenant("tenant-b", () => marcarOriginalPhotosPendiente(otroTenant.id));

    expect(await conTenant("tenant-a", () => contarCopiasPendientesPhotos())).toBe(2);
    expect(await contarCopiasPendientesPhotos("tenant-a")).toBe(2);
    expect(await contarCopiasPendientesPhotos("tenant-b")).toBe(1);
  });

  it("IntegracionGmail.astro muestra el contador de copias pendientes junto a la salud de Gmail", () => {
    const integracion = readFileSync(
      join(process.cwd(), "src", "components", "panel", "IntegracionGmail.astro"),
      "utf8",
    );
    const idxSaludGmail = integracion.indexOf('id="salud-gmail" data-estado={salud.estado}');
    const idxCierreSaludGmail = integracion.indexOf("</section>", idxSaludGmail);
    const bloqueSaludGmail = integracion.slice(idxSaludGmail, idxCierreSaludGmail);
    expect(idxSaludGmail).toBeGreaterThan(-1);
    expect(bloqueSaludGmail).toContain('id="photos-copias-pendientes"');
    expect(bloqueSaludGmail).toContain("saludPhotos.copiasPendientes");
  });
});

const hayPG = Boolean(process.env.PG_TEST_URL_A && process.env.PG_TEST_URL_B);

const TENANT_PG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_PG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe.skipIf(!hayPG)("Ticket 07 (Postgres A/B): contador de copias pendientes en salud de Photos", () => {
  const bytesA = pdfMinimo("pg-ticket-07-pendiente-a");
  const shaA = createHash("sha256").update(bytesA).digest("hex");

  beforeEach(() => {
    process.env.TENANT_MODE = "multi";
    process.env[`TENANT_DATABASE_URL_${TENANT_PG_A}`] = process.env.PG_TEST_URL_A ?? "";
    process.env[`TENANT_DATABASE_URL_${TENANT_PG_B}`] = process.env.PG_TEST_URL_B ?? "";
    setObjectStorageParaTests(
      new FakeObjectStorage({
        baseUrl: "https://fake-r2.pg",
        ahora: () => new Date("2026-12-03T00:00:00.000Z"),
      }),
    );
  });

  afterEach(async () => {
    setObjectStorageParaTests(null);
    for (const tenant of [TENANT_PG_A, TENANT_PG_B] as const) {
      await conTenant(tenant, async () => {
        await getTenantDb().delete(mediaOriginales).where(eq(mediaOriginales.sha256, shaA));
      });
    }
    delete process.env[`TENANT_DATABASE_URL_${TENANT_PG_A}`];
    delete process.env[`TENANT_DATABASE_URL_${TENANT_PG_B}`];
    modoSingleSinDb();
  });

  it("leerSaludConexionPhotos reporta copiasPendientes aisladas por Tenant en Postgres", async () => {
    const origA = await conTenant(TENANT_PG_A, () =>
      subirOriginalServidor({
        body: bytesA,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_A,
      }),
    );
    await conTenant(TENANT_PG_A, () => marcarOriginalPhotosPendiente(origA.id));

    const saludA = await leerSaludConexionPhotos(TENANT_PG_A);
    const saludB = await leerSaludConexionPhotos(TENANT_PG_B);

    expect(saludA.copiasPendientes).toBe(1);
    expect(saludB.copiasPendientes).toBe(0);
  });
});
