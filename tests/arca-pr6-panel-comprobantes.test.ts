import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  construirResumenComprobante,
  etiquetaAlicuotaIva,
  etiquetaTipoComprobante,
  formatearCuitTexto,
  formatearFechaFiscal,
  formatearFechaQr,
  formatearImporteCentavos,
  formatearNumeroComprobante,
  renderComprobanteHtmlA4,
  resolverQrUrlComprobante,
  type DatosEmisorComprobante,
} from "../src/lib/fiscal-comprobante.js";
import { generarComprobantePdfA4, generarQrDataUrl } from "../src/lib/fiscal-pdf.js";
import { GET as GET_COMPROBANTE } from "../src/pages/api/fiscal/comprobante.js";
import { GET as GET_EXPORT } from "../src/pages/api/fiscal/export.js";
import { POST as POST_RETRY } from "../src/pages/api/fiscal/retry.js";
import { POST as POST_SALES } from "../src/pages/api/sales.js";
import { POST as POST_RETURNS } from "../src/pages/api/returns.js";
import { estadoInicial, reducir, vistaDe } from "../src/lib/devolucion-borrador.js";
import { control, resetStore, store, type StoredFiscalDoc } from "../src/lib/store.js";
import { conModoTenant, conTenant, tenantPorDefecto } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crearProveedorCobro, olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import { registrarCambioFiscal, vaciarVersionesFiscales, type FichaFiscal } from "../src/modules/fiscal/version-settings.js";
import { crear_homo_fake } from "../src/modules/fiscal/homo-fake.js";
import { procesar_pendiente } from "../src/modules/fiscal/worker.js";
import { ctx } from "./helpers/ctx.js";

const EMISOR_BASE: DatosEmisorComprobante = {
  cuit: "20111111112",
  razon_social: "Kiosco Sol SRL",
  domicilio: "Av. Belgrano 450, Alta Gracia",
  condicion_iva: "monotributo",
  inicio_actividades: "2022-03-01",
  pto_vta: "3",
  iibb: "901-123456-7",
};

const FICHA_BASE: FichaFiscal = {
  cuit: "20111111112",
  razon_social: "Kiosco Sol SRL",
  domicilio: "Av. Belgrano 450, Alta Gracia",
  condicion_iva: "monotributo",
  inicio_actividades: "2022-03-01",
  pto_vta: "3",
  iibb: "901-123456-7",
  modo: "automatico",
};

function docBase(parcial: Partial<StoredFiscalDoc> = {}): StoredFiscalDoc {
  return {
    id: parcial.id ?? "11111111-1111-4111-8111-111111111111",
    idempotency_key: parcial.idempotency_key ?? "sale:s1:11",
    sale_id: parcial.sale_id ?? "sale-1",
    tenant_id: parcial.tenant_id ?? "t-a",
    cbte_tipo: parcial.cbte_tipo ?? "11",
    pto_vta: parcial.pto_vta ?? "3",
    cbte_nro: parcial.cbte_nro !== undefined ? parcial.cbte_nro : 42,
    cbte_fch: parcial.cbte_fch ?? "20261224",
    doc_tipo: parcial.doc_tipo ?? "99",
    doc_nro: parcial.doc_nro ?? "0",
    cond_iva_receptor: parcial.cond_iva_receptor ?? "5",
    estado: parcial.estado ?? "autorizado",
    cae: parcial.cae !== undefined ? parcial.cae : "74123456789012",
    cae_vto: parcial.cae_vto !== undefined ? parcial.cae_vto : "20270103",
    qr_payload: parcial.qr_payload !== undefined ? parcial.qr_payload : null,
    marca: parcial.marca ?? "PRUEBA - SIN VALIDEZ FISCAL",
    imp_total_centavos: parcial.imp_total_centavos ?? "1250050",
    imp_iva_centavos: parcial.imp_iva_centavos ?? null,
    alic_iva_id: parcial.alic_iva_id ?? null,
    cbtes_asoc_tipo: parcial.cbtes_asoc_tipo ?? null,
    cbtes_asoc_pto_vta: parcial.cbtes_asoc_pto_vta ?? null,
    cbtes_asoc_nro: parcial.cbtes_asoc_nro ?? null,
  };
}

