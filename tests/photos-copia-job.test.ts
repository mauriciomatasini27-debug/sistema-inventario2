import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asegurarBasePrivada } from "./helpers/pg-privada.js";
import { getTenantDb } from "../src/lib/db.js";
import { googleConnections } from "../src/db/schema-google.js";
import { mediaOriginales } from "../src/db/schema-media.js";
import { FakeObjectStorage, setObjectStorageParaTests } from "../src/lib/media/storage.js";
import { subirOriginalServidor } from "../src/lib/media/subir-original.js";
import { ErrorRenderPdf } from "../src/lib/media/pdf-render.js";
import { registrarOriginal, obtenerOriginalPorId } from "../src/lib/repos/media-originales.js";
import {
  guardarConexionPhotos,
  leerConexionPhotos,
  leerSaludConexionPhotos,
  marcarConexionPhotos,
} from "../src/lib/repos/google-conexiones.js";
import { altaCuenta, obtenerMetadatosFacturaServicio, registrarFactura } from "../src/lib/repos/servicios.js";
import { CONSENTIMIENTO_PHOTOS_VERSION, SCOPES_PHOTOS } from "../src/modules/integraciones/google-oauth.js";
import {
  crearClientePhotos,
  ErrorPhotosTransitorio,
  type PhotosApi,
} from "../src/modules/integraciones/photos-cliente.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { control, resetStore } from "../src/lib/store.js";
import {
  backoffCopiaPhotosMs,
  ejecutarJobCopiaPhotos,
  encolarCopiaPhotosSiCorresponde,
  MAX_INTENTOS_COPIA_PHOTOS,
} from "../src/jobs/photos.js";
import { POST as postJobPhotosCopia } from "../src/pages/api/jobs/photos-copia.js";
import { POST as postUploadUrl } from "../src/pages/api/media/upload-url.js";
import { ctx } from "./helpers/ctx.js";

const URL_A = process.env.PG_TEST_URL_A;
const URL_B = process.env.PG_TEST_URL_B;
const TENANT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BILL_ID_1 = "11111111-1111-4111-8111-111111111111";
const BILL_ID_2 = "22222222-2222-4222-8222-222222222222";

const envOrig = { ...process.env };
const suite = URL_A && URL_B ? describe : describe.skip;

function shaDe(etiqueta: string): string {
  return etiqueta.padEnd(64, "a").slice(0, 64).replace(/[^0-9a-f]/g, "a");
}

