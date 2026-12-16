import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { ctx } from "./helpers/ctx.js";
import { resetStore } from "../src/lib/store.js";
import { limpiarConsultasProMemoria, listarConsultasPro } from "../src/lib/consultas-pro.js";
import { POST as postWebhook } from "../src/pages/api/whatsapp/webhook.js";
import { obtenerProspectoPorTelefono } from "../src/lib/repos/prospectos.js";

process.env.WHATSAPP_APP_SECRET = "test-secret-plan-email";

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
                  id: `wamid-plan-${wamidN}`,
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

async function completarDemo(from: string, nombre: string, rubroBotonId: string) {
  await postTexto(from, "Hola");
  await postTexto(from, nombre);
  await postBoton(from, rubroBotonId);
  enviados.length = 0;
  return postBoton(from, "ventas:demo:resumen");
}

describe("03: Selección de plan, captura de email y derivación a Consulta Pro", () => {
  beforeEach(() => {
    resetStore();
    limpiarConsultasProMemoria();
    enviados.length = 0;
    process.env.WHATSAPP_PHONE_NUMBER_ID = "pn-plan-1";
    process.env.WHATSAPP_TOKEN = "tok-plan-1";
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

  it("al finalizar la demo presenta botones para elegir Básico, Plus y Pro con precios vigentes del catálogo", async () => {
    const res = await completarDemo("5491155550001", "Laura", "ventas:rubro:kiosco");
    expect(res.status).toBe(200);

    expect(enviados).toHaveLength(1);
    const msg = enviados[0]!;
    expect(msg["type"]).toBe("interactive");
    const interactive = msg["interactive"] as {
      type: string;
      body: { text: string };
      action: { buttons: Array<{ reply: { id: string; title: string } }> };
    };
    expect(interactive.type).toBe("button");
    expect(interactive.body.text).toMatch(/20\.000/);
    expect(interactive.body.text).toMatch(/30\.000/);
    expect(interactive.body.text).toMatch(/Pro/i);
    expect(interactive.action.buttons.map((b) => b.reply.id)).toEqual([
      "ventas:plan:basico",
      "ventas:plan:plus",
      "ventas:plan:pro",
    ]);
  });

  it("si el Prospecto elige Pro, registra una Consulta Pro con sus datos y confirma seguimiento comercial sin duplicar en reingresos", async () => {
    await completarDemo("5491155550002", "Martín", "ventas:rubro:ferreteria");
    enviados.length = 0;

    const res = await postBoton("5491155550002", "ventas:plan:pro");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; accion: string; etapa: string };
    expect(json.ok).toBe(true);
    expect(json.accion).toBe("ventas_bot");
    expect(json.etapa).toBe("consulta_pro_enviada");

    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.["type"]).toBe("text");
    const cuerpo = (enviados[0]?.["text"] as { body: string }).body;
    expect(cuerpo).toMatch(/Pro/i);
    expect(cuerpo).toMatch(/contact|asesor|comercial/i);

    const consultas = await listarConsultasPro();
    expect(consultas).toHaveLength(1);
    expect(consultas[0]?.nombre).toBe("Martín");
    expect(consultas[0]?.comercio).toBe("ferreteria");
    expect(consultas[0]?.telefono).toBe("+5491155550002");
    expect(consultas[0]?.estado).toBe("nueva");

    const prospecto = await obtenerProspectoPorTelefono("+5491155550002");
    expect(prospecto?.planElegido).toBe("pro");
    expect(prospecto?.consultaProId).toBe(consultas[0]?.id);
    expect(prospecto?.pasoBot).toBe("consulta_pro_enviada");

    // Reingreso posterior no duplica Consulta Pro
    enviados.length = 0;
    const resReingreso = await postTexto("5491155550002", "¿Cuándo me escriben?");
    expect(resReingreso.status).toBe(200);
    expect(await listarConsultasPro()).toHaveLength(1);
    expect(enviados).toHaveLength(1);
  });

  it("si el Prospecto elige Básico o Plus, guarda el plan y solicita email; un email inválido pide reintentar sin perder el estado", async () => {
    await completarDemo("5491155550003", "Sofía", "ventas:rubro:kiosco");
    enviados.length = 0;

    // Elige Plus
    const resPlan = await postBoton("5491155550003", "ventas:plan:plus");
    expect(resPlan.status).toBe(200);
    const jsonPlan = (await resPlan.json()) as { ok: boolean; accion: string; etapa: string };
    expect(jsonPlan.etapa).toBe("esperando_email");
    expect(enviados).toHaveLength(1);
    expect(enviados[0]?.["type"]).toBe("text");
    expect((enviados[0]?.["text"] as { body: string }).body).toMatch(/Plus/i);
    expect((enviados[0]?.["text"] as { body: string }).body).toMatch(/email/i);

    let prospecto = await obtenerProspectoPorTelefono("+5491155550003");
    expect(prospecto?.planElegido).toBe("plus");
    expect(prospecto?.pasoBot).toBe("esperando_email");
    expect(prospecto?.email).toBeNull();

    // Email inválido
    enviados.length = 0;
    const resInvalido = await postTexto("5491155550003", "sofia-sin-arroba");
    expect(resInvalido.status).toBe(200);
    const jsonInvalido = (await resInvalido.json()) as { etapa: string };
    expect(jsonInvalido.etapa).toBe("esperando_email");
    expect(enviados).toHaveLength(1);
    expect((enviados[0]?.["text"] as { body: string }).body).toMatch(/válido|ejemplo|reintent/i);

    prospecto = await obtenerProspectoPorTelefono("+5491155550003");
    expect(prospecto?.planElegido).toBe("plus");
    expect(prospecto?.pasoBot).toBe("esperando_email");
    expect(prospecto?.nombre).toBe("Sofía");
    expect(prospecto?.rubro).toBe("kiosco");
    expect(prospecto?.email).toBeNull();

    // Email válido
    enviados.length = 0;
    const resValido = await postTexto("5491155550003", "  Sofia@Kiosco.COM.AR ");
    expect(resValido.status).toBe(200);
    const jsonValido = (await resValido.json()) as { etapa: string };
    expect(jsonValido.etapa).toBe("email_capturado");
    expect(enviados).toHaveLength(1);
    expect((enviados[0]?.["text"] as { body: string }).body).toContain("sofia@kiosco.com.ar");

    prospecto = await obtenerProspectoPorTelefono("+5491155550003");
    expect(prospecto?.planElegido).toBe("plus");
    expect(prospecto?.email).toBe("sofia@kiosco.com.ar");
    expect(prospecto?.pasoBot).toBe("email_capturado");
    expect(await listarConsultasPro()).toHaveLength(0);
  });

  it("permite elegir Básico desde los botones y captura el email del titular", async () => {
    await completarDemo("5491155550004", "Diego", "ventas:rubro:otro");
    await postBoton("5491155550004", "ventas:plan:basico");
    enviados.length = 0;

    const res = await postTexto("5491155550004", "diego@comercio.ar");
    expect(res.status).toBe(200);
    const prospecto = await obtenerProspectoPorTelefono("+5491155550004");
    expect(prospecto?.planElegido).toBe("basico");
    expect(prospecto?.email).toBe("diego@comercio.ar");
    expect(prospecto?.pasoBot).toBe("email_capturado");
  });

  it("si falla Cloud API al pedir email devuelve 200 con enviado:false conservando el plan elegido", async () => {
    await completarDemo("5491155550005", "Camila", "ventas:rubro:kiosco");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "cloud_down" }), { status: 500 })),
    );

    const res = await postBoton("5491155550005", "ventas:plan:plus");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; accion: string; etapa: string; enviado: boolean };
    expect(json.ok).toBe(true);
    expect(json.accion).toBe("ventas_bot");
    expect(json.etapa).toBe("esperando_email");
    expect(json.enviado).toBe(false);

    const prospecto = await obtenerProspectoPorTelefono("+5491155550005");
    expect(prospecto?.planElegido).toBe("plus");
    expect(prospecto?.pasoBot).toBe("esperando_email");
  });
});
