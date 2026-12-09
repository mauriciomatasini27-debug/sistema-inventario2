import type { EmailProvider } from "../modules/email/proveedor.js";
import { enviar_whatsapp } from "../modules/whatsapp/cliente-cloud.js";
import { construir_texto } from "../modules/whatsapp/envio.js";
import { ProveedorResend } from "./email-resend.js";
import { leerVarEntorno } from "./env.js";

export interface DatosNuevoDueno {
  readonly tenantId: string;
  readonly nombreComercio: string;
  readonly emailDueno: string;
  readonly rubro: string;
  readonly fechaIso?: string | undefined;
  readonly adminUrl?: string | undefined;
}

export type EnviarWhatsappOperador = (args: {
  phoneNumberId: string;
  token: string;
  toE164: string;
  texto: string;
}) => Promise<{ ok?: boolean | undefined } | unknown>;

export interface DepsNotificadorOperador {
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly emailProvider?: EmailProvider | null | undefined;
  readonly enviarWhatsapp?: EnviarWhatsappOperador | undefined;
}

export interface ResultadoNotificacionOperador {
  readonly emailEnviado: boolean;
  readonly whatsappEnviado: boolean;
}

function escaparHtml(valor: string): string {
  return valor
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function resolverEnv(nombre: string, env?: NodeJS.ProcessEnv): string {
  return (env ? env[nombre] ?? "" : leerVarEntorno(nombre)).trim();
}

function resolverProveedorEmail(deps?: DepsNotificadorOperador): EmailProvider | null {
  if (deps?.emailProvider !== undefined) return deps.emailProvider;
  const apiKey = resolverEnv("RESEND_API_KEY", deps?.env);
  const remitente = resolverEnv("EMAIL_FROM", deps?.env);
  if (!apiKey || !remitente) return null;
  return new ProveedorResend(apiKey, remitente);
}

function construirMensaje(datos: DatosNuevoDueno, env?: NodeJS.ProcessEnv) {
  const fecha = datos.fechaIso ?? new Date().toISOString();
  const baseUrl = resolverEnv("PUBLIC_APP_URL", env) || "https://app.local";
  const adminUrl = datos.adminUrl ?? `${baseUrl.replace(/\/+$/, "")}/admin`;
  const emailDueno = datos.emailDueno || "(sin email)";
  const asunto = `Nuevo comercio registrado: ${datos.nombreComercio}`;
  const texto = [
    `Nuevo Dueño registrado en la plataforma`,
    `Comercio: ${datos.nombreComercio}`,
    `Email del Dueño: ${emailDueno}`,
    `Rubro: ${datos.rubro}`,
    `Fecha: ${fecha}`,
    `Panel admin: ${adminUrl}`,
  ].join("\n");
  const html = [
    `<p><strong>Nuevo Dueño registrado en la plataforma</strong></p>`,
    `<ul>`,
    `<li><strong>Comercio:</strong> ${escaparHtml(datos.nombreComercio)}</li>`,
    `<li><strong>Email del Dueño:</strong> ${escaparHtml(emailDueno)}</li>`,
    `<li><strong>Rubro:</strong> ${escaparHtml(datos.rubro)}</li>`,
    `<li><strong>Fecha:</strong> ${escaparHtml(fecha)}</li>`,
    `</ul>`,
    `<p><a href="${escaparHtml(adminUrl)}">Abrir Panel admin</a> (${escaparHtml(adminUrl)})</p>`,
  ].join("");
  return { asunto, texto, html };
}

async function intentarEmail(
  datos: DatosNuevoDueno,
  mensaje: { asunto: string; texto: string; html: string },
  deps?: DepsNotificadorOperador,
): Promise<boolean> {
  const adminEmail = resolverEnv("ADMIN_NOTIFICATION_EMAIL", deps?.env);
  if (!adminEmail) return false;
  const provider = resolverProveedorEmail(deps);
  if (!provider) return false;
  try {
    const res = await provider.send({
      para: adminEmail,
      asunto: mensaje.asunto,
      texto: mensaje.texto,
      html: mensaje.html,
      idempotencyKey: `operador:nuevo-dueno:${datos.tenantId}`,
      categoria: "operador",
      plantilla: "nuevo-dueno",
    });
    if (!res.ok) {
      console.warn("[notificador-operador] fallo envío email", { tenantId: datos.tenantId, motivo: res.motivo });
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[notificador-operador] error inesperado enviando email", {
      tenantId: datos.tenantId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function intentarWhatsapp(
  datos: DatosNuevoDueno,
  texto: string,
  deps?: DepsNotificadorOperador,
): Promise<boolean> {
  const adminWhatsapp = resolverEnv("ADMIN_NOTIFICATION_WHATSAPP", deps?.env);
  if (!adminWhatsapp) return false;
  const phoneNumberId = resolverEnv("WHATSAPP_PHONE_NUMBER_ID", deps?.env);
  const token = resolverEnv("WHATSAPP_TOKEN", deps?.env);
  if (!deps?.enviarWhatsapp && (!phoneNumberId || !token)) return false;

  try {
    if (deps?.enviarWhatsapp) {
      const res = await deps.enviarWhatsapp({ phoneNumberId, token, toE164: adminWhatsapp, texto });
      if (res && typeof res === "object" && "ok" in res && (res as { ok?: unknown }).ok === false) {
        console.warn("[notificador-operador] fallo envío whatsapp", { tenantId: datos.tenantId });
        return false;
      }
      return true;
    }
    const res = await enviar_whatsapp({
      phoneNumberId,
      token,
      toE164: adminWhatsapp,
      payload: construir_texto(texto),
    });
    if (!res.ok) {
      console.warn("[notificador-operador] fallo envío whatsapp", { tenantId: datos.tenantId, codigo: res.codigo });
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[notificador-operador] error inesperado enviando whatsapp", {
      tenantId: datos.tenantId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function notificarNuevoDueno(
  datos: DatosNuevoDueno,
  deps?: DepsNotificadorOperador,
): Promise<ResultadoNotificacionOperador> {
  const mensaje = construirMensaje(datos, deps?.env);
  const [emailEnviado, whatsappEnviado] = await Promise.all([
    intentarEmail(datos, mensaje, deps),
    intentarWhatsapp(datos, mensaje.texto, deps),
  ]);
  return { emailEnviado, whatsappEnviado };
}
