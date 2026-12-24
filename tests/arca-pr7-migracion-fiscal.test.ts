import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { fiscalDocuments, fiscalSettings } from "../src/db/schema-fiscal.js";
import { splitStatements, tablaDeStatement } from "../scripts/db-migrate-lib.mjs";
import {
  registrarCambioFiscal,
  vaciarVersionesFiscales,
  versionDesdeFila,
} from "../src/modules/fiscal/version-settings.js";
import { resetStore, control } from "../src/lib/store.js";
import { crearSesion } from "../src/modules/auth/sesiones.js";
import { POST as POST_SETTINGS, GET as GET_SETTINGS } from "../src/pages/api/fiscal/settings.js";
import { ctx } from "./helpers/ctx.js";

function cookieDueno(tenantId: string): string {
  const sub = `owner-${tenantId}`;
  control.tenants.set(tenantId, {
    id: tenantId,
    nombreComercio: "Comercio Test",
    slug: tenantId,
    estado: "activo",
    plan: "plus",
    moneda: "ARS",
    ownerGoogleSub: sub,
    esDemo: false,
  });
  control.memberships.set(`${tenantId}:${sub}`, {
    id: `${tenantId}:${sub}`,
    tenantId,
    googleSub: sub,
    rol: "dueno",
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

describe("ARCA-PR7-MIGRACION-FISCAL: migración 0079, esquema y comportamiento", () => {
  beforeEach(() => {
    delete process.env.TENANT_MODE;
    delete process.env.TENANT_DATABASE_URL;
    resetStore();
    vaciarVersionesFiscales();
  });

  it("0079_fiscal_emisor_y_cbtes_asoc.sql tiene breakpoints, lock_timeout, CHECK todo-o-nada y está en _journal.json", () => {
    const sql = readFileSync("drizzle/0079_fiscal_emisor_y_cbtes_asoc.sql", "utf8");
    const stmts = splitStatements(sql);
    expect(stmts.length).toBe(10);
    expect(stmts[0]).toContain("SET lock_timeout = '3s';");
    expect(stmts.at(-1)).toContain("RESET lock_timeout;");

    const tablas = stmts.map((s) => tablaDeStatement(s));
    expect(tablas.filter((t) => t === "fiscal_settings").length).toBe(4);
    expect(tablas.filter((t) => t === "fiscal_documents").length).toBe(4);
    expect(sql).toContain("fiscal_documents_cbtes_asoc_all_or_none");

    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const ultima = journal.entries.at(-1);
    expect(ultima?.idx).toBe(79);
    expect(ultima?.tag).toBe("0079_fiscal_emisor_y_cbtes_asoc");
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

  it("POST /api/fiscal/settings rechaza espacios en blanco y fechas calendario imposibles, y normaliza iibb", async () => {
    const cookie = cookieDueno("slice0");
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

    const rOk = await POST_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({
          cuit: "20111111112",
          razon_social: "  Kiosco Sol  ",
          domicilio: "  Calle 1  ",
          condicion_iva: "monotributo",
          iibb: "   ",
          inicio_actividades: "2024-02-29",
          pto_vta: "3",
        }),
      }),
    );
    expect(rOk.status).toBe(201);
    const bodyOk = (await rOk.json()) as Record<string, unknown>;
    expect(bodyOk["razon_social"]).toBe("Kiosco Sol");
    expect(bodyOk["domicilio"]).toBe("Calle 1");
    expect(bodyOk["iibb"]).toBeUndefined();

    const rGet = await GET_SETTINGS(
      ctx("http://localhost/api/fiscal/settings", { headers: { cookie } }),
    );
    expect(rGet.status).toBe(200);
    const bodyGet = (await rGet.json()) as Record<string, unknown>;
    expect(bodyGet["razon_social"]).toBe("Kiosco Sol");
    expect(bodyGet["iibb"]).toBeUndefined();
  });
});
