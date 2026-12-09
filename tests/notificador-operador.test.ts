import { describe, expect, it } from "vitest";
import { ProveedorFake } from "../src/modules/email/proveedor.js";
import {
  notificarNuevoDueno,
  notificarSuscripcionActiva,
  notificarSuscripcionMora,
} from "../src/lib/notificador-operador.js";

describe("notificador del operador (nuevo Dueño)", () => {
  it("envía email por el proveedor inyectado a ADMIN_NOTIFICATION_EMAIL con datos del comercio y enlace a /admin", async () => {
    const emailProvider = new ProveedorFake();
    const res = await notificarNuevoDueno(
      {
        tenantId: "t-1",
        nombreComercio: "Kiosco Sol",
        emailDueno: "dueno@kiosco.com",
        rubro: "kiosco",
        fechaIso: "2026-12-09T10:30:00.000Z",
        adminUrl: "https://app.ejemplo.com/admin",
      },
      {
        env: { ADMIN_NOTIFICATION_EMAIL: "operador@plataforma.com" },
        emailProvider,
      },
    );

    expect(res).toEqual({ emailEnviado: true, whatsappEnviado: false });
    expect(emailProvider.enviados).toHaveLength(1);
    const enviado = emailProvider.enviados[0]!;
    expect(enviado.para).toBe("operador@plataforma.com");
    expect(enviado.asunto).toContain("Kiosco Sol");
    expect(enviado.texto).toContain("Kiosco Sol");
    expect(enviado.texto).toContain("dueno@kiosco.com");
    expect(enviado.texto).toContain("kiosco");
    expect(enviado.texto).toContain("2026-12-09T10:30:00.000Z");
    expect(enviado.texto).toContain("https://app.ejemplo.com/admin");
    expect(enviado.html).toContain("https://app.ejemplo.com/admin");
    expect(enviado.idempotencyKey).toBe("operador:nuevo-dueno:t-1");
  });

  it("envía también por WhatsApp cuando ADMIN_NOTIFICATION_WHATSAPP está configurada", async () => {
    const emailProvider = new ProveedorFake();
    const waLlamadas: Array<{ toE164: string; texto: string }> = [];

    const res = await notificarNuevoDueno(
      {
        tenantId: "t-2",
        nombreComercio: "Almacén Norte",
        emailDueno: "norte@mail.com",
        rubro: "almacen",
        fechaIso: "2026-12-09T11:00:00.000Z",
        adminUrl: "https://app.ejemplo.com/admin",
      },
      {
        env: {
          ADMIN_NOTIFICATION_EMAIL: "operador@plataforma.com",
          ADMIN_NOTIFICATION_WHATSAPP: "+5491122334455",
          WHATSAPP_PHONE_NUMBER_ID: "pn-1",
          WHATSAPP_TOKEN: "tok-1",
        },
        emailProvider,
        enviarWhatsapp: async (args) => {
          waLlamadas.push({ toE164: args.toE164, texto: args.texto });
          return { ok: true, wamid: "wamid-1" };
        },
      },
    );

    expect(res).toEqual({ emailEnviado: true, whatsappEnviado: true });
    expect(waLlamadas).toHaveLength(1);
    expect(waLlamadas[0]?.toE164).toBe("+5491122334455");
    expect(waLlamadas[0]?.texto).toContain("Almacén Norte");
    expect(waLlamadas[0]?.texto).toContain("norte@mail.com");
    expect(waLlamadas[0]?.texto).toContain("https://app.ejemplo.com/admin");
  });

  it("sin variables de notificación no falla y devuelve ambos canales en false", async () => {
    const emailProvider = new ProveedorFake();
    const res = await notificarNuevoDueno(
      {
        tenantId: "t-3",
        nombreComercio: "Ferretería Sur",
        emailDueno: "sur@mail.com",
        rubro: "ferreteria",
      },
      {
        env: {},
        emailProvider,
      },
    );

    expect(res).toEqual({ emailEnviado: false, whatsappEnviado: false });
    expect(emailProvider.enviados).toHaveLength(0);
  });

  it("nunca lanza si Resend o WhatsApp fallan o arrojan excepción (best-effort)", async () => {
    const res = await notificarNuevoDueno(
      {
        tenantId: "t-4",
        nombreComercio: "Kiosco Falla",
        emailDueno: "falla@mail.com",
        rubro: "kiosco",
      },
      {
        env: {
          ADMIN_NOTIFICATION_EMAIL: "operador@plataforma.com",
          ADMIN_NOTIFICATION_WHATSAPP: "+5491122334455",
        },
        emailProvider: {
          send: async () => {
            throw new Error("Resend caído");
          },
        },
        enviarWhatsapp: async () => {
          throw new Error("WhatsApp caído");
        },
      },
    );

    expect(res).toEqual({ emailEnviado: false, whatsappEnviado: false });
  });

  it("si email devuelve ok: false, igualmente intenta WhatsApp", async () => {
    const res = await notificarNuevoDueno(
      {
        tenantId: "t-5",
        nombreComercio: "Kiosco Parcial",
        emailDueno: "parcial@mail.com",
        rubro: "kiosco",
      },
      {
        env: {
          ADMIN_NOTIFICATION_EMAIL: "operador@plataforma.com",
          ADMIN_NOTIFICATION_WHATSAPP: "+5491122334455",
        },
        emailProvider: {
          send: async () => ({ ok: false, motivo: "500" }),
        },
        enviarWhatsapp: async () => ({ ok: true, wamid: "wamid-2" }),
      },
    );

    expect(res).toEqual({ emailEnviado: false, whatsappEnviado: true });
  });
});

