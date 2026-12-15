-- P10-112: Habilitar RLS en drizzle.__drizzle_migrations por defensa en profundidad.
-- Sin políticas para anon/authenticated; el owner (postgres) mantiene acceso para migraciones.
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    ALTER TABLE drizzle.__drizzle_migrations ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;
