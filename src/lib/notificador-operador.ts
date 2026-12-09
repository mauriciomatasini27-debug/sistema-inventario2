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

export interface DatosSuscripcionOperador {
  readonly tenantId: string;
  readonly nombreComercio: string;
  readonly plan: string;
  readonly referencia: string;
  readonly monto?: string | undefined;
  readonly fechaIso?: string | undefined;
  readonly adminUrl?: string | undefined;
  readonly idempotencyKey?: string | undefined;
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

interface MetaNotificacionOperador {
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly plantilla: string;
}

function resolverAdminUrl(adminUrl?: string, env?: NodeJS.ProcessEnv): string {
  const baseUrl = resolverEnv("PUBLIC_APP_URL", env) || "https://app.local";
  return adminUrl ?? `${baseUrl.replace(/\/+$/, "")}/admin`;
}

function construirMensaje(datos: DatosNuevoDueno, env?: NodeJS.ProcessEnv) {
  const fecha = datos.fechaIso ?? new Date().toISOString();
  const adminUrl = resolverAdminUrl(datos.adminUrl, env);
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

function construirMensajeSuscripcion(
  tipo: "activa" | "mora",
  datos: DatosSuscripcionOperador,
  env?: NodeJS.ProcessEnv,
) {
  const fecha = datos.fechaIso ?? new Date().toISOString();
  const adminUrl = resolverAdminUrl(datos.adminUrl, env);
  const titulo =
    tipo === "activa"
      ? "Suscripción confirmada en Mercado Pago"
      : "Comercio en mora en Mercado Pago";
  const asunto =
    tipo === "activa"
      ? `Suscripción activa: ${datos.nombreComercio} (${datos.plan})`
      : `Comercio en mora: ${datos.nombreComercio} (${datos.plan})`;
  const lineasTexto = [
    titulo,
    `Comercio: ${datos.nombreComercio}`,
    `Plan: ${datos.plan}`,
    ...(datos.monto ? [`Monto: ${datos.monto}`] : []),
    `Referencia: ${datos.referencia}`,
    `Fecha: ${fecha}`,
    `Panel admin: ${adminUrl}`,
  ];
  const itemsHtml = [
    `<li><strong>Comercio:</strong> ${escaparHtml(datos.nombreComercio)}</li>`,
    `<li><strong>Plan:</strong> ${escaparHtml(datos.plan)}</li>`,
    ...(datos.monto ? [`<li><strong>Monto:</strong> ${escaparHtml(datos.monto)}</li>`] : []),
    `<li><strong>Referencia:</strong> ${escaparHtml(datos.referencia)}</li>`,
    `<li><strong>Fecha:</strong> ${escaparHtml(fecha)}</li>`,
  ];
  const html = [
    `<p><strong>${titulo}</strong></p>`,
    `<ul>`,
    ...itemsHtml,
    `</ul>`,
    `<p><a href="${escaparHtml(adminUrl)}">Abrir Panel admin</a> (${escaparHtml(adminUrl)})</p>`,
  ].join("");
  return { asunto, texto: lineasTexto.join("\n"), html };
}

async function intentarEmail(
  meta: MetaNotificacionOperador,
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
      idempotencyKey: meta.idempotencyKey,
      categoria: "operador",
      plantilla: meta.plantilla,
    });
    if (!res.ok) {
      console.warn("[notificador-operador] fallo envío email", { tenantId: meta.tenantId, motivo: res.motivo });
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[notificador-operador] error inesperado enviando email", {
      tenantId: meta.tenantId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function intentarWhatsapp(
  meta: { readonly tenantId: string },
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
        console.warn("[notificador-operador] fallo envío whatsapp", { tenantId: meta.tenantId });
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
      console.warn("[notificador-operador] fallo envío whatsapp", { tenantId: meta.tenantId, codigo: res.codigo });
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[notificador-operador] error inesperado enviando whatsapp", {
      tenantId: meta.tenantId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function enviarCanalesOperador(
  meta: MetaNotificacionOperador,
  mensaje: { asunto: string; texto: string; html: string },
  deps?: DepsNotificadorOperador,
): Promise<ResultadoNotificacionOperador> {
  const [emailEnviado, whatsappEnviado] = await Promise.all([
    intentarEmail(meta, mensaje, deps),
    intentarWhatsapp(meta, mensaje.texto, deps),
  ]);
  return { emailEnviado, whatsappEnviado };
}

export async function notificarNuevoDueno(
  datos: DatosNuevoDueno,
  deps?: DepsNotificadorOperador,
): Promise<ResultadoNotificacionOperador> {
  const mensaje = construirMensaje(datos, deps?.env);
  return enviarCanalesOperador(
    {
      tenantId: datos.tenantId,
      idempotencyKey: `operador:nuevo-dueno:${datos.tenantId}`,
      plantilla: "nuevo-dueno",
    },
    mensaje,
    deps,
  );
}

export async function notificarSuscripcionActiva(
  datos: DatosSuscripcionOperador,
  deps?: DepsNotificadorOperador,
): Promise<ResultadoNotificacionOperador> {
  const mensaje = construirMensajeSuscripcion("activa", datos, deps?.env);
  return enviarCanalesOperador(
    {
      tenantId: datos.tenantId,
      idempotencyKey: datos.idempotencyKey ?? `operador:suscripcion-activa:${datos.tenantId}:${datos.referencia}`,
      plantilla: "suscripcion-activa",
    },
    mensaje,
    deps,
  );
}

export async function notificarSuscripcionMora(
  datos: DatosSuscripcionOperador,
  deps?: DepsNotificadorOperador,
): Promise<ResultadoNotificacionOperador> {
  const mensaje = construirMensajeSuscripcion("mora", datos, deps?.env);
  return enviarCanalesOperador(
    {
      tenantId: datos.tenantId,
      idempotencyKey: datos.idempotencyKey ?? `operador:suscripcion-mora:${datos.tenantId}:${datos.referencia}`,
      plantilla: "suscripcion-mora",
    },
    mensaje,
    deps,
  );
}
