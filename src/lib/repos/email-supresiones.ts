import { and, eq, gt, isNull, or } from "drizzle-orm";
import { emailSuppressions } from "../../db/schema-email.js";
import { hash_email } from "../../modules/email/entregabilidad.js";
import { dbVivaTenant, type TenantDb } from "../server-db.js";

export interface SupresionVigente {
  readonly motivo: string;
  readonly hasta: Date | null;
}

export async function buscarSupresionActiva(
  db: TenantDb,
  email: string,
  ahora: Date = new Date(),
): Promise<SupresionVigente | null> {
  const [s] = await db
    .select({ motivo: emailSuppressions.motivo, hasta: emailSuppressions.hasta })
    .from(emailSuppressions)
    .where(
      and(
        eq(emailSuppressions.emailHash, hash_email(email)),
        or(isNull(emailSuppressions.hasta), gt(emailSuppressions.hasta, ahora)),
      ),
    )
    .limit(1);
  return s ?? null;
}

// NE9-BANNER [plataforma]: el banner no puede tumbar el panel si la base no responde.
export async function supresionActiva(
  tenantId: string,
  email: string,
  ahora: Date = new Date(),
): Promise<SupresionVigente | null> {
  try {
    const db = dbVivaTenant(tenantId);
    if (!db) return null;
    return await buscarSupresionActiva(db, email, ahora);
  } catch {
    return null;
  }
}
