import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { esRutaDatos } from "../../src/lib/tenant-context.js";

function rutasApi(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...rutasApi(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

function rutaParaArchivo(file: string): string {
  let rel = file.replace(/\\/g, "/").replace(/^src\/pages\/api/, "");
  rel = rel.slice(0, -3);
  if (rel.endsWith("/index")) rel = rel.slice(0, -"/index".length);
  return `/api${rel}`;
}

const USA_DATOS = /lib\/repos|tenantDeRequest|getTenantDb/;

// Rutas de control que usan repos fuera del middleware de datos, medidas con rg.
// jobs/*: Sistema con X-Job-Secret por gateJob con tenant explícito.
// /api/whatsapp/webhook: webhook externo de Meta verificado por firma,
// el comercio sale del número remitente, nunca de la sesión.
// /api/billing/webhooks/mercadopago: webhook externo de MP verificado con
// HMAC, el reclamo durable va por base de tenant sin sesión (P0-5).
// /api/email/send: outbox de infraestructura con tenantId opcional, sin sesión.
// /api/devices/register: ruta de control con sesión que persiste el device y
// su grant inicial en la base del tenant explícito del cuerpo (SYNC-S6,
// PRD-SYNC-01); no corre bajo el middleware de datos.
// /api/devices/nombrar: hermana de register; el Dueño nombra el device con
// tenant_id del cuerpo validado por membership (P10-34, #357).
// /api/auth/sesiones y /api/tenants/[id]/sesiones: listados de control con
// sesión + membership propios que enriquecen el nombre desde devices.nombre;
// el gate de datos resolvería el tenant por X-Tenant-Id, no por la ruta.
// /api/onboarding/alta: alta ON1 con sesión que crea el comercio en control y
// activa sus módulos de bot (BOT-S1, ADR-0039); no toca la base del tenant.
// /api/onboarding/estado: P1-26 cuenta el catálogo del comercio autorizado
// por membership en la query. No entra a PREFIJOS_DATOS porque ese gate usa
// X-Tenant-Id, no tenant_id, y el handler fija conTenant él mismo.
// /api/bot-modulos: módulos del bot por tenant en control, solo Dueño, a partir
// de la sesión + membership (BOT-S1, ADR-0039).
// /api/whatsapp/resumen: resumen read-only de la tarjeta `Bot` del panel, con
// el tenant de la sesión + membership y base explícita (DASH-S3, ADR-0034).
const EXCEPCIONES_CONTROL: ReadonlySet<string> = new Set([
  "/api/billing/webhooks/mercadopago",
  "/api/bot-modulos",
  "/api/whatsapp/resumen",
  "/api/devices/register",
  "/api/devices/nombrar",
  // AUD-FIX-FISCAL-4: hermana de register/nombrar; revoca grants del device con tenant_id del cuerpo validado por esDueno + reauth.
  "/api/devices/revocar-remoto",
  "/api/auth/sesiones",
  "/api/tenants/[id]/sesiones",
  "/api/email/send",
  // GGL-S13: webhook Svix externo sin sesión; el comercio sale del HMAC del destino en control DB.
  "/api/email/inbound",
  // P10-109: rutas de control de Panel empleados con exigirDuenoDeRequest que leen/marcan turnos activos via conTenant.
  "/api/invitations",
  "/api/invitations/revocar-empleado",
  // GGL-S13: job de sistema con X-Job-Secret por correrJob, igual que gmail-ingesta.
  "/api/jobs/email-inbound",
  "/api/jobs/alertas-stock",
  "/api/jobs/bot-pyme",
  "/api/jobs/bot-quiosco",
  "/api/jobs/cierre-medianoche",
  "/api/jobs/fiscal-conciliacion",
  "/api/jobs/resumen-mensual",
  "/api/jobs/vencimientos-caja",
  "/api/jobs/vencimientos-lotes",
  "/api/jobs/vencimientos-servicios",
  "/api/jobs/whatsapp-aviso",
  "/api/jobs/whatsapp-cierre",
  "/api/jobs/whatsapp-semanal",
  "/api/onboarding/alta",
  "/api/onboarding/estado",
  // /api/whatsapp/webhook y /api/email/webhook: webhooks externos verificados
  // por firma; el comercio sale del evento, no de la sesión.
  "/api/whatsapp/webhook",
  "/api/email/webhook",
  "/api/gmail/webhook",
  "/api/jobs/gmail-ingesta",
  "/api/jobs/gmail-poll",
  "/api/jobs/gmail-watch",
  // GGL-P0-HUECOS: renueva el watch si expira en <12h; ruta de control jobs/*
  // con X-Job-Secret por correrJob y tenant explícito, igual que gmail-poll.
  "/api/jobs/gmail-watch-renewer",
  // PRD-PLAN-01: job diario de ciclo de vida de prueba con X-Job-Secret por correrJob.
  "/api/jobs/prueba-vencida",
  "/api/admin/fiscal/certificados-vencimiento",
]);

describe("SEC2-S2 toda ruta de datos vive bajo un prefijo de PREFIJOS_DATOS", () => {
  it("el cambio de plan de admin no importa repos de tenant ni server-db", () => {
    const ruta = "/api/admin/tenants/plan";
    expect(EXCEPCIONES_CONTROL.has(ruta)).toBe(false);
    expect(esRutaDatos(ruta)).toBe(false);
    const src = readFileSync(`src/pages${ruta}.ts`, "utf8");
    expect(USA_DATOS.test(src)).toBe(false);
    expect(src).toContain("exigirAdminMutante(request)");
    expect(src).toContain("tenant_id: z.string().min(1)");
  });

  it("archivos que importan repos o tenant fuera de prefijo solo en excepciones", () => {
    const fuera: string[] = [];
    for (const f of rutasApi(join("src", "pages", "api"))) {
      const src = readFileSync(f, "utf8");
      if (!USA_DATOS.test(src)) continue;
      const ruta = rutaParaArchivo(f);
      if (!esRutaDatos(ruta) && !EXCEPCIONES_CONTROL.has(ruta)) fuera.push(`${f} -> ${ruta}`);
    }
    expect(fuera).toEqual([]);
  });

  it("las excepciones existen y usan datos de verdad", () => {
    expect(EXCEPCIONES_CONTROL.size).toBe(36);
    for (const ruta of EXCEPCIONES_CONTROL) {
      const directo = `src/pages${ruta}.ts`;
      const archivo = existsSync(directo) ? directo : `src/pages${ruta}/index.ts`;
      const src = readFileSync(archivo, "utf8");
      expect(USA_DATOS.test(src)).toBe(true);
      expect(esRutaDatos(ruta)).toBe(false);
    }
  });
});
