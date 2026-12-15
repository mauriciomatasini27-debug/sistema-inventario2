import { beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore } from "../src/lib/store.js";
import { POST as postWebhook } from "../src/pages/api/whatsapp/webhook.js";
import { obtenerProspectoPorTelefono } from "../src/lib/repos/prospectos.js";
import { ESTADOS_PROSPECTO } from "../src/modules/ventas/prospecto.js";
import { sha256Hex } from "../src/modules/auth/sesiones.js";

process.env.WHATSAPP_APP_SECRET = "test-secret-prospecto";

let wamidN = 0;

function firmar(raw: string): string {
  return `sha256=${createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(raw).digest("hex")}`;
}

async function postMensaje(opts: {
  from: string;
  texto: string;
  referral?: Record<string, unknown>;
}) {
  wamidN += 1;
  const mensaje: Record<string, unknown> = {
    id: `wamid-prosp-${wamidN}`,
    from: opts.from,
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: "text",
    text: { body: opts.texto },
  };
  if (opts.referral) {
    mensaje.referral = opts.referral;
  }
  const raw = JSON.stringify({
    entry: [{ changes: [{ value: { messages: [mensaje] } }] }],
  });
  return postWebhook(
    ctx("http://x/api/whatsapp/webhook", {
      method: "POST",
      headers: { "x-hub-signature-256": firmar(raw), "content-type": "application/json" },
      body: raw,
    }),
  );
}

function registrarTenantConDueno(tenantId: string, googleSub: string) {
  control.tenants.set(tenantId, {
    id: tenantId,
    nombreComercio: "Kiosco Centro",
    slug: `kiosco-${tenantId}`,
    estado: "activo",
    plan: "base",
    moneda: "ARS",
    ownerGoogleSub: googleSub,
    esDemo: false,
  });
  control.memberships.set(`m-${tenantId}-${googleSub}`, {
    id: `m-${tenantId}-${googleSub}`,
    tenantId,
    googleSub,
    rol: "dueno",
    permisos: [],
    estado: "activo",
    puedeUsarBot: true,
  });
}

describe("01: Modelo de Prospecto y captura de ctwa_clid en webhook WhatsApp", () => {
  beforeEach(() => {
    resetStore();
  });

  it("crea un Prospecto en estado inicial 'nuevo' cuando escribe un número no vinculado", async () => {
    const res = await postMensaje({ from: "5491155551234", texto: "Hola, quiero info de ModoOps" });
    expect(res.status).toBe(200);

    const prospecto = await obtenerProspectoPorTelefono("+5491155551234");
    expect(prospecto).not.toBeNull();
    expect(prospecto?.telefonoE164).toBe("+5491155551234");
    expect(prospecto?.estado).toBe("nuevo");
    expect(prospecto?.ctwaClid).toBeNull();
    expect(prospecto?.gclid).toBeNull();
    expect(prospecto?.fbclid).toBeNull();
  });

  it("persiste referral.ctwa_clid y metadatos del anuncio sin sobrescribir atribución previa válida", async () => {
    const res1 = await postMensaje({
      from: "5491166660001",
      texto: "Hola, vengo del anuncio",
      referral: {
        ctwa_clid: "ctwa-123",
        source_url: "https://fb.me/ad1",
        source_id: "ad-99",
        source_type: "ad",
        headline: "ModoOps Kiosco",
        body: "Controlá tu stock",
        media_type: "image",
        image_url: "https://img.example/ad1.png",
      },
    });
    expect(res1.status).toBe(200);

    const primero = await obtenerProspectoPorTelefono("+5491166660001");
    expect(primero?.ctwaClid).toBe("ctwa-123");
    expect(primero?.anuncioMetadatos).toEqual({
      sourceUrl: "https://fb.me/ad1",
      sourceId: "ad-99",
      sourceType: "ad",
      headline: "ModoOps Kiosco",
      body: "Controlá tu stock",
      mediaType: "image",
      imageUrl: "https://img.example/ad1.png",
      videoUrl: null,
      thumbnailUrl: null,
    });

    const res2 = await postMensaje({
      from: "5491166660001",
      texto: "Hola de nuevo",
      referral: {
        ctwa_clid: "ctwa-999-otro",
        source_id: "ad-otra",
        headline: "Otro anuncio",
      },
    });
    expect(res2.status).toBe(200);

    const segundo = await obtenerProspectoPorTelefono("+5491166660001");
    expect(segundo?.id).toBe(primero?.id);
    expect(segundo?.ctwaClid).toBe("ctwa-123");
    expect(segundo?.anuncioMetadatos?.sourceId).toBe("ad-99");
  });

  it("completa ctwa_clid si el primer contacto no tenía atribución y el segundo sí", async () => {
    await postMensaje({ from: "5491166660002", texto: "Hola" });
    const sinAtrib = await obtenerProspectoPorTelefono("+5491166660002");
    expect(sinAtrib?.ctwaClid).toBeNull();

    await postMensaje({
      from: "5491166660002",
      texto: "Vi el anuncio",
      referral: { ctwa_clid: "ctwa-tardio", source_type: "ad" },
    });
    const conAtrib = await obtenerProspectoPorTelefono("+5491166660002");
    expect(conAtrib?.id).toBe(sinAtrib?.id);
    expect(conAtrib?.ctwaClid).toBe("ctwa-tardio");
    expect(conAtrib?.anuncioMetadatos?.sourceType).toBe("ad");
  });

  it("VINCULAR <código> mantiene prioridad y no crea Prospecto", async () => {
    registrarTenantConDueno("t-1", "sub-dueno");
    control.vincularCodes.set("+5491177770001", {
      codigoHash: sha256Hex("654321"),
      expiraEn: Date.now() + 600_000,
      usado: false,
      numeroRegistrado: "+5491177770001",
      tenantId: "t-1",
      googleSub: "sub-dueno",
      intentosFallidos: 0,
    });

    const res = await postMensaje({ from: "5491177770001", texto: "VINCULAR 654321" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accion: string };
    expect(body.accion).toBe("vincular_ok");
    expect(await obtenerProspectoPorTelefono("+5491177770001")).toBeNull();
  });

  it("no crea Prospecto para comercios vinculados ni para vínculos revocados", async () => {
    registrarTenantConDueno("t-2", "sub-2");
    control.botLinks.set("+5491188880001", {
      tenantId: "t-2",
      googleSub: "sub-2",
      estado: "verificado",
    });

    const resVinculado = await postMensaje({ from: "5491188880001", texto: "stock de leche" });
    expect(resVinculado.status).toBe(200);
    expect(await obtenerProspectoPorTelefono("+5491188880001")).toBeNull();

    control.botLinks.set("+5491188880002", {
      tenantId: "t-2",
      googleSub: "sub-2",
      estado: "revocado",
    });
    const resRevocado = await postMensaje({ from: "5491188880002", texto: "Hola" });
    expect(resRevocado.status).toBe(200);
    expect(await obtenerProspectoPorTelefono("+5491188880002")).toBeNull();
  });

  it("expone los 6 estados cerrados del embudo de Prospecto", () => {
    expect(ESTADOS_PROSPECTO).toEqual([
      "nuevo",
      "demo_vista",
      "link_mp_enviado",
      "prueba_iniciada",
      "convertido",
      "perdido",
    ]);
  });
});
