-- ADR-0141 (Ticket 09): conversaciones y mensajes multi-turno del Asistente IA
-- aislados por tenant_id y user_id, con retención de 30 días.

CREATE TABLE IF NOT EXISTS "ai_conversations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "user_id" text NOT NULL,
  "titulo" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_conversations_tenant_user_updated_idx"
  ON "ai_conversations" ("tenant_id", "user_id", "updated_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_conversations_updated_at_idx"
  ON "ai_conversations" ("updated_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "conversation_id" uuid NOT NULL,
  "tenant_id" uuid NOT NULL,
  "rol" text NOT NULL,
  "contenido" text NOT NULL,
  "herramienta" text,
  "cifras" jsonb,
  "reporte" jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "ai_messages_rol_check" CHECK ("rol" IN ('usuario', 'asistente')),
  CONSTRAINT "ai_messages_conversation_id_ai_conversations_id_fk"
    FOREIGN KEY ("conversation_id") REFERENCES "public"."ai_conversations"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_messages_conversation_created_idx"
  ON "ai_messages" ("conversation_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_messages_tenant_idx"
  ON "ai_messages" ("tenant_id");
--> statement-breakpoint
ALTER TABLE "ai_conversations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_messages" ENABLE ROW LEVEL SECURITY;