describe("ARCA-PR6-PANEL-COMPROBANTES: helpers A4 y QR RG 4892", () => {
  it("formatea tipos (incl. M y E), alícuotas IVA, fechas reales, CUIT, numeración e importes", () => {
    expect(etiquetaTipoComprobante("11")).toEqual({ letra: "C", nombre: "Factura C", codigo: "011" });
    expect(etiquetaTipoComprobante("8")).toEqual({ letra: "B", nombre: "Nota de Crédito B", codigo: "008" });
    expect(etiquetaTipoComprobante("2")).toEqual({ letra: "A", nombre: "Nota de Débito A", codigo: "002" });
    expect(etiquetaTipoComprobante("51")).toEqual({ letra: "M", nombre: "Factura M", codigo: "051" });
    expect(etiquetaTipoComprobante("19")).toEqual({ letra: "E", nombre: "Factura E", codigo: "019" });
    expect(etiquetaAlicuotaIva("4")).toBe("IVA 10,5%");
    expect(etiquetaAlicuotaIva("5")).toBe("IVA 21%");
    expect(etiquetaAlicuotaIva(null)).toBe("IVA");
    expect(formatearFechaFiscal("20261224")).toBe("24/12/2026");
    expect(formatearFechaFiscal("2022-03-01")).toBe("01/03/2022");
    expect(formatearFechaQr("20261224")).toBe("2026-12-24");
    expect(formatearFechaQr("20261345")).toBeNull();
    expect(formatearFechaQr("20260230")).toBeNull();
    expect(formatearCuitTexto("20111111112")).toBe("20-11111111-2");
    expect(formatearNumeroComprobante("3", 42)).toBe("00003-00000042");
    expect(formatearImporteCentavos("1250050")).toBe("$ 12.500,50");
  });

  it("construye resumen A4 con IVA 10,5% dinámico, QR RG 4892 validado y escape HTML", async () => {
    const doc = docBase({
      cbte_tipo: "1",
      doc_tipo: "80",
      doc_nro: "30500010912",
      cond_iva_receptor: "1",
      imp_total_centavos: "1105000",
      imp_iva_centavos: "105000",
      alic_iva_id: "4",
      qr_payload: "https://evil.example/fake",
      cbtes_asoc_tipo: "1",
      cbtes_asoc_pto_vta: "3",
      cbtes_asoc_nro: 10,
    });
    const emisorXss: DatosEmisorComprobante = {
      ...EMISOR_BASE,
      razon_social: 'Comercio <script>alert("x")</script>',
      condicion_iva: "responsable_inscripto",
    };
    const qrResuelto = resolverQrUrlComprobante(doc, emisorXss.cuit);
    expect(qrResuelto).toContain("https://www.arca.gob.ar/fe/qr/?p=");
    expect(qrResuelto).not.toContain("evil.example");

    const resumen = construirResumenComprobante(doc, emisorXss);
    expect(resumen.letra).toBe("A");
    expect(resumen.mostrarDesgloseIva).toBe(true);
    expect(resumen.etiquetaIva).toBe("IVA 10,5%");
    expect(resumen.netoPesos).toBe("$ 10.000,00");
    expect(resumen.ivaPesos).toBe("$ 1.050,00");
    expect(resumen.totalPesos).toBe("$ 11.050,00");
    expect(resumen.comprobanteAsociado).toBe("Factura A 00003-00000010");

    const qrDataUrl = await generarQrDataUrl(resumen.qrUrl!);
    expect(qrDataUrl.startsWith("data:image/png;base64,")).toBe(true);

    const html = renderComprobanteHtmlA4(resumen, emisorXss, qrDataUrl);
    expect(html).toContain("@page { size: A4;");
    expect(html).toContain("@media print");
    expect(html).toContain("IVA 10,5%");
    expect(html).toContain("PRUEBA - SIN VALIDEZ FISCAL");
    expect(html).toContain("74123456789012");
    expect(html).toContain("data:image/png;base64,");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("58mm");
    expect(html).not.toContain("80mm");
  });

  it("genera PDF A4 válido con textos largos sin fallar y cabecera %PDF-", async () => {
    const emisorLargo: DatosEmisorComprobante = {
      ...EMISOR_BASE,
      razon_social: "Distribuidora Mayorista del Valle de Paravachasca Sociedad Anónima Comercial e Industrial",
      domicilio: "Avenida Gobernador Brigadier General Juan Bautista Bustos 1450 Local 3 Galería Norte, Alta Gracia, Córdoba",
    };
    const resumen = construirResumenComprobante(docBase({ cbte_tipo: "13" }), emisorLargo);
    const pdf = await generarComprobantePdfA4(resumen, emisorLargo);
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);
  });
});

