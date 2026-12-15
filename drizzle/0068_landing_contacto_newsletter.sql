-- Contacto y Newsletter de la landing page (reemplazo propio de Formspree).
CREATE TABLE IF NOT EXISTS "landing_contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "nombre" varchar(120) NOT NULL,
  "email" varchar(320) NOT NULL,
  "mensaje" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "newsletter_subscriptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" varchar(320) NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "newsletter_subscriptions_email_unique" UNIQUE("email")
);
