import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { POST as postWebhook } from "../src/pages/api/whatsapp/webhook.js";
import { obtenerProspectoPorTelefono } from "../src/lib/repos/prospectos.js";

process.env.WHATSAPP_APP_SECRET = "test-secret-demo-bot";

let wamidN = 0;
const enviados: Array<Record<string, unknown>> = [];

function firmar(raw: string): string {
  return `sha256=${createHmac("sha256", process.env.WHATSAPP_APP_SECRET!).update(raw).digest("hex")}`;
}

async function postMensaje(from: string, contenido: Record<string, unknown>) {
  wamidN += 1;
  const raw = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  id: `wamid-demo-${wamidN}`,
                  from,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...contenido,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  return postWebhook(
    ctx("http://x/api/whatsapp/webhook", {
      method: "POST",
      headers: { "x-hub-signature-256": firmar(raw), "content-type": "application/json" },
      body: raw,
    }),
  );
}

async function postTexto(from: string, texto: string) {
  return postMensaje(from, { type: "text", text: { body: texto } });
}

async function postBoton(from: string, botonId: string) {
  return postMensaje(from, {
    type: "interactive",
    interactive: {
      type: "button_reply",
      button_reply: { id: botonId, title: "Opción" },
    },
  });
}

describe("02: Bot de ventas determinístico - demo en vivo", () => {
  beforeEach(() => {
    resetStore();
    enviados.length = 0;
    process.env.WHATSAPP_PHONE_NUMBER_ID = "pn-demo-1";
    process.env.WHATSAPP_TOKEN = "tok-demo-1";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        if (body["status"] !== "read") {
          enviados.push(body);
        }
        return new Response(JSON.stringify({ messages: [{ id: `wamid-out-${enviados.length}` }] }), { status: 200 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_TOKEN;
  });

  it("saluda al Prospecto en su primer mensaje, pide su nombre y mantiene estado 'nuevo'", async () => {
    const res = await postTexto("5491144440001", "Hola, quiero probar ModoOps");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; accion: string; enviado: boolean };
    expect(json.ok).toBe(true);
    expect(json.accion).toBe("ventas_bot");
    expect(json.enviado).toBe(true);

    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.["type"]).toBe("text");
    const cuerpo = (enviados[0]?.["text"] as { body: string }).body;
    expect(cuerpo).toMatch(/hola/i);
    expect(cuerpo).toMatch(/nombre|llamás/i);

    const prospecto = await obtenerProspectoPorTelefono("+5491144440001");
    expect(prospecto).not.toBeNull();
    expect(prospecto?.estado).toBe("nuevo");
    expect(prospecto?.pasoBot).toBe("esperando_nombre");
    expect(prospecto?.nombre).toBeNull();
    expect(prospecto?.rubro).toBeNull();
  });

  it("captura el nombre del Prospecto y responde con botones interactivos para elegir el rubro", async () => {
    await postTexto("5491144440002", "Hola");
    enviados.length = 0;

    const res = await postTexto("5491144440002", "Lucía");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; accion: string; etapa: string };
    expect(json.accion).toBe("ventas_bot");
    expect(json.etapa).toBe("esperando_rubro");

    expect(enviados).toHaveLength(1);
    const msg = enviados[0]!;
    expect(msg["type"]).toBe("interactive");
    const interactive = msg["interactive"] as {
      type: string;
      body: { text: string };
      action: { buttons: Array<{ reply: { id: string; title: string } }> };
    };
    expect(interactive.type).toBe("button");
    expect(interactive.body.text).toContain("Lucía");
    expect(interactive.action.buttons.map((b) => b.reply.id)).toEqual([
      "ventas:rubro:kiosco",
      "ventas:rubro:ferreteria",
      "ventas:rubro:otro",
    ]);

    const prospecto = await obtenerProspectoPorTelefono("+5491144440002");
    expect(prospecto?.nombre).toBe("Lucía");
    expect(prospecto?.pasoBot).toBe("esperando_rubro");
    expect(prospecto?.estado).toBe("nuevo");
  });

  it("al elegir el rubro envía alerta de stock bajo simulada adaptada al rubro con botón para ver el resumen", async () => {
    await postTexto("5491144440003", "Hola");
    await postTexto("5491144440003", "Martín");
    enviados.length = 0;

    const res = await postBoton("5491144440003", "ventas:rubro:ferreteria");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { accion: string; etapa: string };
    expect(json.accion).toBe("ventas_bot");
    expect(json.etapa).toBe("esperando_demo_resumen");

    expect(enviados).toHaveLength(1);
    const msg = enviados[0]!;
    expect(msg["type"]).toBe("interactive");
    const interactive = msg["interactive"] as {
      type: string;
      body: { text: string };
      action: { buttons: Array<{ reply: { id: string; title: string } }> };
    };
    expect(interactive.type).toBe("button");
    expect(interactive.body.text).toMatch(/stock bajo/i);
    expect(interactive.body.text).toMatch(/ferretería/i);
    expect(interactive.action.buttons.map((b) => b.reply.id)).toEqual(["ventas:demo:resumen"]);

    const prospecto = await obtenerProspectoPorTelefono("+5491144440003");
    expect(prospecto?.rubro).toBe("ferreteria");
    expect(prospecto?.pasoBot).toBe("esperando_demo_resumen");
    expect(prospecto?.estado).toBe("nuevo");
  });

  it("al confirmar ver el resumen envía el resumen de ventas simulado y avanza al Prospecto a 'demo_vista' con marca de tiempo", async () => {
    await postTexto("5491144440004", "Hola");
    await postTexto("5491144440004", "Sofía");
    await postBoton("5491144440004", "ventas:rubro:kiosco");
    enviados.length = 0;

    const res = await postBoton("5491144440004", "ventas:demo:resumen");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { accion: string; etapa: string };
    expect(json.accion).toBe("ventas_bot");
    expect(json.etapa).toBe("demo_completada");

    expect(enviados).toHaveLength(1);
    const msg = enviados[0]!;
    expect(msg["type"]).toBe("interactive");
    const interactive = msg["interactive"] as {
      type: string;
      body: { text: string };
      action: { buttons: Array<{ reply: { id: string; title: string } }> };
    };
    expect(interactive.body.text).toMatch(/resumen de ventas/i);
    expect(interactive.body.text).toMatch(/kiosco/i);
    expect(interactive.action.buttons.map((b) => b.reply.id)).toEqual([
      "ventas:plan:basico",
      "ventas:plan:plus",
      "ventas:plan:pro",
    ]);

    const prospecto = await obtenerProspectoPorTelefono("+5491144440004");
    expect(prospecto?.estado).toBe("demo_vista");
    expect(prospecto?.pasoBot).toBe("demo_completada");
    expect(prospecto?.demoVistaEn).not.toBeNull();
    expect(Number.isNaN(Date.parse(prospecto?.demoVistaEn ?? ""))).toBe(false);
  });

  it("reingresos y mensajes fuera de secuencia retoman el paso actual sin duplicar registros ni romper la sesión", async () => {
    // 1. Botón fuera de secuencia cuando todavía se espera el nombre
    await postTexto("5491144440005", "Hola");
    await postBoton("5491144440005", "ventas:demo:resumen");
    let prospecto = await obtenerProspectoPorTelefono("+5491144440005");
    expect(prospecto?.pasoBot).toBe("esperando_nombre");
    expect(prospecto?.nombre).toBeNull();

    // 2. Nombre válido -> botón fuera de secuencia cuando se espera el rubro
    await postTexto("5491144440005", "Carlos");
    await postBoton("5491144440005", "ventas:demo:resumen");
    prospecto = await obtenerProspectoPorTelefono("+5491144440005");
    expect(prospecto?.pasoBot).toBe("esperando_rubro");
    expect(prospecto?.rubro).toBeNull();

    // 3. Rubro por texto -> texto fuera de secuencia cuando se espera tocar resumen
    await postTexto("5491144440005", "Panadería");
    await postTexto("5491144440005", "cualquier cosa");
    prospecto = await obtenerProspectoPorTelefono("+5491144440005");
    expect(prospecto?.rubro).toBe("Panadería");
    expect(prospecto?.pasoBot).toBe("esperando_demo_resumen");

    // 4. Completa demo y luego reingresa
    await postBoton("5491144440005", "ventas:demo:resumen");
    const completado = await obtenerProspectoPorTelefono("+5491144440005");
    expect(completado?.estado).toBe("demo_vista");
    const idOriginal = completado?.id;
    const marcaOriginal = completado?.demoVistaEn;

    enviados.length = 0;
    const reingreso = await postTexto("5491144440005", "Hola de nuevo");
    expect(reingreso.status).toBe(200);
    const postReingreso = await obtenerProspectoPorTelefono("+5491144440005");
    expect(postReingreso?.id).toBe(idOriginal);
    expect(postReingreso?.estado).toBe("demo_vista");
    expect(postReingreso?.demoVistaEn).toBe(marcaOriginal);
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.["type"]).toBe("interactive");
  });

  it("un adjunto enviado a mitad de la demo retoma el paso actual y un fallo de Cloud API devuelve 200 con enviado:false", async () => {
    await postTexto("5491144440006", "Hola");
    await postTexto("5491144440006", "Valeria");
    enviados.length = 0;

    const resAdjunto = await postMensaje("5491144440006", {
      type: "image",
      image: { id: "media-demo-1", mime_type: "image/jpeg" },
    });
    expect(resAdjunto.status).toBe(200);
    const jsonAdjunto = (await resAdjunto.json()) as { accion: string; etapa: string };
    expect(jsonAdjunto.accion).toBe("ventas_bot");
    expect(jsonAdjunto.etapa).toBe("esperando_rubro");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "cloud_down" }), { status: 500 })),
    );
    const resFallo = await postBoton("5491144440006", "ventas:rubro:kiosco");
    expect(resFallo.status).toBe(200);
    const jsonFallo = (await resFallo.json()) as { ok: boolean; accion: string; enviado: boolean };
    expect(jsonFallo.ok).toBe(true);
    expect(jsonFallo.accion).toBe("ventas_bot");
    expect(jsonFallo.enviado).toBe(false);
  });
});
