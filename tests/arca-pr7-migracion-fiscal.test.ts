import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fiscalDocuments, fiscalSettings } from "../src/db/schema-fiscal.js";
import { splitStatements, tablaDeStatement } from "../scripts/db-migrate-lib.mjs";
import {
  registrarCambioFiscal,
  vaciarVersionesFiscales,
  versionDesdeFila,
} from "../src/modules/fiscal/version-settings.js";
import {
  asegurarFiscalDoc,
  columnasCbtesAsoc,
  leerFiscalDocPorId,
} from "../src/lib/fiscal-db.js";
import { puertoPostgres } from "../src/lib/fiscal-emitir.js";
import { getTenantDb } from "../src/lib/db.js";
import { control, resetStore, store, type StoredFiscalDoc } from "../src/lib/store.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { crear_homo_fake } from "../src/modules/fiscal/homo-fake.js";
import { GET as GET_COMPROBANTE } from "../src/pages/api/fiscal/comprobante.js";
import { POST as POST_SETTINGS, GET as GET_SETTINGS } from "../src/pages/api/fiscal/settings.js";
import { ctx } from "./helpers/ctx.js";
import { aplicarHasta, aplicarSolo, crearBase, journal } from "./helpers/migracion-pg.js";

const URL_A = process.env.PG_TEST_URL_A;
const hayPG = Boolean(URL_A);
const TAG = "0079_fiscal_emisor_y_cbtes_asoc";

function cookieConRol(tenantId: string, rol: "dueno" | "empleado", subSuffix = rol): string {
  const sub = `${subSuffix}-${tenantId}`;
  if (!control.tenants.has(tenantId)) {
    control.tenants.set(tenantId, {
      id: tenantId,
      nombreComercio: `Comercio ${tenantId}`,
      slug: tenantId,
      estado: "activo",
      plan: "plus",
      moneda: "ARS",
      ownerGoogleSub: `dueno-${tenantId}`,
      esDemo: false,
    });
  }
  control.memberships.set(`${tenantId}:${sub}`, {
    id: `${tenantId}:${sub}`,
    tenantId,
    googleSub: sub,
    rol,
    permisos: [],
    estado: "activo",
  });
  const ahora = new Date();
  const ses = crearSesion({ googleSub: sub, tenantId, ahora });
  control.sessions.set(ses.registro.idHash, {
    idHash: ses.registro.idHash,
    googleSub: sub,
    tenantId,
    expiraAt: ses.registro.expiraAt,
    expiraAbsoluta: ses.registro.expiraAbsoluta,
    lastSeenAt: ahora.toISOString(),
    reauthAt: ahora.toISOString(),
  });
  return `__Host-sesion=${ses.idPlano}`;
}

function docFiscalBase(parcial: Partial<StoredFiscalDoc> = {}): StoredFiscalDoc {
  const id = parcial.id ?? randomUUID();
  return {
    id,
    idempotency_key: parcial.idempotency_key ?? `pr7:${id}`,
    sale_id: parcial.sale_id ?? randomUUID(),
    tenant_id: parcial.tenant_id ?? "slice0",
    cbte_tipo: parcial.cbte_tipo ?? "13",
    pto_vta: parcial.pto_vta ?? "3",
    cbte_nro: parcial.cbte_nro !== undefined ? parcial.cbte_nro : 15,
    cbte_fch: parcial.cbte_fch ?? "20261224",
    doc_tipo: parcial.doc_tipo ?? "99",
    doc_nro: parcial.doc_nro ?? "0",
    cond_iva_receptor: parcial.cond_iva_receptor ?? "5",
    estado: parcial.estado ?? "autorizado",
    cae: parcial.cae !== undefined ? parcial.cae : "74123456789012",
    cae_vto: parcial.cae_vto !== undefined ? parcial.cae_vto : "20270103",
    qr_payload: parcial.qr_payload !== undefined ? parcial.qr_payload : null,
    imp_total_centavos: parcial.imp_total_centavos ?? "15000",
    imp_iva_centavos: parcial.imp_iva_centavos ?? null,
    alic_iva_id: parcial.alic_iva_id ?? null,
    cbtes_asoc_tipo: parcial.cbtes_asoc_tipo ?? null,
    cbtes_asoc_pto_vta: parcial.cbtes_asoc_pto_vta ?? null,
    cbtes_asoc_nro: parcial.cbtes_asoc_nro ?? null,
  };
}

