-- Migração versionada da Central de Administração do PostgreSQL do WhatsBot.
-- Reflete exatamente as estruturas já validadas em public:
--   - public.whatsbot_schema_migrations
--   - public.db_admin_audit_logs
--   - public.db_backup_records
-- Idempotente: segura para execução em bancos novos ou já sincronizados via baseline.

CREATE TABLE IF NOT EXISTS public.whatsbot_schema_migrations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  migration_name TEXT NOT NULL UNIQUE,
  checksum_sha256 CHAR(64) NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_by TEXT NOT NULL,
  execution_ms INTEGER NOT NULL,
  CONSTRAINT whatsbot_schema_migrations_exec_ms_check CHECK (execution_ms >= 0)
);

CREATE TABLE IF NOT EXISTS public.db_admin_audit_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  action TEXT NOT NULL,
  actor_uid TEXT,
  actor_email TEXT,
  actor_role TEXT,
  status TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  execution_id TEXT NOT NULL,
  target TEXT,
  summary TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT db_admin_audit_logs_status_check CHECK (status IN ('success', 'warning', 'error', 'blocked')),
  CONSTRAINT db_admin_audit_logs_duration_check CHECK (duration_ms >= 0)
);

CREATE INDEX IF NOT EXISTS db_admin_audit_logs_project_created_idx
  ON public.db_admin_audit_logs USING btree (project_id, created_at DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS public.db_backup_records (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  backup_ref TEXT NOT NULL,
  backup_type TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'confirmed',
  instance_name TEXT NOT NULL,
  related_migration TEXT,
  recovery_strategy TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by TEXT NOT NULL,
  backup_timestamp TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT db_backup_records_type_check CHECK (backup_type IN ('automated', 'manual', 'pitr'))
);

CREATE INDEX IF NOT EXISTS db_backup_records_project_created_idx
  ON public.db_backup_records USING btree (project_id, created_at DESC NULLS LAST);
