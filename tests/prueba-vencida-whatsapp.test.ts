import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { control, resetStore, store } from "../src/lib/store.js";
import { fechaAR, sumarDiasAR } from "../src/lib/fecha-ar.js";
import { crearAlmacenSuscripciones } from "../src/lib/repos/_almacen.js";
import { olvidarPlanesEnMemoria } from "../src/lib/repos/planes.js";
import {
  MENSAJE_PRUEBA_VENCIDA_EMPLEADO,
  RUTA_PUERTA_PAGO,
} from "../src/lib/tenant-context.js";
import * as planesRepo from "../src/lib/repos/planes.js";
import * as whatsappRepo from "../src/lib/repos/whatsapp.js";
import { BaseNoDisponible } from "../src/lib/server-db.js";
import type { EstadoCobroSuscripcion } from "../src/db/schema-planes.js";
import { conTenant } from "../src/lib/tenant-mode.js";
import { POST as postWebhook } from "../src/pages/api/whatsapp/webhook.js";

const SECRET = "wa-prueba-vencida-secret";
const TENANT_VENCIDO = "tenant-pv-wa-vencido";
const TENANT_VIGENTE = "tenant-pv-wa-vigente";
const DUENO_SUB = "pv-wa-dueno";
const EMP_SUB = "pv-wa-emp";
const DUENO_VIGENTE_SUB = "pv-wa-dueno-vig";
const NUMERO_DUENO = "+5491122334455";
const FROM_DUENO = "5491122334455";
const NUMERO_EMP = "+5491122334466";
const FROM_EMP = "5491122334466";
const NUMERO_VIGENTE = "+5491122334477";
const FROM_VIGENTE = "5491122334477";

let wamidSeq = 0;

