-- P10-118: persiste el estado archivado de productos por comercio en PostgreSQL.
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "archivado" boolean NOT NULL DEFAULT false;
