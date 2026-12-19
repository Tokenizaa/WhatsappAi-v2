-- Adiciona rastreabilidade honesta de verificação real de backups via Cloud SQL Admin API.
-- Diferencia registros apenas declarados pelo operador de backups efetivamente verificados na API.

ALTER TABLE public.db_backup_records
  ADD COLUMN IF NOT EXISTS verification_source TEXT NOT NULL DEFAULT 'operator_declared',
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cloudsql_backup_status TEXT;

ALTER TABLE public.db_backup_records
  ALTER COLUMN status SET DEFAULT 'declared_unverified';

UPDATE public.db_backup_records
  SET status = 'declared_unverified'
  WHERE status = 'confirmed' AND verified_at IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'db_backup_records_status_check'
      AND conrelid = 'public.db_backup_records'::regclass
  ) THEN
    ALTER TABLE public.db_backup_records
      ADD CONSTRAINT db_backup_records_status_check
      CHECK (status IN ('declared_unverified', 'api_verified', 'api_not_found', 'api_failed', 'confirmed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'db_backup_records_verification_source_check'
      AND conrelid = 'public.db_backup_records'::regclass
  ) THEN
    ALTER TABLE public.db_backup_records
      ADD CONSTRAINT db_backup_records_verification_source_check
      CHECK (verification_source IN ('operator_declared', 'cloudsql_api'));
  END IF;
END $$;