describe("ARCA-PR6-PANEL-COMPROBANTES: API comprobante, export y retry", () => {
  beforeEach(() => {
    resetStore();
    vaciarVersionesFiscales();
    olvidarPlanesEnMemoria();
  });

  afterEach(() => {
    resetStore();
    vaciarVersionesFiscales();
    olvidarPlanesEnMemoria();
  });

  it("GET /api/fiscal/comprobante valida parámetros (422), 404, HTML/PDF A4 y headers de seguridad", async () => {
    const tid = tenantPorDefecto();
    const doc = docBase({ tenant_id: tid });
    store.fiscalDocs.set(doc.idempotency_key, doc);
    registrarCambioFiscal(tid, null, FICHA_BASE, "2026-12-24T00:00:00Z", "sub-dueno");

    const rSinId = await GET_COMPROBANTE(ctx("http://localhost/api/fiscal/comprobante"));
    expect(rSinId.status).toBe(422);

    const rFormatoMalo = await GET_COMPROBANTE(
      ctx(`http://localhost/api/fiscal/comprobante?id=${doc.id}&formato=58mm`),
    );
    expect(rFormatoMalo.status).toBe(422);

    const r404 = await GET_COMPROBANTE(
      ctx("http://localhost/api/fiscal/comprobante?id=99999999-9999-4999-8999-999999999999"),
    );
    expect(r404.status).toBe(404);

    const rHtml = await GET_COMPROBANTE(
      ctx(`http://localhost/api/fiscal/comprobante?id=${doc.id}&formato=html`),
    );
    expect(rHtml.status).toBe(200);
    expect(rHtml.headers.get("Content-Type")).toContain("text/html");
    expect(rHtml.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(rHtml.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(rHtml.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    const html = await rHtml.text();
    expect(html).toContain("Kiosco Sol SRL");
    expect(html).toContain("00003-00000042");
    expect(html).toContain("data:image/png;base64,");

    const rPdf = await GET_COMPROBANTE(
      ctx(`http://localhost/api/fiscal/comprobante?id=${doc.id}&formato=pdf&descargar=1`),
    );
    expect(rPdf.status).toBe(200);
    expect(rPdf.headers.get("Content-Type")).toBe("application/pdf");
    expect(rPdf.headers.get("Content-Disposition")).toContain("attachment;");
    expect(rPdf.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const buf = Buffer.from(await rPdf.arrayBuffer());
    expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("GET /api/fiscal/comprobante aísla por tenant (404 cross-tenant)", async () => {
    const modo = { multi: false, shared: true, tenantPorDefecto: "t-a" } as const;
    const docA = docBase({ id: "22222222-2222-4222-8222-222222222222", tenant_id: "t-a" });
    const sembrar = (id: string, sub: string) => {
      control.tenants.set(id, {
        id,
        nombreComercio: id,
        slug: id,
        estado: "activo",
        plan: "base",
        moneda: "ARS",
        ownerGoogleSub: sub,
        esDemo: true,
      });
      control.memberships.set(`${id}:${sub}`, {
        id: `${id}:${sub}`,
        tenantId: id,
        googleSub: sub,
        rol: "dueno",
        permisos: [],
        estado: "activo",
      });
      const ahora = new Date();
      const c = crearSesion({ googleSub: sub, tenantId: id, ahora });
      control.sessions.set(c.registro.idHash, {
        idHash: c.registro.idHash,
        googleSub: sub,
        tenantId: id,
        expiraAt: c.registro.expiraAt,
        expiraAbsoluta: c.registro.expiraAbsoluta,
        lastSeenAt: ahora.toISOString(),
        reauthAt: ahora.toISOString(),
      });
      return `__Host-sesion=${c.idPlano}`;
    };
    const cookieA = sembrar("t-a", "user-a");
    const cookieB = sembrar("t-b", "user-b");

    await conModoTenant(modo, async () => {
      conTenant("t-a", () => {
        store.fiscalDocs.set(docA.idempotency_key, docA);
      });
      const rPropio = await conTenant("t-a", () =>
        GET_COMPROBANTE(
          ctx(`http://localhost/api/fiscal/comprobante?id=${docA.id}&formato=html`, {
            headers: { cookie: cookieA, "X-Tenant-Id": "t-a" },
          }),
        ),
      );
      expect(rPropio.status).toBe(200);

      const rAjeno = await conTenant("t-b", () =>
        GET_COMPROBANTE(
          ctx(`http://localhost/api/fiscal/comprobante?id=${docA.id}&formato=html`, {
            headers: { cookie: cookieB, "X-Tenant-Id": "t-b" },
          }),
        ),
      );
      expect(rAjeno.status).toBe(404);
    });
  });

  it("GET /api/fiscal/export aplica filtros estado y receptor", async () => {
    const tid = tenantPorDefecto();
    store.fiscalDocs.set("sale:s1:11", docBase({ id: "a1", idempotency_key: "sale:s1:11", estado: "autorizado", doc_nro: "20111111112", tenant_id: tid }));
    store.fiscalDocs.set("sale:s2:11", docBase({ id: "a2", idempotency_key: "sale:s2:11", estado: "rechazado", doc_nro: "30500010912", tenant_id: tid }));

    const r = await GET_EXPORT(ctx("http://localhost/api/fiscal/export?formato=csv&estado=rechazado&receptor=30500010912"));
    expect(r.status).toBe(200);
    const csv = await r.text();
    expect(csv).toContain("30500010912");
    expect(csv).not.toContain("20111111112");
  });

  it("POST /api/fiscal/retry valida DNI/CUIT, compatibilidad RG 5616 y exige doc_nro en en_espera_de_datos", async () => {
    crearProveedorCobro();
    const docEspera = docBase({
      id: "33333333-3333-4333-8333-333333333333",
      idempotency_key: "sale:s-espera:11",
      estado: "en_espera_de_datos",
      cbte_tipo: "11",
      cae: null,
      cae_vto: null,
      cbte_nro: null,
      doc_tipo: "99",
      doc_nro: "0",
      cond_iva_receptor: "5",
    });
    store.fiscalDocs.set(docEspera.idempotency_key, docEspera);

    const rSinDoc = await POST_RETRY(
      ctx("http://localhost/api/fiscal/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { fiscal_document_id: docEspera.id },
      }),
    );
    expect(rSinDoc.status).toBe(422);

    const rNueveDigitos = await POST_RETRY(
      ctx("http://localhost/api/fiscal/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { fiscal_document_id: docEspera.id, correccion_doc_nro: "123456789" },
      }),
    );
    expect(rNueveDigitos.status).toBe(422);

    const rCuitMalo = await POST_RETRY(
      ctx("http://localhost/api/fiscal/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { fiscal_document_id: docEspera.id, correccion_doc_nro: "20111111119" },
      }),
    );
    expect(rCuitMalo.status).toBe(422);

    const rOk = await POST_RETRY(
      ctx("http://localhost/api/fiscal/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: {
          fiscal_document_id: docEspera.id,
          correccion_doc_nro: "20111111112",
          correccion_cond_iva: 6,
        },
      }),
    );
    expect(rOk.status).toBe(200);
    const actualizado = store.fiscalDocs.get(docEspera.idempotency_key)!;
    expect(actualizado.estado).toBe("pendiente");
    expect(actualizado.doc_nro).toBe("20111111112");
    expect(actualizado.doc_tipo).toBe("80");
    expect(actualizado.cond_iva_receptor).toBe("6");

    const docFacturaA = docBase({
      id: "66666666-6666-4666-8666-666666666666",
      idempotency_key: "sale:s-fa:1",
      estado: "rechazado",
      cbte_tipo: "1",
      doc_tipo: "80",
      doc_nro: "20111111112",
      cond_iva_receptor: "1",
      cae: null,
      cae_vto: null,
      cbte_nro: null,
    });
    store.fiscalDocs.set(docFacturaA.idempotency_key, docFacturaA);
    const rIncompatible = await POST_RETRY(
      ctx("http://localhost/api/fiscal/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: { fiscal_document_id: docFacturaA.id, correccion_cond_iva: 5 },
      }),
    );
    expect(rIncompatible.status).toBe(422);
  });
});

