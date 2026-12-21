SET lock_timeout = '3s';
ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "trial_extendido_en" timestamp;
RESET lock_timeout;
