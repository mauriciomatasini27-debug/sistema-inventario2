import { and, eq } from "drizzle-orm";
import { memberships, tenants } from "../db/schema.js";
import { getControlDb } from "./db.js";
import { control } from "./store.js";
import { hidratarOnboardingDesdeDb } from "../modules/onboarding/persistencia.js";
import type { DatosOnboardingPersistidos } from "../modules/onboarding/estado.js";
import { rubroSchema } from "./validation.js";

// Fila que devuelve la base de control. La memoria del proceso no sobrevive
// a un reinicio, y el panel autoriza contra esa memoria.
export interface FilaMembresiaDurable extends DatosOnboardingPersistidos {
  id: string;
  rol: "dueno" | "empleado";
  permisos: string[];
  puedeUsarBot: boolean;
  nombreComercio: string;
  slug: string;
  estadoTenant: string;
  plan: string;
  moneda: string;
  ownerGoogleSub: string | null;
  esDemo: boolean;
  rubro: string | null;
  requestKey: string | null;
  trialHasta: Date | null;
  trialExtendidoEn?: Date | null;
}

function rubroDesdeDurable(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const ok = rubroSchema.safeParse(raw);
  return ok.success ? ok.data : undefined;
}

function comerciosActivos(googleSub: string): string[] {
  const ids = new Set<string>();
  for (const m of control.memberships.values()) {
    if (m.googleSub !== googleSub || m.estado !== "activo") continue;
    const t = control.tenants.get(m.tenantId);
    if (t && t.estado !== "baja") {
      ids.add(m.tenantId);
    }
  }
  return [...ids];
}

function volcar(filas: readonly FilaMembresiaDurable[]): void {
  for (const f of filas) {
    if (!control.tenants.has(f.tenantId)) {
      const rubro = rubroDesdeDurable(f.rubro);
      control.tenants.set(f.tenantId, {
        id: f.tenantId,
        nombreComercio: f.nombreComercio,
        slug: f.slug,
        estado: f.estadoTenant,
        plan: f.plan,
        moneda: f.moneda,
        ownerGoogleSub: f.ownerGoogleSub ?? f.googleSub,
        esDemo: f.esDemo,
        ...(rubro ? { rubro } : {}),
        ...(f.requestKey ? { requestKey: f.requestKey } : {}),
        ...(f.trialHasta ? { trialHasta: f.trialHasta.toISOString() } : {}),
        ...(f.trialExtendidoEn ? { trialExtendidoEn: f.trialExtendidoEn.toISOString() } : {}),
      });
    } else {
      const existente = control.tenants.get(f.tenantId);
      if (existente) {
        existente.estado = f.estadoTenant;
        if (!existente.rubro) {
          const rubro = rubroDesdeDurable(f.rubro);
          if (rubro) existente.rubro = rubro;
        }
        if (f.trialHasta) {
          existente.trialHasta = f.trialHasta.toISOString();
        }
        if (f.trialExtendidoEn) {
          existente.trialExtendidoEn = f.trialExtendidoEn.toISOString();
        } else {
          delete existente.trialExtendidoEn;
        }
      }
    }
    if (!control.memberships.has(f.id)) {
      control.memberships.set(f.id, {
        id: f.id,
        tenantId: f.tenantId,
        googleSub: f.googleSub,
        rol: f.rol,
        permisos: f.permisos,
        estado: "activo",
        puedeUsarBot: f.puedeUsarBot,
      });
    }
    // ON12: la DB es la fuente durable del flag; se aplica en cada hidratación
    // para que un estado default en memoria no congele un wizard incompleto.
    hidratarOnboardingDesdeDb(f);
  }
}

// Una sola membership activa puede completar una sesión que nació sin tenant.
// Con dos comercios no elegimos: la sesión tiene que traer el tenant.
function completarTenantDeSesion(googleSub: string): void {
  const ids = comerciosActivos(googleSub);
  if (ids.length !== 1) return;
  const tenantId = ids[0]!;
  for (const s of control.sessions.values()) {
    if (s.googleSub !== googleSub || s.revocadaAt) continue;
    if (s.tenantId && control.tenants.has(s.tenantId)) continue;
    s.tenantId = tenantId;
  }
}

async function leerMembresiasActivas(googleSub: string): Promise<FilaMembresiaDurable[] | null> {
  try {
    const db = getControlDb();
    const filas = await db
      .select({
        id: memberships.id,
        tenantId: memberships.tenantId,
        googleSub: memberships.googleSub,
        rol: memberships.rol,
        permisos: memberships.permisos,
        puedeUsarBot: memberships.puedeUsarBot,
        nombreComercio: tenants.nombreComercio,
        slug: tenants.slug,
        estadoTenant: tenants.estado,
        plan: tenants.plan,
        moneda: tenants.moneda,
        ownerGoogleSub: tenants.ownerGoogleSub,
        esDemo: tenants.esDemo,
        rubro: tenants.rubro,
        requestKey: tenants.requestKey,
        trialHasta: tenants.trialHasta,
        trialExtendidoEn: tenants.trialExtendidoEn,
        wizardCompletado: tenants.wizardCompletado,
        wizardPaso: tenants.wizardPaso,
        // TB-165 [tenant]: la columna de la 0050 viaja con la fila para que la
        // hidratación repueble las respuestas del cuestionario.
        wizardRespuestas: tenants.wizardRespuestas,
      })
      .from(memberships)
      .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
      .where(and(eq(memberships.googleSub, googleSub), eq(memberships.estado, "activo")));
    const listas: FilaMembresiaDurable[] = [];
    for (const f of filas) {
      if (!f.tenantId || !f.googleSub) continue;
      if (f.rol !== "dueno" && f.rol !== "empleado") continue;
      listas.push({
        id: f.id,
        tenantId: f.tenantId,
        googleSub: f.googleSub,
        rol: f.rol,
        permisos: Array.isArray(f.permisos) ? f.permisos : [],
        puedeUsarBot: f.puedeUsarBot,
        nombreComercio: f.nombreComercio,
        slug: f.slug,
        estadoTenant: f.estadoTenant,
        plan: f.plan,
        moneda: f.moneda,
        ownerGoogleSub: f.ownerGoogleSub,
        esDemo: f.esDemo,
        rubro: f.rubro,
        requestKey: f.requestKey,
        trialHasta: f.trialHasta,
        trialExtendidoEn: f.trialExtendidoEn,
        wizardCompletado: f.wizardCompletado,
        wizardPaso: f.wizardPaso,
        wizardRespuestas: f.wizardRespuestas,
      });
    }
    return listas;
  } catch {
    return null;
  }
}

export async function rehidratarMembresias(
  googleSub: string,
  leer: (googleSub: string) => Promise<FilaMembresiaDurable[] | null> = leerMembresiasActivas,
): Promise<void> {
  // ON12: el flag del wizard decide /panel vs /onboarding y vive en tenants,
  // así que se lee en cada login aunque la membership ya esté en memoria.
  // P1-68: además, esto completa el tenant de la sesión nula del login.
  const filas = await leer(googleSub);
  if (filas) volcar(filas);
  completarTenantDeSesion(googleSub);
}