function limpiarEnvTenant(): void {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
  delete process.env["TENANT_DATABASE_URL_tenant-pr7-a"];
  delete process.env["TENANT_DATABASE_URL_tenant-pr7-b"];
  delete process.env["TENANT_DATABASE_URL_tenant-pr7-sin-db"];
}

describe("ARCA-PR7-MIGRACION-FISCAL: migración 0079, esquema y comportamiento", () => {
  beforeEach(() => {
    limpiarEnvTenant();
    resetStore();
    vaciarVersionesFiscales();
  });

  afterEach(() => {
    limpiarEnvTenant();
    resetStore();
    vaciarVersionesFiscales();
  });

  it("0079_fiscal_emisor_y_cbtes_asoc.sql tiene breakpoints, lock_timeout, CHECK todo-o-nada y está en _journal.json", () => {
    const sqlText = readFileSync(`drizzle/${TAG}.sql`, "utf8");
    const stmts = splitStatements(sqlText);
    expect(stmts.length).toBe(10);
    expect(stmts[0]).toContain("SET lock_timeout = '3s';");
    expect(stmts.at(-1)).toContain("RESET lock_timeout;");

    const tablas = stmts.map((s) => tablaDeStatement(s));
    expect(tablas.filter((t) => t === "fiscal_settings").length).toBe(4);
    expect(tablas.filter((t) => t === "fiscal_documents").length).toBe(4);
    expect(sqlText).toContain("fiscal_documents_cbtes_asoc_all_or_none");

    const entries = journal().entries;
    const idx = entries.findIndex((e) => e.tag === TAG);
    expect(idx).toBe(79);
    expect(entries.length).toBe(readdirSync("drizzle").filter((f) => f.endsWith(".sql")).length);
    expect(entries.at(-1)?.tag).toBe(TAG);
  });

  it("schema-fiscal.ts expone columnas de emisor y cbtes_asoc_*", () => {
    expect(fiscalSettings.razonSocial.name).toBe("razon_social");
    expect(fiscalSettings.domicilioComercial.name).toBe("domicilio_comercial");
    expect(fiscalSettings.inicioActividades.name).toBe("inicio_actividades");
    expect(fiscalSettings.ingresosBrutos.name).toBe("ingresos_brutos");
    expect(fiscalDocuments.cbtesAsocTipo.name).toBe("cbtes_asoc_tipo");
    expect(fiscalDocuments.cbtesAsocPtoVta.name).toBe("cbtes_asoc_pto_vta");
    expect(fiscalDocuments.cbtesAsocNro.name).toBe("cbtes_asoc_nro");
  });

  it("columnasCbtesAsoc normaliza tuplas válidas y colapsa tuplas parciales o inválidas a null", () => {
    expect(
      columnasCbtesAsoc({ cbtes_asoc_tipo: " 11 ", cbtes_asoc_pto_vta: " 0003 ", cbtes_asoc_nro: 42 }),
    ).toEqual({ cbtesAsocTipo: "11", cbtesAsocPtoVta: "0003", cbtesAsocNro: 42 });

    expect(
      columnasCbtesAsoc({ cbtes_asoc_tipo: "11", cbtes_asoc_pto_vta: "3", cbtes_asoc_nro: 0 }),
    ).toEqual({ cbtesAsocTipo: null, cbtesAsocPtoVta: null, cbtesAsocNro: null });

    expect(
      columnasCbtesAsoc({ cbtes_asoc_tipo: "   ", cbtes_asoc_pto_vta: "3", cbtes_asoc_nro: 5 }),
    ).toEqual({ cbtesAsocTipo: null, cbtesAsocPtoVta: null, cbtesAsocNro: null });

    expect(
      columnasCbtesAsoc({ cbtes_asoc_tipo: "11", cbtes_asoc_pto_vta: null, cbtes_asoc_nro: 5 }),
    ).toEqual({ cbtesAsocTipo: null, cbtesAsocPtoVta: null, cbtesAsocNro: null });
  });

  it("versionDesdeFila hidrata los 4 campos de emisor y evita falsos cambios tras cold boot", () => {
    const previa = versionDesdeFila(
      {
        cuit: "20304050607",
        condicionIva: "monotributo",
        puntoVenta: "3",
        modo: "automatico",
        razonSocial: "  Kiosco Sol SRL  ",
        domicilioComercial: "Av. Belgrano 100",
        inicioActividades: "2024-05-01",
        ingresosBrutos: "901-123456-7",
        createdAt: "fecha-invalida",
      },
      "2026-12-24T12:00:00.000Z",
    );
    expect(previa).not.toBeNull();
    expect(previa?.vigente_desde).toBe("2026-12-24T12:00:00.000Z");
    expect(previa?.ficha.razon_social).toBe("Kiosco Sol SRL");
    expect(previa?.ficha.domicilio).toBe("Av. Belgrano 100");
    expect(previa?.ficha.inicio_actividades).toBe("2024-05-01");
    expect(previa?.ficha.iibb).toBe("901-123456-7");

    const { decision } = registrarCambioFiscal(
      "slice0",
      previa,
      {
        cuit: "20304050607",
        condicion_iva: "monotributo",
        pto_vta: "3",
        modo: "automatico",
        razon_social: "Kiosco Sol SRL",
        domicilio: "Av. Belgrano 100",
        inicio_actividades: "2024-05-01",
        iibb: "901-123456-7",
      },
      "2026-12-24T12:05:00.000Z",
      "owner-slice0",
    );
    expect(decision.tipo).toBe("igual");
  });

  it("POST /api/fiscal/settings rechaza espacios en blanco y fechas calendario imposibles, y normaliza/limpia iibb", async () => {
    const cookie = cookieConRol("slice0", "dueno");
    const rEspacios = await POST_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({
          cuit: "20111111112",
          razon_social: "   ",
          domicilio: "Calle 1",
          condicion_iva: "monotributo",
          inicio_actividades: "2024-01-15",
          pto_vta: "3",
        }),
      }),
    );
    expect(rEspacios.status).toBe(422);

    const rFechaMala = await POST_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({
          cuit: "20111111112",
          razon_social: "Kiosco Sol",
          domicilio: "Calle 1",
          condicion_iva: "monotributo",
          inicio_actividades: "2026-02-31",
          pto_vta: "3",
        }),
      }),
    );
    expect(rFechaMala.status).toBe(422);

    const rConIibb = await POST_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({
          cuit: "20111111112",
          razon_social: "  Kiosco Sol  ",
          domicilio: "  Calle 1  ",
          condicion_iva: "monotributo",
          iibb: "  901-555555-0  ",
          inicio_actividades: "2024-02-29",
          pto_vta: "3",
        }),
      }),
    );
    expect(rConIibb.status).toBe(201);
    const bodyConIibb = (await rConIibb.json()) as Record<string, unknown>;
    expect(bodyConIibb["razon_social"]).toBe("Kiosco Sol");
    expect(bodyConIibb["domicilio"]).toBe("Calle 1");
    expect(bodyConIibb["iibb"]).toBe("901-555555-0");

    const rSinIibb = await POST_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({
          cuit: "20111111112",
          razon_social: "Kiosco Sol",
          domicilio: "Calle 1",
          condicion_iva: "monotributo",
          iibb: "   ",
          inicio_actividades: "2024-02-29",
          pto_vta: "3",
        }),
      }),
    );
    expect(rSinIibb.status).toBe(201);
    const bodySinIibb = (await rSinIibb.json()) as Record<string, unknown>;
    expect(bodySinIibb["iibb"]).toBeUndefined();

    const rGet = await GET_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", { headers: { cookie } }),
    );
    expect(rGet.status).toBe(200);
    const bodyGet = (await rGet.json()) as Record<string, unknown>;
    expect(bodyGet["razon_social"]).toBe("Kiosco Sol");
    expect(bodyGet["iibb"]).toBeUndefined();
  });

  it("bordes: rol Empleado recibe 403 en POST y 200 en GET; estado vacío devuelve defaults; aislamiento entre tenants y 503 sin base", async () => {
    const cookieDuenoA = cookieConRol("slice0", "dueno");
    const cookieEmpA = cookieConRol("slice0", "empleado");

    const rVacio = await GET_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", { headers: { cookie: cookieEmpA } }),
    );
    expect(rVacio.status).toBe(200);
    expect(await rVacio.json()).toEqual({
      tenant_id: "slice0",
      modo: "automatico",
      version: null,
      auditoria: [],
    });

    const rEmpPost = await POST_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieEmpA },
        body: JSON.stringify({
          cuit: "20111111112",
          razon_social: "Kiosco Sol",
          domicilio: "Calle 1",
          condicion_iva: "monotributo",
          inicio_actividades: "2024-02-29",
          pto_vta: "3",
        }),
      }),
    );
    expect(rEmpPost.status).toBe(403);

    const rPostA = await POST_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookieDuenoA },
        body: JSON.stringify({
          cuit: "20111111112",
          razon_social: "Kiosco A SA",
          domicilio: "Av. A 100",
          condicion_iva: "monotributo",
          iibb: "901-000001-1",
          inicio_actividades: "2024-02-29",
          pto_vta: "3",
        }),
      }),
    );
    expect(rPostA.status).toBe(201);

    const rEmpGet = await GET_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", { headers: { cookie: cookieEmpA } }),
    );
    expect(rEmpGet.status).toBe(200);
    const bodyEmp = (await rEmpGet.json()) as Record<string, unknown>;
    expect(bodyEmp["razon_social"]).toBe("Kiosco A SA");

    // En modo multi, Tenant B no ve el emisor de Tenant A y un tenant sin base configurada recibe 503 en /comprobante.
    process.env.TENANT_MODE = "multi";
    const cookieDuenoB = cookieConRol("tenant-pr7-b", "dueno");
    const rGetB = await GET_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", { headers: { cookie: cookieDuenoB } }),
    );
    expect(rGetB.status).toBe(200);
    const bodyB = (await rGetB.json()) as Record<string, unknown>;
    expect(bodyB["tenant_id"]).toBe("tenant-pr7-b");
    expect(bodyB["razon_social"]).toBeUndefined();

    const docSinDb = docFiscalBase({ tenant_id: "tenant-pr7-sin-db" });
    const cookieSinDb = cookieConRol("tenant-pr7-sin-db", "dueno");
    const rComprobante503 = await conTenant("tenant-pr7-sin-db", async () => {
      store.fiscalDocs.set(docSinDb.idempotency_key, docSinDb);
      return GET_COMPROBANTE(
        ctx(`http://localhost/api/fiscal/comprobante?id=${docSinDb.id}&formato=html`, {
          headers: { cookie: cookieSinDb },
        }),
      );
    });
    expect(rComprobante503.status).toBe(503);
    expect(await rComprobante503.json()).toEqual({ error: "base_no_disponible" });
  });
});

