import { desc, eq } from "drizzle-orm";
import { controlDb } from "./control-db.js";
import { landingContacts, newsletterSubscriptions } from "../db/schema-planes.js";
import { leerVarEntorno } from "./env.js";
import { proveedorEmailDesdeEnv } from "./email-resend.js";
import type { EmailProvider } from "../modules/email/proveedor.js";

export interface ContactoLandingRecord {
  id: string;
  nombre: string;
  email: string;
  mensaje: string;
  createdAt: string;
}

export interface NewsletterRecord {
  id: string;
  email: string;
  createdAt: string;
}

const memoriaContactos = new Map<string, ContactoLandingRecord>();
const memoriaNewsletter = new Map<string, NewsletterRecord>();

export function limpiarContactoLandingMemoria(): void {
  memoriaContactos.clear();
  memoriaNewsletter.clear();
}

export async function crearContactoLanding(input: {
  nombre: string;
  email: string;
  mensaje: string;
}): Promise<ContactoLandingRecord> {
  const ahora = new Date();
  const nombre = input.nombre.trim();
  const email = input.email.trim().toLowerCase();
  const mensaje = input.mensaje.trim();

  const db = controlDb();
  if (db) {
    try {
      const [row] = await db
        .insert(landingContacts)
        .values({ nombre, email, mensaje, createdAt: ahora })
        .returning();
      if (row) {
        return {
          id: row.id,
          nombre: row.nombre,
          email: row.email,
          mensaje: row.mensaje,
          createdAt: row.createdAt.toISOString(),
        };
      }
    } catch (e) {
      console.warn("[contacto-landing] fallback memoria en DB", e);
    }
  }

  const rec: ContactoLandingRecord = {
    id: crypto.randomUUID(),
    nombre,
    email,
    mensaje,
    createdAt: ahora.toISOString(),
  };
  memoriaContactos.set(rec.id, rec);
  return rec;
}

export async function listarContactosLanding(): Promise<ContactoLandingRecord[]> {
  const db = controlDb();
  if (db) {
    try {
      const rows = await db
        .select()
        .from(landingContacts)
        .orderBy(desc(landingContacts.createdAt))
        .limit(200);
      return rows.map((r) => ({
        id: r.id,
        nombre: r.nombre,
        email: r.email,
        mensaje: r.mensaje,
        createdAt: r.createdAt.toISOString(),
      }));
    } catch (e) {
      console.warn("[contacto-landing] listar fallback memoria", e);
    }
  }
  return [...memoriaContactos.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function crearSuscripcionNewsletter(emailRaw: string): Promise<NewsletterRecord> {
  const ahora = new Date();
  const email = emailRaw.trim().toLowerCase();

  const db = controlDb();
  if (db) {
    try {
      const existentes = await db
        .select()
        .from(newsletterSubscriptions)
        .where(eq(newsletterSubscriptions.email, email))
        .limit(1);
      if (existentes[0]) {
        return {
          id: existentes[0].id,
          email: existentes[0].email,
          createdAt: existentes[0].createdAt.toISOString(),
        };
      }
      const [row] = await db
        .insert(newsletterSubscriptions)
        .values({ email, createdAt: ahora })
        .returning();
      if (row) {
        return {
          id: row.id,
          email: row.email,
          createdAt: row.createdAt.toISOString(),
        };
      }
    } catch (e) {
      console.warn("[newsletter-landing] fallback memoria en DB", e);
    }
  }

  const existente = [...memoriaNewsletter.values()].find((s) => s.email === email);
  if (existente) return existente;

  const rec: NewsletterRecord = {
    id: crypto.randomUUID(),
    email,
    createdAt: ahora.toISOString(),
  };
  memoriaNewsletter.set(rec.id, rec);
  return rec;
}

export async function listarNewsletterLanding(): Promise<NewsletterRecord[]> {
  const db = controlDb();
  if (db) {
    try {
      const rows = await db
        .select()
        .from(newsletterSubscriptions)
        .orderBy(desc(newsletterSubscriptions.createdAt))
        .limit(500);
      return rows.map((r) => ({
        id: r.id,
        email: r.email,
        createdAt: r.createdAt.toISOString(),
      }));
    } catch (e) {
      console.warn("[newsletter-landing] listar fallback memoria", e);
    }
  }
  return [...memoriaNewsletter.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function notificarAdminLanding(opts: {
  idempotencyKey: string;
  asunto: string;
  texto: string;
  html: string;
  replyTo?: string | undefined;
  emailProvider?: EmailProvider | null | undefined;
  adminEmail?: string | null | undefined;
}): Promise<void> {
  const destino = (opts.adminEmail ?? leerVarEntorno("ADMIN_NOTIFICATION_EMAIL"))?.trim();
  const provider = opts.emailProvider === undefined ? proveedorEmailDesdeEnv() : opts.emailProvider;
  if (!destino || !provider) return;
  try {
    await provider.send({
      para: destino,
      asunto: opts.asunto,
      texto: opts.texto,
      html: opts.html,
      idempotencyKey: opts.idempotencyKey,
      categoria: "landing",
      plantilla: "contacto_landing",
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
    });
  } catch (e) {
    console.warn("[contacto-landing] error enviando mail al admin", e);
  }
}

export function crearRateLimiterIp(maxEnvios = 5, ventanaMs = 15 * 60 * 1000) {
  const envios = new Map<string, number[]>();
  return {
    reset(): void {
      envios.clear();
    },
    excede(request: Request, clientAddress: string | undefined, ahoraMs = Date.now()): boolean {
      const reenviada = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
      const ip = reenviada || clientAddress || "anon";
      const recientes = (envios.get(ip) ?? []).filter((t) => ahoraMs - t < ventanaMs);
      if (recientes.length >= maxEnvios) {
        envios.set(ip, recientes);
        return true;
      }
      recientes.push(ahoraMs);
      envios.set(ip, recientes);
      return false;
    },
  };
}