describe("ARCA-PR6-PANEL-COMPROBANTES: Nota de Crédito en Devoluciones y cableado de panel", () => {
  beforeEach(() => {
    resetStore();
  });

  afterEach(() => {
    resetStore();
  });

  it("POST /api/returns devuelve nc_document_id y devolucion-borrador lo expone en vista.nc", async () => {
    const rVenta = await POST_SALES(
      ctx("http://localhost/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "venta-nc-pr6-1" },
        body: {
          lineas: [{ product_id: "demo-sku-1", qty: 2, precio_centavos: 25000 }],
          medio: "Efectivo",
          device_code: "MOST-01",
          seq_local: 1,
          client_occurred_at: "2026-12-24T11:00:00Z",
          offline: false,
        },
      }),
    );
    expect(rVenta.status).toBe(201);
    const venta = (await rVenta.json()) as Record<string, unknown>;
    const saleId = String(venta["sale_id"]);

    const fkey = [...store.fiscalDocs.keys()].find((k) => {
      const d = store.fiscalDocs.get(k)!;
      return d.sale_id === saleId && (d.cbte_tipo === "11" || d.cbte_tipo === "6" || d.cbte_tipo === "1");
    })!;
    const fac = store.fiscalDocs.get(fkey)!;
    const autorizada = await procesar_pendiente({
      doc: fac,
      lastNumber: 14,
      totalCentavos: 50000n,
      cuit: 20111111112,
      provider: crear_homo_fake(),
    });
    store.fiscalDocs.set(fkey, autorizada.doc);

    const r = await POST_RETURNS(
      ctx("http://localhost/api/returns", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "ret-nc-pr6-1",
        },
        body: {
          sale_id: saleId,
          monto_centavos: 25000,
          items: [{ product_id: "demo-sku-1", qty: 1 }],
          medio: "Efectivo",
          motivo: "Producto fallado",
          actor: "panel-web",
          client_occurred_at: "2026-12-24T12:00:00Z",
        },
      }),
    );
    expect(r.status).toBe(201);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body["fiscal_estado"]).toBe("pendiente");
    expect(body["nc_tipo"]).toBe(13);
    expect(typeof body["nc_document_id"]).toBe("string");
    expect((body["nc_document_id"] as string).length).toBeGreaterThan(10);

    let st = estadoInicial();
    st = reducir(st, { tipo: "buscar", numero: "T-0001" }).estado;
    st = reducir(st, {
      tipo: "respuestaTicket",
      status: 200,
      busqueda: 1,
      json: {
        sale_id: saleId,
        ticket_definitivo: "T-0001",
        total_centavos: "50000",
        medio: "Efectivo",
        lineas: [{ sku: "demo-sku-1", qty: 2, neto_centavos: 50000, qty_disponible: 2 }],
      },
    }).estado;
    st = reducir(st, { tipo: "devolverTodo" }).estado;
    st = reducir(st, { tipo: "motivo", texto: "Producto fallado" }).estado;
    st = reducir(st, { tipo: "enviar", ahoraIso: "2026-12-24T12:00:00Z", claveNueva: "k-1" }).estado;
    st = reducir(st, { tipo: "respuestaDevolucion", status: 201, json: body }).estado;
    const vista = vistaDe(st, (c) => `$${(c / 100).toFixed(2)}`);
    expect(vista.nc).toEqual({
      documentId: body["nc_document_id"],
      estado: "pendiente",
      tipo: 13,
    });
  });

  it("el cliente de ReportesComprobantes solo importa módulos browser-safe sin Buffer", () => {
    const raiz = process.cwd();
    const reportes = readFileSync(join(raiz, "src/pages/panel/reportes.astro"), "utf8");
    expect(reportes).toContain("ReportesComprobantes");
    expect(reportes).toContain("seccion=comprobantes");

    const comprobantes = readFileSync(join(raiz, "src/pages/panel/_secciones/ReportesComprobantes.astro"), "utf8");
    expect(comprobantes).toContain("fiscal-formato.js");
    expect(comprobantes).not.toContain("fiscal-comprobante.js");
    expect(comprobantes).not.toContain("modules/fiscal/fiscal.js");
    expect(comprobantes).toContain("aria-expanded");
    expect(comprobantes).toContain("aria-controls");

    const formato = readFileSync(join(raiz, "src/lib/fiscal-formato.ts"), "utf8");
    expect(formato).not.toContain("Buffer");

    const devoluciones = readFileSync(join(raiz, "src/pages/panel/devoluciones.astro"), "utf8");
    expect(devoluciones).toContain("/api/fiscal/emitir");
    expect(devoluciones).toContain("/api/fiscal/comprobante");
    expect(devoluciones).toContain("dev-nc-emitir");

    const ajustesArca = readFileSync(join(raiz, "src/pages/panel/_secciones/AjustesArca.astro"), "utf8");
    expect(ajustesArca).toContain("/panel/reportes?seccion=comprobantes");
  });
});