describe.skipIf(!hayPG)("ARCA-PR7-MIGRACION-FISCAL: migración 0079 y persistencia real en Postgres", () => {
  beforeEach(() => {
    limpiarEnvTenant();
    resetStore();
    vaciarVersionesFiscales();
  });

  afterEach(() => {
    limpiarEnvTenant();
    resetStore();
    vaciarVersionesFiscales();
  });

  it("aplica 0079 sobre 0078 de forma idempotente y el CHECK fiscal_documents_cbtes_asoc_all_or_none exige todo o nada", async () => {
    const url = await crearBase(`m79_fiscal_${Date.now()}`, URL_A!);
    await aplicarHasta("0078_tenants_trial_extendido_en", url);
    await aplicarSolo(TAG, url);
    await aplicarSolo(TAG, url);

    const sql = postgres(url, { max: 1 });
    try {
      const columnas = await sql<
        { table_name: string; column_name: string; data_type: string; is_nullable: string }[]
      >`
        select table_name, column_name, data_type, is_nullable
        from information_schema.columns
        where table_schema = 'public'
          and (table_name, column_name) in (
            ('fiscal_settings', 'razon_social'),
            ('fiscal_settings', 'domicilio_comercial'),
            ('fiscal_settings', 'inicio_actividades'),
            ('fiscal_settings', 'ingresos_brutos'),
            ('fiscal_documents', 'cbtes_asoc_tipo'),
            ('fiscal_documents', 'cbtes_asoc_pto_vta'),
            ('fiscal_documents', 'cbtes_asoc_nro')
          )
        order by table_name, column_name
      `;
      expect(columnas).toEqual([
        { table_name: "fiscal_documents", column_name: "cbtes_asoc_nro", data_type: "bigint", is_nullable: "YES" },
        { table_name: "fiscal_documents", column_name: "cbtes_asoc_pto_vta", data_type: "text", is_nullable: "YES" },
        { table_name: "fiscal_documents", column_name: "cbtes_asoc_tipo", data_type: "text", is_nullable: "YES" },
        { table_name: "fiscal_settings", column_name: "domicilio_comercial", data_type: "text", is_nullable: "YES" },
        { table_name: "fiscal_settings", column_name: "ingresos_brutos", data_type: "text", is_nullable: "YES" },
        { table_name: "fiscal_settings", column_name: "inicio_actividades", data_type: "text", is_nullable: "YES" },
        { table_name: "fiscal_settings", column_name: "razon_social", data_type: "text", is_nullable: "YES" },
      ]);

      // Tupla completamente nula: permitida (Factura sin comprobante asociado).
      await sql`
        insert into fiscal_documents (
          idempotency_key, tenant_id, cbte_tipo, pto_vta, cbte_fch,
          doc_tipo, doc_nro, cond_iva_receptor, imp_total_centavos,
          cbtes_asoc_tipo, cbtes_asoc_pto_vta, cbtes_asoc_nro
        ) values (
          'm79-sin-asoc', 't-m79', '11', '3', '20261224',
          '99', 0, '5', 10000,
          null, null, null
        )
      `;

      // Tupla completa válida: permitida (Nota de Crédito).
      await sql`
        insert into fiscal_documents (
          idempotency_key, tenant_id, cbte_tipo, pto_vta, cbte_fch,
          doc_tipo, doc_nro, cond_iva_receptor, imp_total_centavos,
          cbtes_asoc_tipo, cbtes_asoc_pto_vta, cbtes_asoc_nro
        ) values (
          'm79-con-asoc', 't-m79', '13', '3', '20261224',
          '99', 0, '5', 10000,
          '11', '3', 42
        )
      `;

      const invalidos: Array<{ key: string; tipo: string | null; pto: string | null; nro: number | null }> = [
        { key: "m79-parcial", tipo: "11", pto: "3", nro: null },
        { key: "m79-blanco", tipo: "   ", pto: "3", nro: 42 },
        { key: "m79-nro-cero", tipo: "11", pto: "3", nro: 0 },
      ];
      for (const caso of invalidos) {
        let codigo: string | undefined;
        try {
          await sql`
            insert into fiscal_documents (
              idempotency_key, tenant_id, cbte_tipo, pto_vta, cbte_fch,
              doc_tipo, doc_nro, cond_iva_receptor, imp_total_centavos,
              cbtes_asoc_tipo, cbtes_asoc_pto_vta, cbtes_asoc_nro
            ) values (
              ${caso.key}, 't-m79', '13', '3', '20261224',
              '99', 0, '5', 10000,
              ${caso.tipo}, ${caso.pto}, ${caso.nro}
            )
          `;
        } catch (err) {
          codigo = typeof err === "object" && err !== null && "code" in err ? String(err.code) : undefined;
        }
        expect(codigo).toBe("23514");
      }
    } finally {
      await sql.end();
    }
  });

  it("persiste y rehidrata emisor en cold boot (settings + comprobante A4) y cbtes_asoc_* en fiscal-db y fiscal-emitir", async () => {
    process.env.TENANT_DATABASE_URL = URL_A!;
    const tenantId = "slice0";
    const cookie = cookieConRol(tenantId, "dueno");
    const docNcId = randomUUID();
    const docParcialId = randomUUID();
    const db = getTenantDb(tenantId);

    try {
      await db.delete(fiscalSettings).where(eq(fiscalSettings.tenantId, tenantId));

      const rPost = await POST_SETTINGS(
        ctx("http://localhost/api/fiscal/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({
            cuit: "20111111112",
            razon_social: "Distribuidora Norte SRL",
            domicilio: "Bv. Illia 320, Córdoba",
            condicion_iva: "monotributo",
            iibb: "904-112233-4",
            inicio_actividades: "2021-08-15",
            pto_vta: "5",
          }),
        }),
      );
      expect(rPost.status).toBe(201);

      // Cold boot: vaciar la caché de versiones en memoria y verificar lectura desde Postgres.
      vaciarVersionesFiscales();

      const rGet = await GET_SETTINGS(
        ctx("http://localhost/api/fiscal/settings", { headers: { cookie } }),
      );
      expect(rGet.status).toBe(200);
      const bodyGet = (await rGet.json()) as Record<string, unknown>;
      expect(bodyGet["razon_social"]).toBe("Distribuidora Norte SRL");
      expect(bodyGet["domicilio"]).toBe("Bv. Illia 320, Córdoba");
      expect(bodyGet["inicio_actividades"]).toBe("2021-08-15");
      expect(bodyGet["iibb"]).toBe("904-112233-4");

      // Re-enviar exactamente lo mismo tras cold boot mantiene version: 1 (sin falso cambio).
      const rPostIgual = await POST_SETTINGS(
        ctx("http://localhost/api/fiscal/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({
            cuit: "20111111112",
            razon_social: "Distribuidora Norte SRL",
            domicilio: "Bv. Illia 320, Córdoba",
            condicion_iva: "monotributo",
            iibb: "904-112233-4",
            inicio_actividades: "2021-08-15",
            pto_vta: "5",
          }),
        }),
      );
      expect(rPostIgual.status).toBe(201);
      const bodyIgual = (await rPostIgual.json()) as Record<string, unknown>;
      expect(bodyIgual["version"]).toBe(1);
      expect(bodyIgual["auditoria"]).toBeNull();

      // Persistir NC con cbtes_asoc_* en Postgres y verificar round-trip + render HTML A4 tras cold boot.
      const ncDoc = docFiscalBase({
        id: docNcId,
        tenant_id: tenantId,
        cbte_tipo: "13",
        pto_vta: "5",
        cbte_nro: 88,
        estado: "pendiente",
        cae: null,
        cae_vto: null,
        cbtes_asoc_tipo: "11",
        cbtes_asoc_pto_vta: "5",
        cbtes_asoc_nro: 77,
      });
      const asegurado = await asegurarFiscalDoc(ncDoc, tenantId);
      expect(asegurado.fuente).toBe("db");

      const puerto = puertoPostgres(db);
      const guardado = await puerto.store(
        { docId: docNcId, cuit: 20111111112, provider: crear_homo_fake() },
        {
          doc: {
            ...ncDoc,
            estado: "autorizado",
            cae: "74123456789099",
            cae_vto: "20270110",
          },
          lastNumber: 88,
        },
      );
      expect(guardado.salida).toBe("autorizado");

      const releido = await leerFiscalDocPorId(db, docNcId);
      expect(releido?.cbtes_asoc_tipo).toBe("11");
      expect(releido?.cbtes_asoc_pto_vta).toBe("5");
      expect(releido?.cbtes_asoc_nro).toBe(77);

      // Tupla parcial en asegurarFiscalDoc se sanitiza a null sin violar el CHECK de Postgres.
      const docParcial = docFiscalBase({
        id: docParcialId,
        tenant_id: tenantId,
        cbte_tipo: "11",
        cbtes_asoc_tipo: "11",
        cbtes_asoc_pto_vta: "5",
        cbtes_asoc_nro: null,
      });
      const resParcial = await asegurarFiscalDoc(docParcial, tenantId);
      expect(resParcial.fuente).toBe("db");
      expect(resParcial.doc.cbtes_asoc_tipo).toBeNull();
      const releidoParcial = await leerFiscalDocPorId(db, docParcialId);
      expect(releidoParcial?.cbtes_asoc_tipo).toBeNull();
      expect(releidoParcial?.cbtes_asoc_pto_vta).toBeNull();
      expect(releidoParcial?.cbtes_asoc_nro).toBeNull();

      // Cold boot antes de pedir el comprobante A4: debe salir con el emisor y el comprobante asociado desde Postgres.
      vaciarVersionesFiscales();
      store.fiscalDocs.clear();
      const rHtml = await GET_COMPROBANTE(
        ctx(`http://localhost/api/fiscal/comprobante?id=${docNcId}&formato=html`, {
          headers: { cookie },
        }),
      );
      expect(rHtml.status).toBe(200);
      const html = await rHtml.text();
      expect(html).toContain("Distribuidora Norte SRL");
      expect(html).toContain("Bv. Illia 320, Córdoba");
      expect(html).toContain("904-112233-4");
      expect(html).toContain("00005-00000077");
    } finally {
      await db.delete(fiscalDocuments).where(eq(fiscalDocuments.id, docNcId));
      await db.delete(fiscalDocuments).where(eq(fiscalDocuments.id, docParcialId));
      await db.delete(fiscalSettings).where(eq(fiscalSettings.tenantId, tenantId));
    }
  });
});