suite("Ticket 05 — Job asíncrono de Copia en Photos para facturas de servicios", () => {
  let fakeStorage: FakeObjectStorage;
  let sqlA: ReturnType<typeof postgres> | null = null;
  let sqlB: ReturnType<typeof postgres> | null = null;

  beforeAll(async () => {
    const urlA = await asegurarBasePrivada("photos_copia_job_a", URL_A!);
    const urlB = await asegurarBasePrivada("photos_copia_job_b", URL_B!);
    process.env.TENANT_MODE = "multi";
    process.env[`TENANT_DATABASE_URL_${TENANT_A}`] = urlA;
    process.env[`TENANT_DATABASE_URL_${TENANT_B}`] = urlB;
    process.env.CONTROL_DATABASE_URL = urlA;
    process.env.INTEGRATIONS_KMS_KEY_B64 = randomBytes(32).toString("base64");
    process.env.INTEGRATIONS_KMS_KEY_ID = "k-photos-test";
    process.env.GOOGLE_INTEGRATIONS_CLIENT_ID = "cid-photos";
    process.env.GOOGLE_INTEGRATIONS_CLIENT_SECRET = "csec-photos";
    process.env.GOOGLE_INTEGRATIONS_REDIRECT = "https://app.test/api/integrations/callback";
    process.env.JOBS_SECRET = "secret-job-photos";

    sqlA = postgres(urlA, { max: 1 });
    sqlB = postgres(urlB, { max: 1 });
    for (const [sql, tenantId, sub, slug] of [
      [sqlA, TENANT_A, "sub-dueno-a", "comercio-a-photos"],
      [sqlB, TENANT_B, "sub-dueno-b", "comercio-b-photos"],
    ] as const) {
      await sql`
        insert into users (google_sub, email, email_verificado, estado)
        values (${sub}, ${`${slug}@ejemplo.com`}, true, 'activo')
        on conflict (google_sub) do nothing
      `;
      await sql`
        insert into tenants (id, nombre_comercio, slug, plan, estado, owner_google_sub)
        values (${tenantId}, ${slug}, ${slug}, 'pro', 'activo', ${sub})
        on conflict (id) do nothing
      `;
    }
  });

  afterAll(async () => {
    setObjectStorageParaTests(null);
    await sqlA?.end();
    await sqlB?.end();
    for (const k of Object.keys(process.env)) {
      if (!(k in envOrig)) delete process.env[k];
    }
    Object.assign(process.env, envOrig);
  });

  beforeEach(async () => {
    resetStore();
    control.tenants.set(TENANT_A, {
      id: TENANT_A,
      nombreComercio: "Comercio A",
      slug: "comercio-a-photos",
      plan: "pro",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-a",
      esDemo: false,
    });
    control.tenants.set(TENANT_B, {
      id: TENANT_B,
      nombreComercio: "Comercio B",
      slug: "comercio-b-photos",
      plan: "pro",
      estado: "activo",
      moneda: "ARS",
      ownerGoogleSub: "sub-dueno-b",
      esDemo: false,
    });
    fakeStorage = new FakeObjectStorage({
      baseUrl: "https://fake-r2.test",
      ahora: () => new Date("2026-12-02T23:00:00.000Z"),
    });
    setObjectStorageParaTests(fakeStorage);

    for (const tenantId of [TENANT_A, TENANT_B]) {
      const db = getTenantDb(tenantId);
      await db.delete(mediaOriginales).where(eq(mediaOriginales.tenantId, tenantId));
      await db.delete(googleConnections).where(eq(googleConnections.tenantId, tenantId));
    }
  });

  it("no encola con interruptor apagado ni retroactivamente al activar o reconectar", async () => {
    const previo = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("previo1"),
        contentType: "image/jpeg",
        bytes: 1200,
        objectKey: `facturas/${TENANT_A}/${shaDe("previo1")}.jpg`,
        moduloOrigen: "utilities",
        utilityBillId: BILL_ID_1,
      }),
    );

    const resApagado = await conTenant(TENANT_A, () =>
      encolarCopiaPhotosSiCorresponde({ tenantId: TENANT_A, original: previo }),
    );
    expect(resApagado).toEqual({ encolado: false, motivo: "photos_inactivo" });

    const leidoAntes = await conTenant(TENANT_A, () => obtenerOriginalPorId(previo.id));
    expect(leidoAntes?.photosEstado).toBeNull();

    // Activar Photos NO encola el Original previo
    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-1",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno",
    });

    const leidoTrasActivar = await conTenant(TENANT_A, () => obtenerOriginalPorId(previo.id));
    expect(leidoTrasActivar?.photosEstado).toBeNull();

    // Desconectar y volver a conectar tampoco encola Originales que ingresaron desconectados
    await marcarConexionPhotos({
      tenantId: TENANT_A,
      estado: "revocada",
      evento: "desconectada",
      motivo: "usuario",
      actor: "sub-dueno",
    });

    const duranteDesconexion = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("descon1"),
        contentType: "image/jpeg",
        bytes: 1400,
        objectKey: `facturas/${TENANT_A}/${shaDe("descon1")}.jpg`,
        moduloOrigen: "utilities",
        utilityBillId: BILL_ID_2,
      }),
    );
    const resDescon = await conTenant(TENANT_A, () =>
      encolarCopiaPhotosSiCorresponde({ tenantId: TENANT_A, original: duranteDesconexion }),
    );
    expect(resDescon).toEqual({ encolado: false, motivo: "photos_inactivo" });

    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-2",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno",
    });

    const leidoTrasReconectar = await conTenant(TENANT_A, () =>
      obtenerOriginalPorId(duranteDesconexion.id),
    );
    expect(leidoTrasReconectar?.photosEstado).toBeNull();
  });

  it("solo encola facturas de servicios en formato imagen; excluye compras, tickets e inventario", async () => {
    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-1",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno",
    });

    const compra = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("compra1"),
        contentType: "image/jpeg",
        bytes: 1000,
        objectKey: `facturas/${TENANT_A}/${shaDe("compra1")}.jpg`,
        moduloOrigen: "purchases",
      }),
    );
    const caja = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("caja1"),
        contentType: "image/webp",
        bytes: 1000,
        objectKey: `facturas/${TENANT_A}/${shaDe("caja1")}.webp`,
        moduloOrigen: "tickets",
      }),
    );
    const servicioImg = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("serv1"),
        contentType: "image/jpeg",
        bytes: 1500,
        objectKey: `facturas/${TENANT_A}/${shaDe("serv1")}.jpg`,
        moduloOrigen: "utilities",
        utilityBillId: BILL_ID_1,
      }),
    );

    expect(
      await conTenant(TENANT_A, () =>
        encolarCopiaPhotosSiCorresponde({ tenantId: TENANT_A, original: compra }),
      ),
    ).toEqual({ encolado: false, motivo: "modulo_no_alcanzado" });

    expect(
      await conTenant(TENANT_A, () =>
        encolarCopiaPhotosSiCorresponde({ tenantId: TENANT_A, original: caja }),
      ),
    ).toEqual({ encolado: false, motivo: "modulo_no_alcanzado" });

    expect(
      await conTenant(TENANT_A, () =>
        encolarCopiaPhotosSiCorresponde({ tenantId: TENANT_A, original: servicioImg }),
      ),
    ).toEqual({ encolado: true, motivo: "encolado" });

    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(compra.id)))?.photosEstado).toBeNull();
    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(caja.id)))?.photosEstado).toBeNull();
    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(servicioImg.id)))?.photosEstado).toBe("pendiente");
  });

  it("crea un álbum por Tenant y tipo de servicio sin datos fiscales, lo cachea en photos_albumes y sube con descripción de metadatos", async () => {
    const albumesCreados: Array<{ title: string; id: string }> = [];
    const itemsCreados: Array<{
      albumId: string;
      fileName: string;
      description: string;
      bytesLen: number;
      contentType: string;
    }> = [];
    let seqAlbum = 0;
    let seqItem = 0;
    const uploads = new Map<string, { bytes: Uint8Array; contentType: string }>();

    const fakePhotos: PhotosApi = {
      async createAlbum({ title }) {
        const id = `album-${++seqAlbum}`;
        albumesCreados.push({ title, id });
        return { id, title };
      },
      async uploadBytes({ bytes, contentType }) {
        const tok = `utok-${uploads.size + 1}`;
        uploads.set(tok, { bytes, contentType });
        return tok;
      },
      async createMediaItem({ albumId, uploadToken, fileName, description }) {
        const up = uploads.get(uploadToken);
        if (!up) throw new Error("uploadToken desconocido");
        const id = `media-${++seqItem}`;
        itemsCreados.push({
          albumId,
          fileName,
          description,
          bytesLen: up.bytes.byteLength,
          contentType: up.contentType,
        });
        return { id };
      },
    };

    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "ya29.fake-photos", expires_in: 3600 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`URL inesperada en test: ${url}`);
    };

    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno-a@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-a",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno-a",
    });

    const numCuentaLuz = `CTA${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const cuentaLuz = await conTenant(TENANT_A, () =>
      altaCuenta({
        servicio: "luz",
        proveedor: "Edenor",
        titular: "Comercio Alfa CUIT 30-71234567-8",
        numeroCuenta: numCuentaLuz,
        debitoAutomatico: false,
      }),
    );
    expect(cuentaLuz.ok).toBe(true);
    if (!cuentaLuz.ok) throw new Error("cuenta fallida");

    const factura1 = await conTenant(TENANT_A, () =>
      registrarFactura({
        accountId: cuentaLuz.accountId,
        messageId: `msg-luz-1-${randomUUID()}`,
        periodo: "2026-11",
        vencimiento: "2026-12-15",
        montoCentavos: 1250050n,
        necesitaRevision: false,
        origen: "ocr",
        confianzaMonto: "alta",
        confianzaVencimiento: "alta",
      }),
    );
    const factura2 = await conTenant(TENANT_A, () =>
      registrarFactura({
        accountId: cuentaLuz.accountId,
        messageId: `msg-luz-2-${randomUUID()}`,
        periodo: "2026-12",
        vencimiento: "2027-01-15",
        montoCentavos: 980000n,
        necesitaRevision: false,
        origen: "ocr",
        confianzaMonto: "alta",
        confianzaVencimiento: "alta",
      }),
    );
    expect(factura1.ok && factura2.ok).toBe(true);
    if (!factura1.ok || !factura2.ok) throw new Error("facturas fallidas");

    const img1 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const img2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6, 7]);
    const key1 = `facturas/${TENANT_A}/${shaDe("luz1")}.jpg`;
    const key2 = `facturas/${TENANT_A}/${shaDe("luz2")}.jpg`;
    await fakeStorage.putObject({ objectKey: key1, contentType: "image/jpeg", body: img1 });
    await fakeStorage.putObject({ objectKey: key2, contentType: "image/jpeg", body: img2 });

    const orig1 = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("luz1"),
        contentType: "image/jpeg",
        bytes: img1.byteLength,
        objectKey: key1,
        moduloOrigen: "utilities",
        utilityBillId: factura1.factura.id,
      }),
    );
    const orig2 = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("luz2"),
        contentType: "image/jpeg",
        bytes: img2.byteLength,
        objectKey: key2,
        moduloOrigen: "utilities",
        utilityBillId: factura2.factura.id,
      }),
    );

    await conTenant(TENANT_A, () => encolarCopiaPhotosSiCorresponde({ tenantId: TENANT_A, original: orig1 }));
    await conTenant(TENANT_A, () => encolarCopiaPhotosSiCorresponde({ tenantId: TENANT_A, original: orig2 }));

    const resumen = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fakeFetch,
          crearClientePhotos: () => fakePhotos,
          storage: fakeStorage,
          ahoraMs: Date.parse("2026-12-02T23:05:00.000Z"),
        },
      ),
    );

    expect(resumen.copiados).toBe(2);
    expect(resumen.pendientes).toBe(0);

    // Solo se creó 1 álbum para "luz" y se reutilizó para la segunda factura
    expect(albumesCreados).toHaveLength(1);
    expect(albumesCreados[0]!.title).toBe("Facturas - Luz");
    // Sin datos fiscales sensibles en el nombre del álbum
    expect(albumesCreados[0]!.title).not.toMatch(/30-71234567-8|CTA-998877|Alfa|CUIT/i);

    // Álbum cacheado en google_connections.photos_albumes
    const conn = await leerConexionPhotos(TENANT_A);
    expect(conn?.photosAlbumes).toEqual({ luz: "album-1" });

    // Descripción contiene servicio, proveedor, cuenta, vencimiento y monto
    expect(itemsCreados).toHaveLength(2);
    expect(itemsCreados[0]!.albumId).toBe("album-1");
    expect(itemsCreados[0]!.description).toContain("Luz");
    expect(itemsCreados[0]!.description).toContain("Edenor");
    expect(itemsCreados[0]!.description).toContain(numCuentaLuz);
    expect(itemsCreados[0]!.description).toContain("2026-12-15");
    expect(itemsCreados[0]!.description).toContain("12.500,50");

    // Estado persistido en media_originales
    const leido1 = await conTenant(TENANT_A, () => obtenerOriginalPorId(orig1.id));
    const leido2 = await conTenant(TENANT_A, () => obtenerOriginalPorId(orig2.id));
    expect(leido1?.photosEstado).toBe("copiado");
    expect(leido1?.photosAlbumId).toBe("album-1");
    expect(leido1?.photosMediaItemId).toBe("media-1");
    expect(leido2?.photosEstado).toBe("copiado");
    expect(leido2?.photosAlbumId).toBe("album-1");
    expect(leido2?.photosMediaItemId).toBe("media-2");
  });

  it("reintenta con backoff ante fallos transitorios/cuota y tras 3 fallos marca pendiente sin reintentar en bucle", async () => {
    let llamadasUpload = 0;
    const fakePhotosFallando: PhotosApi = {
      async createAlbum({ title }) {
        return { id: "album-gas-1", title };
      },
      async uploadBytes() {
        llamadasUpload++;
        throw new ErrorPhotosTransitorio("quota_exceeded", "429 cuota excedida", 429);
      },
      async createMediaItem() {
        throw new Error("no debería llegar");
      },
    };
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ access_token: "ya29.ok", expires_in: 3600 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno-a@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-retry",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno-a",
    });

    const cuentaGas = await conTenant(TENANT_A, () =>
      altaCuenta({
        servicio: "gas",
        proveedor: "Metrogas",
        titular: "Comercio Alfa",
        numeroCuenta: `GAS${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`,
        debitoAutomatico: false,
      }),
    );
    if (!cuentaGas.ok) throw new Error("cuenta fallida");

    const factura = await conTenant(TENANT_A, () =>
      registrarFactura({
        accountId: cuentaGas.accountId,
        messageId: `msg-gas-${randomUUID()}`,
        periodo: "2026-11",
        vencimiento: "2026-12-20",
        montoCentavos: 450000n,
        necesitaRevision: false,
        origen: "ocr",
        confianzaMonto: "alta",
        confianzaVencimiento: "alta",
      }),
    );
    if (!factura.ok) throw new Error("factura fallida");

    const img = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);
    const key = `facturas/${TENANT_A}/${shaDe("gas1")}.jpg`;
    await fakeStorage.putObject({ objectKey: key, contentType: "image/jpeg", body: img });

    const orig = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("gas1"),
        contentType: "image/jpeg",
        bytes: img.byteLength,
        objectKey: key,
        moduloOrigen: "utilities",
        utilityBillId: factura.factura.id,
      }),
    );
    await conTenant(TENANT_A, () =>
      encolarCopiaPhotosSiCorresponde({
        tenantId: TENANT_A,
        original: orig,
        ahora: new Date("2026-12-02T23:00:00.000Z"),
      }),
    );

    const t0 = Date.parse("2026-12-02T23:00:00.000Z");

    // Intento 1 -> falla y queda para reintento
    const r1 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        { fetchImpl: fakeFetch, crearClientePhotos: () => fakePhotosFallando, storage: fakeStorage, ahoraMs: t0 },
      ),
    );
    expect(r1.reintentar).toBe(1);
    expect(r1.pendientes).toBe(0);
    expect(llamadasUpload).toBe(1);

    // Antes de cumplir backoff(1) NO debe reintentar
    const rTemprano = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fakeFetch,
          crearClientePhotos: () => fakePhotosFallando,
          storage: fakeStorage,
          ahoraMs: t0 + backoffCopiaPhotosMs(1) - 1000,
        },
      ),
    );
    expect(rTemprano.procesados).toBe(0);
    expect(llamadasUpload).toBe(1);

    // Intento 2 tras cumplir backoff(1)
    const t1 = t0 + backoffCopiaPhotosMs(1);
    const r2 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        { fetchImpl: fakeFetch, crearClientePhotos: () => fakePhotosFallando, storage: fakeStorage, ahoraMs: t1 },
      ),
    );
    expect(r2.reintentar).toBe(1);
    expect(llamadasUpload).toBe(2);

    // Intento 3 tras cumplir backoff(2) -> alcanza MAX_INTENTOS_COPIA_PHOTOS (3) y queda pendiente
    const t2 = t1 + backoffCopiaPhotosMs(2);
    const r3 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        { fetchImpl: fakeFetch, crearClientePhotos: () => fakePhotosFallando, storage: fakeStorage, ahoraMs: t2 },
      ),
    );
    expect(r3.reintentar).toBe(0);
    expect(r3.pendientes).toBe(1);
    expect(llamadasUpload).toBe(3);

    const estadoFinal = await conTenant(TENANT_A, () => obtenerOriginalPorId(orig.id));
    expect(estadoFinal?.photosEstado).toBe("pendiente");
    expect(estadoFinal?.photosIntentos).toBe(MAX_INTENTOS_COPIA_PHOTOS);
    expect(estadoFinal?.photosUltimoError).toBe("quota_exceeded");

    // Una 4ta corrida mucho después ya NO vuelve a intentar
    const r4 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fakeFetch,
          crearClientePhotos: () => fakePhotosFallando,
          storage: fakeStorage,
          ahoraMs: t2 + 24 * 60 * 60_000,
        },
      ),
    );
    expect(r4.procesados).toBe(0);
    expect(llamadasUpload).toBe(3);
  });

  it("ante invalid_grant marca la conexión para reconexión y evita bucle de reintentos", async () => {
    let llamadasOAuth = 0;
    const fetchInvalidGrant: typeof fetch = async () => {
      llamadasOAuth++;
      return new Response(
        JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    };

    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno-a@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-revocado",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno-a",
    });

    const img = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
    const key = `facturas/${TENANT_A}/${shaDe("ig1")}.jpg`;
    await fakeStorage.putObject({ objectKey: key, contentType: "image/jpeg", body: img });

    const orig = await conTenant(TENANT_A, () =>
      registrarOriginal({
        sha256: shaDe("ig1"),
        contentType: "image/jpeg",
        bytes: img.byteLength,
        objectKey: key,
        moduloOrigen: "utilities",
        utilityBillId: BILL_ID_1,
      }),
    );
    await conTenant(TENANT_A, () =>
      encolarCopiaPhotosSiCorresponde({ tenantId: TENANT_A, original: orig }),
    );

    const r1 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        { fetchImpl: fetchInvalidGrant, storage: fakeStorage },
      ),
    );
    expect(r1.conexionActiva).toBe(false);
    expect(r1.errorConexion).toBe("invalid_grant");
    expect(llamadasOAuth).toBe(1);

    const salud = await leerSaludConexionPhotos(TENANT_A);
    expect(salud.activa).toBe(false);
    expect(salud.requiereReconexion).toBe(true);
    expect(salud.avisoDueño).toContain("invalid_grant");

    // Segunda corrida del job NO vuelve a llamar a OAuth (sin bucle de reintentos)
    const r2 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        { fetchImpl: fetchInvalidGrant, storage: fakeStorage },
      ),
    );
    expect(r2.procesados).toBe(0);
    expect(r2.conexionActiva).toBe(false);
    expect(llamadasOAuth).toBe(1);
  });

  it("cliente HTTP de Google Photos envía headers correctos y clasifica 429 como error transitorio", async () => {
    const llamadas: Array<{ url: string; method: string; headers: Headers }> = [];
    const fetchCliente: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      llamadas.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers) });
      if (url.endsWith("/v1/albums")) {
        return new Response(JSON.stringify({ id: "alb-http-1", title: "Facturas - Agua" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/v1/uploads")) {
        return new Response("too many requests", { status: 429 });
      }
      throw new Error(`URL inesperada: ${url}`);
    };

    const cliente = crearClientePhotos({ accessToken: "ya29.test", fetchImpl: fetchCliente });
    const album = await cliente.createAlbum({ title: "Facturas - Agua" });
    expect(album).toEqual({ id: "alb-http-1", title: "Facturas - Agua" });
    expect(llamadas[0]?.headers.get("authorization")).toBe("Bearer ya29.test");

    await expect(
      cliente.uploadBytes({ bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg" }),
    ).rejects.toBeInstanceOf(ErrorPhotosTransitorio);
    expect(llamadas[1]?.headers.get("x-goog-upload-protocol")).toBe("raw");
    expect(llamadas[1]?.headers.get("x-goog-upload-content-type")).toBe("image/jpeg");
  });

  it("endpoint POST /api/jobs/photos-copia exige secreto de job y aisla Tenants", async () => {
    const sinSecreto = await postJobPhotosCopia(
      ctx("http://x/api/jobs/photos-copia", { method: "POST" }),
    );
    expect(sinSecreto.status).toBe(403);

    const conSecreto = await postJobPhotosCopia(
      ctx("http://x/api/jobs/photos-copia", {
        method: "POST",
        headers: {
          "X-Job-Secret": "secret-job-photos",
          "X-Tenant-Id": TENANT_B,
        },
      }),
    );
    expect(conSecreto.status).toBe(200);
    const body = (await conSecreto.json()) as { procesados: number; conexionActiva: boolean };
    expect(body.procesados).toBe(0);
    expect(body.conexionActiva).toBe(false);
  });

  it("upload-url encola Copia en Photos solo para utilities con conexión activa y jamás bloquea compras ni sin conexión", async () => {
    const sha1 = shaDe("up1");
    const rSinConn = await conTenant(TENANT_A, () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 1200,
            sha256: sha1,
            modulo_origen: "utilities",
            utility_bill_id: BILL_ID_1,
          },
        }),
      ),
    );
    expect(rSinConn.status).toBe(201);
    const j1 = (await rSinConn.json()) as { id: string };
    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(j1.id)))?.photosEstado).toBeNull();

    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno-a@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-up",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno-a",
    });

    const sha2 = shaDe("up2");
    const rConConn = await conTenant(TENANT_A, () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/webp",
            bytes: 1800,
            sha256: sha2,
            modulo_origen: "utilities",
            utility_bill_id: BILL_ID_2,
          },
        }),
      ),
    );
    expect(rConConn.status).toBe(201);
    const j2 = (await rConConn.json()) as { id: string };
    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(j2.id)))?.photosEstado).toBe("pendiente");

    const sha3 = shaDe("up3");
    const rCompra = await conTenant(TENANT_A, () =>
      postUploadUrl(
        ctx("http://x/api/media/upload-url", {
          method: "POST",
          body: {
            content_type: "image/jpeg",
            bytes: 900,
            sha256: sha3,
            modulo_origen: "purchases",
          },
        }),
      ),
    );
    expect(rCompra.status).toBe(201);
    const j3 = (await rCompra.json()) as { id: string };
    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(j3.id)))?.photosEstado).toBeNull();
  });

  it("Ticket 06: subirOriginalServidor encola PDF de factura de servicio solo cuando Photos está activo", async () => {
    const pdfBytes = new Uint8Array(Buffer.from("%PDF-1.4\n%factura-servicio\n%%EOF"));

    const sinConn = await conTenant(TENANT_A, () =>
      subirOriginalServidor({
        body: pdfBytes,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_1,
        moduloOrigen: "utilities",
      }),
    );
    expect(sinConn.contentType).toBe("application/pdf");
    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(sinConn.id)))?.photosEstado).toBeNull();

    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno-a@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-pdf-1",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno-a",
    });

    const pdfBytes2 = new Uint8Array(Buffer.from("%PDF-1.4\n%factura-servicio-2\n%%EOF"));
    const conConn = await conTenant(TENANT_A, () =>
      subirOriginalServidor({
        body: pdfBytes2,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_2,
        moduloOrigen: "utilities",
      }),
    );
    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(conConn.id)))?.photosEstado).toBe("pendiente");

    const pdfCompra = new Uint8Array(Buffer.from("%PDF-1.4\n%factura-compra\n%%EOF"));
    const deCompra = await conTenant(TENANT_A, () =>
      subirOriginalServidor({
        body: pdfCompra,
        contentType: "application/pdf",
        utilityBillId: BILL_ID_2,
        moduloOrigen: "purchases",
      }),
    );
    expect((await conTenant(TENANT_A, () => obtenerOriginalPorId(deCompra.id)))?.photosEstado).toBeNull();
  });

  it("Ticket 06: cuando el Original es PDF, el job renderiza página 1 a JPEG, la sube a Photos y preserva el PDF intacto en R2", async () => {
    const pdfBytes = new Uint8Array(Buffer.from("%PDF-1.4\n%factura-luz-pdf-multipage\n%%EOF"));
    const jpegRenderizado = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22, 0xff, 0xd9]);
    const llamadasRender: Uint8Array[] = [];
    const subidasPhotos: Array<{
      bytes: Uint8Array;
      contentType: string;
      fileName: string;
      albumId: string;
      description: string;
    }> = [];

    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno-a@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-pdf-2",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno-a",
    });

    const numCuenta = `CTAPDF${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const cuenta = await conTenant(TENANT_A, () =>
      altaCuenta({
        servicio: "luz",
        proveedor: "Edenor",
        titular: "Comercio Alfa",
        numeroCuenta: numCuenta,
        debitoAutomatico: false,
      }),
    );
    expect(cuenta.ok).toBe(true);
    if (!cuenta.ok) throw new Error("cuenta fallida");

    const factura = await conTenant(TENANT_A, () =>
      registrarFactura({
        accountId: cuenta.accountId,
        messageId: `msg-pdf-luz-${randomUUID()}`,
        periodo: "2026-12",
        vencimiento: "2026-12-20",
        montoCentavos: 4520000n,
        necesitaRevision: false,
        origen: "ocr",
        confianzaMonto: "alta",
        confianzaVencimiento: "alta",
      }),
    );
    expect(factura.ok).toBe(true);
    if (!factura.ok) throw new Error("factura fallida");

    const original = await conTenant(TENANT_A, () =>
      subirOriginalServidor({
        body: pdfBytes,
        contentType: "application/pdf",
        utilityBillId: factura.factura.id,
        moduloOrigen: "utilities",
      }),
    );

    let ultimoUpload: { bytes: Uint8Array; contentType: string } | null = null;
    const photosFake: PhotosApi = {
      async createAlbum({ title }) {
        return { id: `alb-${title.toLowerCase()}`, title };
      },
      async uploadBytes({ bytes, contentType }) {
        ultimoUpload = { bytes, contentType };
        return "tok-pdf-jpg-1";
      },
      async createMediaItem({ albumId, fileName, description }) {
        subidasPhotos.push({
          bytes: ultimoUpload!.bytes,
          contentType: ultimoUpload!.contentType,
          fileName,
          albumId,
          description,
        });
        return { id: "media-pdf-1" };
      },
    };

    const fetchOAuth = async () =>
      new Response(JSON.stringify({ access_token: "at-pdf-1", expires_in: 3600 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const resumen = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fetchOAuth as typeof fetch,
          crearClientePhotos: () => photosFake,
          storage: fakeStorage,
          renderPdfPagina1: async (bytes) => {
            llamadasRender.push(bytes);
            return jpegRenderizado;
          },
          ahoraMs: Date.parse("2026-12-02T23:10:00.000Z"),
        },
      ),
    );

    expect(resumen.procesados).toBe(1);
    expect(resumen.copiados).toBe(1);
    expect(resumen.pendientes).toBe(0);
    expect(resumen.omitidos).toBe(0);

    expect(llamadasRender).toHaveLength(1);
    expect(Buffer.from(llamadasRender[0]!)).toEqual(Buffer.from(pdfBytes));

    expect(subidasPhotos).toHaveLength(1);
    expect(subidasPhotos[0]!.contentType).toBe("image/jpeg");
    expect(subidasPhotos[0]!.fileName.endsWith(".jpg")).toBe(true);
    expect(Buffer.from(subidasPhotos[0]!.bytes)).toEqual(Buffer.from(jpegRenderizado));
    expect(subidasPhotos[0]!.description).toContain("Edenor");

    const registroActualizado = await conTenant(TENANT_A, () => obtenerOriginalPorId(original.id));
    expect(registroActualizado?.photosEstado).toBe("copiado");
    expect(registroActualizado?.photosMediaItemId).toBe("media-pdf-1");
    expect(registroActualizado?.contentType).toBe("application/pdf");

    // El PDF original completo permanece intacto en R2
    const objetoEnR2 = await fakeStorage.getObject({ objectKey: original.objectKey });
    expect(objetoEnR2).not.toBeNull();
    expect(objetoEnR2?.contentType).toBe("application/pdf");
    expect(Buffer.from(objetoEnR2!.body)).toEqual(Buffer.from(pdfBytes));
  });

  it("Ticket 06: si el renderizado de PDF falla, reintenta con backoff y tras 3 fallos marca pendiente sin afectar factura ni Original", async () => {
    const pdfBytes = new Uint8Array(Buffer.from("%PDF-1.4\n%pdf-roto\n%%EOF"));

    await guardarConexionPhotos({
      tenantId: TENANT_A,
      cuentaEmail: "dueno-a@comercio.test",
      scopes: SCOPES_PHOTOS,
      refreshToken: "rt-photos-pdf-fail",
      consentimientoVersion: CONSENTIMIENTO_PHOTOS_VERSION,
      consentidoPor: "sub-dueno-a",
    });

    const numCuentaFail = `CTAGAS${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const cuenta = await conTenant(TENANT_A, () =>
      altaCuenta({
        servicio: "gas",
        proveedor: "Metrogas",
        titular: "Comercio Alfa",
        numeroCuenta: numCuentaFail,
        debitoAutomatico: false,
      }),
    );
    expect(cuenta.ok).toBe(true);
    if (!cuenta.ok) throw new Error("cuenta fallida");

    const factura = await conTenant(TENANT_A, () =>
      registrarFactura({
        accountId: cuenta.accountId,
        messageId: `msg-pdf-gas-${randomUUID()}`,
        periodo: "2026-12",
        vencimiento: "2026-12-25",
        montoCentavos: 1890000n,
        necesitaRevision: false,
        origen: "ocr",
        confianzaMonto: "alta",
        confianzaVencimiento: "alta",
      }),
    );
    expect(factura.ok).toBe(true);
    if (!factura.ok) throw new Error("factura fallida");

    const original = await conTenant(TENANT_A, () =>
      subirOriginalServidor({
        body: pdfBytes,
        contentType: "application/pdf",
        utilityBillId: factura.factura.id,
        moduloOrigen: "utilities",
      }),
    );

    const photosFake: PhotosApi = {
      async createAlbum({ title }) {
        return { id: `alb-${title.toLowerCase()}`, title };
      },
      async uploadBytes() {
        throw new Error("no debería subir bytes si falló el render");
      },
      async createMediaItem() {
        throw new Error("no debería crear media item si falló el render");
      },
    };

    const fetchOAuth = async () =>
      new Response(JSON.stringify({ access_token: "at-pdf-fail", expires_in: 3600 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const renderQueFalla = async () => {
      throw new ErrorRenderPdf("render_pdf_fallido", "Error de renderizado en página 1");
    };

    const t0 = Date.parse("2026-12-02T23:20:00.000Z");
    const r1 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fetchOAuth as typeof fetch,
          crearClientePhotos: () => photosFake,
          storage: fakeStorage,
          renderPdfPagina1: renderQueFalla,
          ahoraMs: t0,
        },
      ),
    );
    expect(r1).toMatchObject({ procesados: 1, copiados: 0, reintentar: 1, pendientes: 0 });

    // Antes de cumplir el backoff no reintenta
    const rAntes = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fetchOAuth as typeof fetch,
          crearClientePhotos: () => photosFake,
          storage: fakeStorage,
          renderPdfPagina1: renderQueFalla,
          ahoraMs: t0 + backoffCopiaPhotosMs(1) - 1000,
        },
      ),
    );
    expect(rAntes.procesados).toBe(0);

    const t1 = t0 + backoffCopiaPhotosMs(1);
    const r2 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fetchOAuth as typeof fetch,
          crearClientePhotos: () => photosFake,
          storage: fakeStorage,
          renderPdfPagina1: renderQueFalla,
          ahoraMs: t1,
        },
      ),
    );
    expect(r2).toMatchObject({ procesados: 1, copiados: 0, reintentar: 1, pendientes: 0 });

    const t2 = t1 + backoffCopiaPhotosMs(2);
    const r3 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fetchOAuth as typeof fetch,
          crearClientePhotos: () => photosFake,
          storage: fakeStorage,
          renderPdfPagina1: renderQueFalla,
          ahoraMs: t2,
        },
      ),
    );
    expect(r3).toMatchObject({ procesados: 1, copiados: 0, reintentar: 0, pendientes: 1 });

    const registroFinal = await conTenant(TENANT_A, () => obtenerOriginalPorId(original.id));
    expect(registroFinal?.photosEstado).toBe("pendiente");
    expect(registroFinal?.photosIntentos).toBe(MAX_INTENTOS_COPIA_PHOTOS);
    expect(registroFinal?.photosUltimoError).toBe("render_pdf_fallido");

    // No vuelve a reintentar después de alcanzar MAX_INTENTOS_COPIA_PHOTOS
    const r4 = await conTenant(TENANT_A, () =>
      ejecutarJobCopiaPhotos(
        { tenantId: TENANT_A },
        {
          fetchImpl: fetchOAuth as typeof fetch,
          crearClientePhotos: () => photosFake,
          storage: fakeStorage,
          renderPdfPagina1: renderQueFalla,
          ahoraMs: t2 + backoffCopiaPhotosMs(3) + 60_000,
        },
      ),
    );
    expect(r4.procesados).toBe(0);

    // La factura y el PDF original permanecen intactos
    const metaFactura = await conTenant(TENANT_A, () =>
      obtenerMetadatosFacturaServicio(factura.factura.id),
    );
    expect(metaFactura).not.toBeNull();
    expect(metaFactura?.proveedor).toBe("Metrogas");

    const objetoEnR2 = await fakeStorage.getObject({ objectKey: original.objectKey });
    expect(Buffer.from(objetoEnR2!.body)).toEqual(Buffer.from(pdfBytes));
  });
});