function enviarPayload(message: Record<string, unknown>) {
  wamidSeq += 1;
  const raw = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: `wamid-pv-${wamidSeq}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...message,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const firma = `sha256=${createHmac("sha256", SECRET).update(raw, "utf8").digest("hex")}`;
  return postWebhook(
    ctx("http://x/api/whatsapp/webhook", {
      method: "POST",
      headers: { "X-Hub-Signature-256": firma },
      body: raw,
    }),
  );
}

function enviarMensaje(from: string, texto: string) {
  return enviarPayload({ from, text: { body: texto } });
}

async function leerAccion(res: Response): Promise<string> {
  return ((await res.json()) as { accion: string }).accion;
}

function sembrarSuscripcion(id: string, tenantId: string, estadoCobro: EstadoCobroSuscripcion) {
  crearAlmacenSuscripciones().guardar(id, {
    id,
    tenantId,
    planId: "basico",
    estado: "activa",
    desde: new Date(),
    hasta: null,
    planProgramado: null,
    proveedor: "mercadopago",
    proveedorRef: `mp-${id}`,
    estadoCobro,
    proximoCobro: null,
    fechaPrimerRechazo: null,
  });
}

describe("PRD-PLAN-01: bloqueo del bot de WhatsApp en Prueba vencida", () => {
  beforeEach(() => {
    resetStore();
    olvidarPlanesEnMemoria();
    process.env.TENANT_MODE = "shared";
    delete process.env.TENANT_DATABASE_URL;
    process.env.WHATSAPP_APP_SECRET = SECRET;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_TOKEN;

    const ayer = sumarDiasAR(fechaAR(), -1);
    const manana = sumarDiasAR(fechaAR(), 1);
    control.tenants.set(TENANT_VENCIDO, {
      id: TENANT_VENCIDO,
      nombreComercio: "Kiosco Vencido",
      slug: "kiosco-vencido",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: DUENO_SUB,
      esDemo: false,
      trialHasta: `${ayer}T15:00:00.000Z`,
    });
    control.tenants.set(TENANT_VIGENTE, {
      id: TENANT_VIGENTE,
      nombreComercio: "Kiosco Vigente",
      slug: "kiosco-vigente",
      estado: "activo",
      plan: "basico",
      moneda: "ARS",
      ownerGoogleSub: DUENO_VIGENTE_SUB,
      esDemo: false,
      trialHasta: `${manana}T15:00:00.000Z`,
    });
    control.memberships.set("m-dueno", {
      id: "m-dueno",
      tenantId: TENANT_VENCIDO,
      googleSub: DUENO_SUB,
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    control.memberships.set("m-emp", {
      id: "m-emp",
      tenantId: TENANT_VENCIDO,
      googleSub: EMP_SUB,
      rol: "empleado",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    control.memberships.set("m-vig", {
      id: "m-vig",
      tenantId: TENANT_VIGENTE,
      googleSub: DUENO_VIGENTE_SUB,
      rol: "dueno",
      permisos: [],
      estado: "activo",
      puedeUsarBot: true,
    });
    control.botLinks.set(NUMERO_DUENO, {
      tenantId: TENANT_VENCIDO,
      googleSub: DUENO_SUB,
      estado: "verificado",
    });
    control.botLinks.set(NUMERO_EMP, {
      tenantId: TENANT_VENCIDO,
      googleSub: EMP_SUB,
      estado: "verificado",
    });
    control.botLinks.set(NUMERO_VIGENTE, {
      tenantId: TENANT_VIGENTE,
      googleSub: DUENO_VIGENTE_SUB,
      estado: "verificado",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.TENANT_MODE;
    delete process.env.WHATSAPP_APP_SECRET;
  });

  it("Dueño en Prueba vencida recibe aviso de prueba vencida con enlace a /panel/ajustes?seccion=plan sin ejecutar el comando", async () => {
    const res = await enviarMensaje(FROM_DUENO, "stock gaseosa");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; accion: string; respuesta: string };
    expect(body.ok).toBe(true);
    expect(body.accion).toBe("prueba_vencida");
    expect(body.respuesta).toContain("prueba gratis venció");
    expect(body.respuesta).toContain(RUTA_PUERTA_PAGO);
    expect(control.botConsultas.size).toBe(0);
  });

  it("Empleado en Prueba vencida recibe mensaje neutro sin mención a cobros y ningún comando lee ni modifica datos", async () => {
    const spyCatalogo = vi.spyOn(whatsappRepo, "listarCatalogoVivo");
    const spySesion = vi.spyOn(whatsappRepo, "leerSesion");

    const resTexto = await enviarMensaje(FROM_EMP, "stock gaseosa");
    expect(resTexto.status).toBe(200);
    const bodyTexto = (await resTexto.json()) as { ok: boolean; accion: string; respuesta: string };
    expect(bodyTexto.ok).toBe(true);
    expect(bodyTexto.accion).toBe("prueba_vencida");
    expect(bodyTexto.respuesta).toBe(MENSAJE_PRUEBA_VENCIDA_EMPLEADO);
    const lower = bodyTexto.respuesta.toLowerCase();
    expect(lower).not.toContain("pago");
    expect(lower).not.toContain("cobro");
    expect(lower).not.toContain("mercado");
    expect(lower).not.toContain("suscrib");
    expect(lower).not.toContain("/panel/ajustes");

    // Botón, adjunto y comando de preferencias también se bloquean antes de leer o escribir datos del comercio
    const resBoton = await enviarPayload({
      from: FROM_DUENO,
      type: "interactive",
      interactive: { type: "button_reply", button_reply: { id: "ocr:confirmar:b1", title: "Confirmar" } },
    });
    expect(await leerAccion(resBoton)).toBe("prueba_vencida");

    const resAdjunto = await enviarPayload({
      from: FROM_DUENO,
      type: "image",
      image: { id: "media-1", mime_type: "image/jpeg" },
    });
    expect(await leerAccion(resAdjunto)).toBe("prueba_vencida");

    const resPausa = await enviarMensaje(FROM_DUENO, "pausar avisos 3 dias");
    expect(await leerAccion(resPausa)).toBe("prueba_vencida");

    expect(spyCatalogo).not.toHaveBeenCalled();
    expect(spySesion).not.toHaveBeenCalled();
    expect(control.botConsultas.size).toBe(0);
  });

  it("Comercio en prueba vigente, sin trialHasta y Comercio demo responden normalmente (aislamiento de tenant)", async () => {
    const resVigente = await enviarMensaje(FROM_VIGENTE, "stock");
    expect(resVigente.status).toBe(200);
    const bodyVigente = (await resVigente.json()) as { ok: boolean; accion: string };
    expect(bodyVigente.ok).toBe(true);
    expect(bodyVigente.accion).not.toBe("prueba_vencida");

    // Demo no se bloquea aunque trialHasta esté en el pasado
    const tenantVencido = control.tenants.get(TENANT_VENCIDO)!;
    control.tenants.set(TENANT_VENCIDO, { ...tenantVencido, esDemo: true });
    expect(await leerAccion(await enviarMensaje(FROM_DUENO, "stock"))).not.toBe("prueba_vencida");

    // Sin trialHasta (estado vacío) tampoco se bloquea como prueba vencida
    control.tenants.set(TENANT_VENCIDO, { ...tenantVencido, esDemo: false, trialHasta: undefined });
    expect(await leerAccion(await enviarMensaje(FROM_DUENO, "stock"))).not.toBe("prueba_vencida");
  });

  it("Comercio reactivado por suscripción activa o extensión de trialHasta responde sin revincular el número", async () => {
    // Suscripción pendiente sigue bloqueada
    sembrarSuscripcion("sub-wa-1", TENANT_VENCIDO, "pendiente");
    expect(await leerAccion(await enviarMensaje(FROM_DUENO, "stock"))).toBe("prueba_vencida");

    // Activar suscripción desbloquea al instante para Dueño y Empleado
    sembrarSuscripcion("sub-wa-1", TENANT_VENCIDO, "activa");
    expect(await leerAccion(await enviarMensaje(FROM_DUENO, "stock"))).not.toBe("prueba_vencida");
    expect(await leerAccion(await enviarMensaje(FROM_EMP, "stock"))).not.toBe("prueba_vencida");

    // Sin suscripción activa pero con trialHasta extendido también desbloquea sin revincular
    olvidarPlanesEnMemoria();
    const manana = sumarDiasAR(fechaAR(), 1);
    const t = control.tenants.get(TENANT_VENCIDO)!;
    control.tenants.set(TENANT_VENCIDO, { ...t, trialHasta: `${manana}T15:00:00.000Z` });
    expect(await leerAccion(await enviarMensaje(FROM_DUENO, "stock"))).not.toBe("prueba_vencida");
  });

  it("Ante BaseNoDisponible al consultar suscripción falla cerrado en Prueba vencida sin romper el webhook", async () => {
    vi.spyOn(planesRepo, "leerSuscripcionActiva").mockRejectedValueOnce(new BaseNoDisponible("db_caida"));
    const res = await enviarMensaje(FROM_DUENO, "stock");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; accion: string; respuesta: string };
    expect(body.ok).toBe(true);
    expect(body.accion).toBe("prueba_vencida");
    expect(body.respuesta).toContain(RUTA_PUERTA_PAGO);
  });
});