describe("notificador del operador (suscripción activa y mora)", () => {
  it("notificarSuscripcionActiva envía email y WhatsApp con comercio, plan, monto y referencia", async () => {
    const emailProvider = new ProveedorFake();
    const waLlamadas: Array<{ toE164: string; texto: string }> = [];

    const res = await notificarSuscripcionActiva(
      {
        tenantId: "t-10",
        nombreComercio: "Kiosco Centro",
        plan: "plus",
        monto: "ARS 35",
        referencia: "pre-123",
        fechaIso: "2026-12-09T12:00:00.000Z",
        adminUrl: "https://app.ejemplo.com/admin",
      },
      {
        env: {
          ADMIN_NOTIFICATION_EMAIL: "operador@plataforma.com",
          ADMIN_NOTIFICATION_WHATSAPP: "+5491122334455",
          WHATSAPP_PHONE_NUMBER_ID: "pn-1",
          WHATSAPP_TOKEN: "tok-1",
        },
        emailProvider,
        enviarWhatsapp: async (args) => {
          waLlamadas.push({ toE164: args.toE164, texto: args.texto });
          return { ok: true, wamid: "wamid-10" };
        },
      },
    );

    expect(res).toEqual({ emailEnviado: true, whatsappEnviado: true });
    expect(emailProvider.enviados).toHaveLength(1);
    const enviado = emailProvider.enviados[0]!;
    expect(enviado.para).toBe("operador@plataforma.com");
    expect(enviado.asunto).toContain("Kiosco Centro");
    expect(enviado.texto).toContain("Kiosco Centro");
    expect(enviado.texto).toContain("plus");
    expect(enviado.texto).toContain("ARS 35");
    expect(enviado.texto).toContain("pre-123");
    expect(enviado.idempotencyKey).toBe("operador:suscripcion-activa:t-10:pre-123");
    expect(waLlamadas).toHaveLength(1);
    expect(waLlamadas[0]?.texto).toContain("Kiosco Centro");
    expect(waLlamadas[0]?.texto).toContain("plus");
    expect(waLlamadas[0]?.texto).toContain("pre-123");
  });

  it("notificarSuscripcionMora envía aviso de mora y es best-effort ante fallos", async () => {
    const emailProvider = new ProveedorFake();
    const res = await notificarSuscripcionMora(
      {
        tenantId: "t-11",
        nombreComercio: "Almacén Sur",
        plan: "pro",
        referencia: "pre-456",
        fechaIso: "2026-12-09T13:00:00.000Z",
      },
      {
        env: { ADMIN_NOTIFICATION_EMAIL: "operador@plataforma.com" },
        emailProvider,
      },
    );

    expect(res).toEqual({ emailEnviado: true, whatsappEnviado: false });
    expect(emailProvider.enviados).toHaveLength(1);
    expect(emailProvider.enviados[0]!.asunto.toLowerCase()).toContain("mora");
    expect(emailProvider.enviados[0]!.texto).toContain("Almacén Sur");
    expect(emailProvider.enviados[0]!.texto).toContain("pro");
    expect(emailProvider.enviados[0]!.texto).toContain("pre-456");
    expect(emailProvider.enviados[0]!.idempotencyKey).toBe("operador:suscripcion-mora:t-11:pre-456");

    const resFallo = await notificarSuscripcionMora(
      {
        tenantId: "t-12",
        nombreComercio: "Falla Mora",
        plan: "basico",
        referencia: "pre-789",
      },
      {
        env: {
          ADMIN_NOTIFICATION_EMAIL: "operador@plataforma.com",
          ADMIN_NOTIFICATION_WHATSAPP: "+5491122334455",
        },
        emailProvider: {
          send: async () => {
            throw new Error("Resend caído");
          },
        },
        enviarWhatsapp: async () => {
          throw new Error("WhatsApp caído");
        },
      },
    );
    expect(resFallo).toEqual({ emailEnviado: false, whatsappEnviado: false });
  });
});
