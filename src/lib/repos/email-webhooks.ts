import { eq } from "drizzle-orm";
import { deliveryStatus, emailOutbox } from "../../db/schema-email.js";
import type { WebhookEvento } from "../../modules/email/entregabilidad.js";
import { getSharedDbPlataforma, idsConBasePropia } from "../db.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import { esModoShared } from "../tenant-mode.js";

// NE13-WEBHOOK [tenant]: el webhook no trae comercio; el tenant sale de la fila de email_outbox.
function basesCandidatas(): TenantDb[] {
  if (esModoShared()) {
    try {
      return [getSharedDbPlataforma()];
    } catch {
      throw new BaseNoDisponible();
    }
  }
  const dbs = idsConBasePropia()
    .map((id) => dbVivaTenant(id))
    .filter((db): db is TenantDb => db !== null);
  if (dbs.length > 0) return dbs;
  const db = dbVivaTenant();
  if (!db) throw new BaseNoDisponible();
  return [db];
}

export type ResultadoWebhookEmail =
  | { readonly tipo: "ignorado" }
  | { readonly tipo: "duplicado" }
  | { readonly tipo: "procesado" };

async function procesarEn(
  db: TenantDb,
  args: { readonly emailId: string; readonly evento: WebhookEvento; readonly providerEventId: string },
): Promise<ResultadoWebhookEmail | null> {
  const [fila] = await db
    .select({ id: emailOutbox.id, tenantId: emailOutbox.tenantId })
    .from(emailOutbox)
    .where(eq(emailOutbox.providerMessageId, args.emailId))
    .limit(1);
  if (!fila) return null;

  return db.transaction(async (tx) => {
    const insertados = await tx
      .insert(deliveryStatus)
      .values({
        tenantId: fila.tenantId,
        outboxId: fila.id,
        evento: args.evento,
        providerEventId: args.providerEventId,
      })
      .onConflictDoNothing({ target: deliveryStatus.providerEventId })
      .returning({ id: deliveryStatus.id });
    if (insertados.length === 0) return { tipo: "duplicado" };
    await tx.update(emailOutbox).set({ estado: args.evento }).where(eq(emailOutbox.id, fila.id));
    return { tipo: "procesado" };
  });
}

export async function procesarWebhookEmail(args: {
  readonly emailId: string;
  readonly evento: WebhookEvento;
  readonly providerEventId: string;
}): Promise<ResultadoWebhookEmail> {
  for (const db of basesCandidatas()) {
    const resultado = await procesarEn(db, args);
    if (resultado) return resultado;
  }
  return { tipo: "ignorado" };
}
