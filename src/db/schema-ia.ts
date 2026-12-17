import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const ROLES_MENSAJE_IA = ["usuario", "asistente"] as const;
export type RolMensajeIA = (typeof ROLES_MENSAJE_IA)[number];

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id").notNull(),
    userId: text("user_id").notNull(),
    titulo: text("titulo").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("ai_conversations_tenant_user_updated_idx").on(t.tenantId, t.userId, t.updatedAt),
    index("ai_conversations_updated_at_idx").on(t.updatedAt),
  ],
);

export const aiMessages = pgTable(
  "ai_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    tenantId: uuid("tenant_id").notNull(),
    rol: text("rol").$type<RolMensajeIA>().notNull(),
    contenido: text("contenido").notNull(),
    herramienta: text("herramienta"),
    cifras: jsonb("cifras"),
    reporte: jsonb("reporte"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ai_messages_conversation_created_idx").on(t.conversationId, t.createdAt),
    index("ai_messages_tenant_idx").on(t.tenantId),
  ],
);
