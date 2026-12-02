import { and, desc, eq, gte } from "drizzle-orm";
import { deliveryStatus, emailOutbox, emailSuppressions } from "../../db/schema-email.js";
import {
  evaluar_supresion,
  fusionar_supresion,
  hash_email,
  type WebhookEvento,
} from "../../modules/email/entregabilidad.js";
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

type Tx = Parameters<Parameters<TenantDb["transaction"]>[0]>[0];

// NE13-SUPRESION [plataforma]: "3 blandos seguidos en 7 días"; un entregado corta la racha.
async function contarBlandos(
  tx: Tx,
  fila: { readonly tenantId: string; readonly destinatario: string },
  ahora: Date,
): Promise<number> {
  const desde = new Date(ahora.getTime() - 7 * 24 * 3600_000);
  const filas = await tx
    .select({ evento: deliveryStatus.evento })
    .from(deliveryStatus)
    .innerJoin(emailOutbox, eq(deliveryStatus.outboxId, emailOutbox.id))
    .where(
      and(
        eq(deliveryStatus.tenantId, fila.tenantId),
        eq(emailOutbox.tenantId, fila.tenantId),
        eq(emailOutbox.destinatario, fila.destinatario),
        gte(deliveryStatus.createdAt, desde),
      ),
    )
    .orderBy(desc(deliveryStatus.createdAt), desc(deliveryStatus.id));

  let seguidos = 0;
  for (const r of filas) {
    if (r.evento === "blando") seguidos++;
    else if (r.evento === "entregado" || r.evento === "duro" || r.evento === "queja") break;
  }
  return seguidos;
}

async function aplicarSupresion(
  tx: Tx,
  fila: { readonly tenantId: string; readonly destinatario: string },
  evento: WebhookEvento,
  ahora: Date,
): Promise<void> {
  if (evento !== "duro" && evento !== "blando" && evento !== "queja") return;
  const blandosSeguidos = evento === "blando" ? await contarBlandos(tx, fila, ahora) : 0;
  const candidata = evaluar_supresion({ evento, blandosSeguidos, ahoraMs: ahora.getTime() });
  if (!candidata) return;

  const emailHash = hash_email(fila.destinatario);
  const [existente] = await tx
    .select({ motivo: emailSuppressions.motivo, hasta: emailSuppressions.hasta })
    .from(emailSuppressions)
    .where(eq(emailSuppressions.emailHash, emailHash))
    .limit(1);
  const final = fusionar_supresion(
    existente ? { motivo: existente.motivo, hasta: existente.hasta?.getTime() ?? null } : null,
    candidata,
  );
  if (!final) return;

  const hasta = final.hasta === null ? null : new Date(final.hasta);
  await tx
    .insert(emailSuppressions)
    .values({ emailHash, motivo: final.motivo, hasta })
    .onConflictDoUpdate({ target: emailSuppressions.emailHash, set: { motivo: final.motivo, hasta } });
}

async function procesarEn(
  db: TenantDb,
  args: {
    readonly emailId: string;
    readonly evento: WebhookEvento;
    readonly providerEventId: string;
    readonly ahora: Date;
  },
): Promise<ResultadoWebhookEmail | null> {
  const [fila] = await db
    .select({ id: emailOutbox.id, tenantId: emailOutbox.tenantId, destinatario: emailOutbox.destinatario })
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
    await aplicarSupresion(tx, fila, args.evento, args.ahora);
    return { tipo: "procesado" };
  });
}

export async function procesarWebhookEmail(args: {
  readonly emailId: string;
  readonly evento: WebhookEvento;
  readonly providerEventId: string;
  readonly ahora?: Date;
}): Promise<ResultadoWebhookEmail> {
  const ahora = args.ahora ?? new Date();
  for (const db of basesCandidatas()) {
    const resultado = await procesarEn(db, { ...args, ahora });
    if (resultado) return resultado;
  }
  return { tipo: "ignorado" };
}
