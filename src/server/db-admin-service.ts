import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { Pool } from 'pg';
import { isTable } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { pool } from '../db/index.ts';
import * as schema from '../db/schema.ts';
import {
  buildConnectionSummary,
  buildDbAlerts,
  compareSchemaExpectations,
  csvEscapeCell,
  extractSqlImpact,
  sha256Hex,
  selectPendingMigrationPrefix,
  validateMigrationLedger,
  validateReadOnlySql,
  verifyBackupReferenceAgainstList,
  type ActualColumnRow,
  type AppliedMigrationRow,
  type CloudSqlBackupRun,
  type DiagnosticIssue,
  type ExpectedColumnSpec,
  type LocalMigrationFile,
} from './db-admin-core.ts';

const ROOT_DIR = path.resolve(process.cwd());
const MIGRATIONS_DIR = path.resolve(ROOT_DIR, 'drizzle');
const MIGRATIONS_TABLE = 'public.whatsbot_schema_migrations';
const PROJECT_ID = 'whatsbot';
const LOCK_NAMESPACE = 731942;
const LOCK_ID = 1;

export interface AuditActor {
  uid: string;
  email: string;
  role: string;
}

export interface AuditWriteInput {
  action: string;
  actor?: AuditActor;
  status: 'success' | 'warning' | 'error' | 'blocked';
  durationMs: number;
  executionId?: string;
  target?: string;
  summary: string;
  details?: Record<string, unknown>;
}

function getExpectedColumnsFromDrizzle(): ExpectedColumnSpec[] {
  const expected: ExpectedColumnSpec[] = [];
  for (const exported of Object.values(schema)) {
    if (!isTable(exported)) continue;
    const cfg = getTableConfig(exported);
    for (const col of cfg.columns) {
      expected.push({
        tableName: cfg.name,
        columnName: col.name,
        dataType: col.getSQLType(),
        notNull: col.notNull,
      });
    }
  }
  return expected;
}

export async function recordDbAudit(input: AuditWriteInput): Promise<void> {
  const id = `dba-${crypto.randomUUID()}`;
  const executionId = input.executionId || `exec-${crypto.randomUUID()}`;
  try {
    await pool.query(
      `INSERT INTO public.db_admin_audit_logs
        (id, project_id, action, actor_uid, actor_email, actor_role, status, duration_ms, execution_id, target, summary, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
      [
        id,
        PROJECT_ID,
        input.action.slice(0, 80),
        input.actor?.uid || null,
        input.actor?.email || null,
        input.actor?.role || null,
        input.status,
        Math.max(0, Math.round(input.durationMs || 0)),
        executionId.slice(0, 120),
        input.target ? input.target.slice(0, 200) : null,
        input.summary.slice(0, 1000),
        JSON.stringify(input.details || {}),
      ],
    );
  } catch (err) {
    // Do not mask primary errors when audit table is unavailable
    console.warn(
      '[DbAdmin] Failed to persist audit log:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function loadLocalMigrations(): Promise<LocalMigrationFile[]> {
  let entries;
  try {
    entries = await fs.readdir(MIGRATIONS_DIR, { withFileTypes: true });
  } catch (err: any) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }

  const names = entries
    .filter((entry) => entry.isFile() && /^\d{4,}_[a-z0-9][a-z0-9_-]*\.sql$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  const migrations: LocalMigrationFile[] = [];
  for (const name of names) {
    const resolved = path.resolve(MIGRATIONS_DIR, name);
    if (!resolved.startsWith(MIGRATIONS_DIR + path.sep)) {
      throw new Error(`Caminho de migração inválido: ${name}`);
    }
    const sqlContent = await fs.readFile(resolved, 'utf8');
    const version = name.split('_', 1)[0];
    migrations.push({
      name,
      version,
      sql: sqlContent,
      checksum: sha256Hex(sqlContent),
      impact: extractSqlImpact(sqlContent),
    });
  }
  return migrations;
}

async function readAppliedMigrations(): Promise<{
  tableExists: boolean;
  rows: AppliedMigrationRow[];
}> {
  const reg = await pool.query('SELECT to_regclass($1) AS name', [MIGRATIONS_TABLE]);
  if (!reg.rows[0]?.name) {
    return { tableExists: false, rows: [] };
  }
  const q = await pool.query(
    `SELECT migration_name, checksum_sha256, applied_at, applied_by, execution_ms
     FROM ${MIGRATIONS_TABLE}
     ORDER BY migration_name`,
  );
  return { tableExists: true, rows: q.rows as AppliedMigrationRow[] };
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/(password|token|secret|key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 800);
}

function createMigrationPoolFromEnv(): Pool | null {
  const host = process.env['SQL_MIGRATION_HOST'] || process.env['SQL_HOST'];
  const database = process.env['SQL_DB_NAME'];
  const user = process.env['SQL_MIGRATION_USER'];
  const password = process.env['SQL_MIGRATION_PASSWORD'];

  if (!host || !database || !user || !password) return null;

  const isSocket = host.startsWith('/');
  const ssl =
    !isSocket && process.env['SQL_MIGRATION_SSL'] === 'true'
      ? { rejectUnauthorized: true }
      : false;

  return new Pool({
    host,
    port: Number(process.env['SQL_MIGRATION_PORT'] || process.env['SQL_PORT'] || 5432),
    database,
    user,
    password,
    ssl,
    max: 1,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 5000,
    application_name: 'whatsbot-admin-migrations',
  });
}

async function fetchCloudSqlLiveBackups(): Promise<{
  apiStatus: 'unavailable' | 'external_iam_required' | 'connected';
  apiMessage: string;
  liveBackups: CloudSqlBackupRun[];
}> {
  const conn = buildConnectionSummary(process.env);
  if (!process.env['K_SERVICE']) {
    return {
      apiStatus: 'external_iam_required',
      apiMessage:
        'A verificação automática via Cloud SQL Admin API requer execução no Cloud Run com metadados GCP e permissão IAM roles/cloudsql.viewer (cloudsql.backupRuns.list) na Service Account. Neste ambiente, backups manuais são gravados como declarados (não verificados automaticamente).',
      liveBackups: [],
    };
  }

  try {
    const tokenRes = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(1500),
      },
    );
    if (!tokenRes.ok) {
      return {
        apiStatus: 'unavailable',
        apiMessage: `Servidor de metadados GCP respondeu HTTP ${tokenRes.status}; não foi possível consultar backups reais da Cloud SQL Admin API.`,
        liveBackups: [],
      };
    }
    const { access_token } = (await tokenRes.json()) as { access_token?: string };
    if (!access_token) {
      return {
        apiStatus: 'unavailable',
        apiMessage: 'Token de acesso GCP não retornado pelo servidor de metadados.',
        liveBackups: [],
      };
    }
    const url = `https://sqladmin.googleapis.com/v1/projects/${encodeURIComponent(conn.gcpProject)}/instances/${encodeURIComponent(conn.cloudSqlInstance)}/backupRuns?maxResults=25`;
    const apiRes = await fetch(url, {
      headers: { Authorization: `Bearer ${access_token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (apiRes.ok) {
      const data = (await apiRes.json()) as { items?: any[] };
      const liveBackups: CloudSqlBackupRun[] = (data.items || []).map((item) => ({
        id: String(item.id || ''),
        status: String(item.status || ''),
        type: String(item.type || ''),
        instance: item.instance ? String(item.instance) : conn.cloudSqlInstance,
        startTime: item.startTime || item.windowStartTime || null,
        endTime: item.endTime || null,
        description: item.description || '',
        location: item.location || conn.gcpRegion,
      }));
      return {
        apiStatus: 'connected',
        apiMessage: `${liveBackups.length} backup(s) consultado(s) diretamente da Cloud SQL Admin API.`,
        liveBackups,
      };
    }
    if (apiRes.status === 403) {
      return {
        apiStatus: 'external_iam_required',
        apiMessage: `Acesso negado (HTTP 403) à Cloud SQL Admin API para ${conn.gcpProject}/${conn.cloudSqlInstance}. Conceda roles/cloudsql.viewer (cloudsql.backupRuns.list) à Service Account do Cloud Run.`,
        liveBackups: [],
      };
    }
    return {
      apiStatus: 'unavailable',
      apiMessage: `Cloud SQL Admin API respondeu HTTP ${apiRes.status} (instância não acessível com o escopo atual).`,
      liveBackups: [],
    };
  } catch (err) {
    return {
      apiStatus: 'unavailable',
      apiMessage: `Falha ao contactar a Cloud SQL Admin API: ${sanitizeErrorMessage(err)}`,
      liveBackups: [],
    };
  }
}

export async function getDbOverview() {
  const startedAt = Date.now();
  const conn = buildConnectionSummary(process.env);
  const localMigrations = await loadLocalMigrations();

  try {
    const pingStart = Date.now();
    await pool.query('SELECT 1');
    const latencyMs = Date.now() - pingStart;

    const meta = await pool.query(`
      SELECT
        current_database() AS database_name,
        current_user AS current_user,
        current_schema() AS current_schema,
        version() AS pg_version,
        pg_database_size(current_database())::bigint AS db_size_bytes,
        (SELECT count(*)::int FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema') AS schema_count,
        (SELECT count(*)::int FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS table_count,
        (SELECT count(*)::int FROM pg_extension) AS extension_count,
        (SELECT setting::int FROM pg_settings WHERE name = 'max_connections') AS max_connections,
        (SELECT setting FROM pg_settings WHERE name = 'ssl') AS ssl_enabled,
        (SELECT count(*)::int FROM pg_stat_activity) AS total_connections,
        (SELECT count(*)::int FROM pg_stat_activity WHERE state = 'active') AS active_connections,
        (SELECT count(*)::int FROM pg_stat_activity WHERE state = 'idle') AS idle_connections,
        has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_public,
        has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_in_db
    `);

    const rowCountsQ = await pool.query(`
      SELECT
        COALESCE(SUM(
          (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint
        ), 0)::bigint AS total_rows
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `);

    const colsQ = await pool.query(
      `SELECT table_name, column_name, data_type, udt_name, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public'
       ORDER BY table_name, ordinal_position`,
    );
    const schemaComparison = compareSchemaExpectations(
      getExpectedColumnsFromDrizzle(),
      colsQ.rows as ActualColumnRow[],
    );

    const applied = await readAppliedMigrations();
    const ledger = validateMigrationLedger(localMigrations, applied.rows);

    let lastAuditErrors = 0;
    let lastCheckedAt: string | null = null;
    let auditTableExists = true;
    let auditLoadError: string | null = null;
    try {
      const auditQ = await pool.query(`
        SELECT
          (SELECT MAX(created_at) FROM public.db_admin_audit_logs WHERE project_id = $1 AND action IN ('diagnostics.run', 'overview.checked')) AS last_checked_at,
          (SELECT count(*)::int FROM public.db_admin_audit_logs WHERE project_id = $1 AND status = 'error' AND created_at > NOW() - INTERVAL '24 hours') AS recent_errors
      `, [PROJECT_ID]);
      lastCheckedAt = auditQ.rows[0]?.last_checked_at || null;
      lastAuditErrors = Number(auditQ.rows[0]?.recent_errors || 0);
    } catch (auditErr: any) {
      auditTableExists = auditErr?.code !== '42P01';
      auditLoadError = sanitizeErrorMessage(auditErr);
      console.warn('[DbAdmin] Failed to query db_admin_audit_logs in overview:', auditLoadError);
    }

    const row = meta.rows[0];
    const lastApplied =
      applied.rows.length > 0 ? applied.rows[applied.rows.length - 1] : null;

    const alerts = buildDbAlerts({
      connected: true,
      pendingMigrations: ledger.pending.length,
      checksumMismatches: ledger.mismatches.length,
      canCreateInPublic: Boolean(row.can_create_in_public),
      migrationCredentialsConfigured: conn.migrationCredentialsConfigured,
      totalConnections: Number(row.total_connections || 0),
      maxConnections: Number(row.max_connections || 50),
      missingTablesCount: schemaComparison.missingTables.length,
      missingColumnsCount: schemaComparison.missingColumns.length,
      hasRecentConnectionErrors: lastAuditErrors > 0,
    });

    const schemaStatus =
      schemaComparison.missingTables.length > 0 || ledger.mismatches.length > 0
        ? 'divergente'
        : schemaComparison.missingColumns.length > 0 || ledger.pending.length > 0
          ? 'atencao'
          : 'integro';

    const status =
      ledger.mismatches.length > 0 || schemaComparison.missingTables.length > 0
        ? 'degradado'
        : 'conectado';

    return {
      status,
      connected: true,
      latencyMs,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      connection: {
        ...conn,
        connectedUser: row.current_user,
        connectedDatabase: row.database_name,
        connectedSchema: row.current_schema,
        sslEnabled: row.ssl_enabled === 'on',
      },
      server: {
        version: row.pg_version,
        databaseSizeBytes: Number(row.db_size_bytes || 0),
        schemaCount: Number(row.schema_count || 0),
        tableCount: Number(row.table_count || 0),
        totalRows: Number(rowCountsQ.rows[0]?.total_rows || 0),
        extensionCount: Number(row.extension_count || 0),
      },
      pool: {
        appPoolTotal: pool.totalCount,
        appPoolIdle: pool.idleCount,
        appPoolWaiting: pool.waitingCount,
        appPoolMax: 10,
        pgMaxConnections: Number(row.max_connections || 0),
        pgTotalConnections: Number(row.total_connections || 0),
        pgActiveConnections: Number(row.active_connections || 0),
        pgIdleConnections: Number(row.idle_connections || 0),
      },
      migrations: {
        ledgerTableExists: applied.tableExists,
        totalLocal: localMigrations.length,
        totalApplied: applied.rows.length,
        pendingCount: ledger.pending.length,
        checksumMismatchCount: ledger.mismatches.length,
        lastAppliedName: lastApplied?.migration_name || null,
        lastAppliedAt: lastApplied?.applied_at || null,
      },
      schemaIntegrity: {
        status: schemaStatus,
        missingTablesCount: schemaComparison.missingTables.length,
        missingColumnsCount: schemaComparison.missingColumns.length,
        typeMismatchesCount: schemaComparison.typeMismatches.length,
        extraTablesCount: schemaComparison.extraTables.length,
      },
      permissions: {
        canCreateInPublic: Boolean(row.can_create_in_public),
        canCreateInDb: Boolean(row.can_create_in_db),
        migrationCredentialsConfigured: conn.migrationCredentialsConfigured,
      },
      lastCheckedAt,
      auditTableExists,
      auditLoadError,
      alerts,
    };
  } catch (err) {
    const message = sanitizeErrorMessage(err);
    const isAuth = /password authentication failed|28P01|28000/i.test(message);
    const isPerm = /permission denied|42501/i.test(message);
    return {
      status: isAuth ? 'erro' : isPerm ? 'sem_permissao' : 'desconectado',
      connected: false,
      error: message,
      latencyMs: null,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      connection: conn,
      server: null,
      pool: {
        appPoolTotal: pool.totalCount,
        appPoolIdle: pool.idleCount,
        appPoolWaiting: pool.waitingCount,
        appPoolMax: 10,
        pgMaxConnections: 0,
        pgTotalConnections: 0,
        pgActiveConnections: 0,
        pgIdleConnections: 0,
      },
      migrations: {
        ledgerTableExists: false,
        totalLocal: localMigrations.length,
        totalApplied: 0,
        pendingCount: localMigrations.length,
        checksumMismatchCount: 0,
        lastAppliedName: null,
        lastAppliedAt: null,
      },
      schemaIntegrity: {
        status: 'indisponivel',
        missingTablesCount: 0,
        missingColumnsCount: 0,
        typeMismatchesCount: 0,
        extraTablesCount: 0,
      },
      permissions: {
        canCreateInPublic: false,
        canCreateInDb: false,
        migrationCredentialsConfigured: conn.migrationCredentialsConfigured,
      },
      lastCheckedAt: null,
      alerts: buildDbAlerts({
        connected: false,
        pendingMigrations: localMigrations.length,
        checksumMismatches: 0,
        canCreateInPublic: false,
        migrationCredentialsConfigured: conn.migrationCredentialsConfigured,
        totalConnections: 0,
        maxConnections: 0,
        missingTablesCount: 0,
        missingColumnsCount: 0,
        hasRecentConnectionErrors: true,
      }),
    };
  }
}

export async function runFullDiagnostics(actor?: AuditActor) {
  const startedAt = Date.now();
  const executionId = `diag-${crypto.randomUUID()}`;
  const issues: DiagnosticIssue[] = [];
  const checks: Array<{ name: string; status: 'ok' | 'warning' | 'error'; detail: string; durationMs: number }> = [];
  const conn = buildConnectionSummary(process.env);

  try {
    // 1. Connectivity
    const t1 = Date.now();
    await pool.query('SELECT 1 AS ok');
    checks.push({
      name: 'Conectividade e autenticação PostgreSQL',
      status: 'ok',
      detail: `Conexão ativa via ${conn.hostLabel} (${conn.database}).`,
      durationMs: Date.now() - t1,
    });

    // 2. Permissions & Roles
    const t2 = Date.now();
    const permQ = await pool.query(`
      SELECT
        current_user AS user_name,
        has_database_privilege(current_user, current_database(), 'CONNECT') AS can_connect,
        has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_db,
        has_schema_privilege(current_user, 'public', 'USAGE') AS can_usage_public,
        has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public,
        (SELECT bool_or(m.rolname = 'pg_monitor') FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.member JOIN pg_roles m ON m.oid = am.roleid WHERE r.rolname = current_user) AS has_pg_monitor,
        (SELECT bool_or(m.rolname = 'pg_read_all_data') FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.member JOIN pg_roles m ON m.oid = am.roleid WHERE r.rolname = current_user) AS has_read_all,
        (SELECT bool_or(m.rolname = 'pg_write_all_data') FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.member JOIN pg_roles m ON m.oid = am.roleid WHERE r.rolname = current_user) AS has_write_all
    `);
    const p = permQ.rows[0];
    checks.push({
      name: 'Permissões da identidade de runtime',
      status: p.can_usage_public ? 'ok' : 'error',
      detail: `Usuário ${p.user_name}: USAGE=${p.can_usage_public}, CREATE=${p.can_create_public}, pg_monitor=${Boolean(p.has_pg_monitor)}.`,
      durationMs: Date.now() - t2,
    });

    if (!p.can_create_public && !conn.migrationCredentialsConfigured) {
      issues.push({
        id: 'perm-migration-identity-missing',
        severity: 'info',
        category: 'permissions',
        title: 'Credenciais dedicadas de migração não configuradas neste ambiente',
        evidence: `SQL_USER="${p.user_name}" não possui CREATE em public (menor privilégio correto), e SQL_MIGRATION_USER/SQL_MIGRATION_PASSWORD não estão definidos no runtime.`,
        impact: 'Operações de leitura, escrita, diagnóstico e inspeção funcionam normalmente, mas aplicar novas DDL pela interface exige configurar a identidade de migração.',
        probableCause: 'Separação intencional entre runtime e migração (boas práticas Cloud SQL).',
        recommendedFix: 'Mantenha SQL_USER restrito e configure SQL_MIGRATION_USER / SQL_MIGRATION_PASSWORD no Secret Manager apenas para o serviço/pipeline autorizado a migrar.',
        autoFixable: false,
      });
    }

    // 3. Structural Schema Check (Drizzle vs information_schema)
    const t3 = Date.now();
    const colsQ = await pool.query(`
      SELECT table_name, column_name, data_type, udt_name, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_name, ordinal_position
    `);
    const expected = getExpectedColumnsFromDrizzle();
    const comparison = compareSchemaExpectations(expected, colsQ.rows as ActualColumnRow[]);
    issues.push(...comparison.issues);

    checks.push({
      name: 'Consistência do schema (Drizzle vs PostgreSQL)',
      status:
        comparison.missingTables.length > 0
          ? 'error'
          : comparison.missingColumns.length > 0 || comparison.typeMismatches.length > 0
            ? 'warning'
            : 'ok',
      detail: `Ausentes: ${comparison.missingTables.length} tabelas, ${comparison.missingColumns.length} colunas. Tipos divergentes: ${comparison.typeMismatches.length}. Extras: ${comparison.extraTables.length}.`,
      durationMs: Date.now() - t3,
    });

    // 4. Indexes, Foreign Keys & Constraints
    const t4 = Date.now();
    const fkQ = await pool.query(`
      SELECT
        (SELECT count(*)::int FROM pg_indexes WHERE schemaname = 'public') AS index_count,
        (SELECT count(*)::int FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT i.indisvalid) AS invalid_indexes,
        (SELECT count(*)::int FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public' AND c.contype = 'f') AS fk_count,
        (SELECT count(*)::int FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public' AND NOT c.convalidated) AS unvalidated_constraints
    `);
    const fk = fkQ.rows[0];
    if (Number(fk.invalid_indexes) > 0) {
      issues.push({
        id: 'integrity-invalid-indexes',
        severity: 'high',
        category: 'integrity',
        title: `${fk.invalid_indexes} índice(s) inválido(s) detectado(s)`,
        evidence: `pg_index.indisvalid = false em ${fk.invalid_indexes} índice(s) do schema public.`,
        impact: 'Consultas podem ignorar esses índices e degradar performance.',
        probableCause: 'Falha anterior em CREATE INDEX CONCURRENTLY.',
        recommendedFix: 'Inspecione pg_index e recrie o índice com migração corretiva.',
        autoFixable: false,
      });
    }
    if (Number(fk.unvalidated_constraints) > 0) {
      issues.push({
        id: 'integrity-unvalidated-constraints',
        severity: 'medium',
        category: 'integrity',
        title: `${fk.unvalidated_constraints} constraint(s) não validada(s)`,
        evidence: `pg_constraint.convalidated = false em ${fk.unvalidated_constraints} registro(s).`,
        impact: 'A integridade referencial pode não estar totalmente garantida.',
        probableCause: 'Constraint adicionada com NOT VALID.',
        recommendedFix: 'Execute VALIDATE CONSTRAINT após revisar dados existentes.',
        autoFixable: false,
      });
    }
    checks.push({
      name: 'Índices, constraints e foreign keys',
      status: Number(fk.invalid_indexes) > 0 ? 'error' : Number(fk.unvalidated_constraints) > 0 ? 'warning' : 'ok',
      detail: `${fk.index_count} índices (${fk.invalid_indexes} inválidos), ${fk.fk_count} foreign keys, ${fk.unvalidated_constraints} constraints pendentes.`,
      durationMs: Date.now() - t4,
    });

    // 5. Migrations Ledger & Checksums
    const t5 = Date.now();
    const localMigrations = await loadLocalMigrations();
    const applied = await readAppliedMigrations();
    if (!applied.tableExists) {
      issues.push({
        id: 'migrations-ledger-missing',
        severity: 'high',
        category: 'migrations',
        title: 'Tabela de controle whatsbot_schema_migrations ausente',
        evidence: 'to_regclass(\'public.whatsbot_schema_migrations\') retornou NULL.',
        impact: 'O histórico oficial de migrações e checksums não pode ser validado.',
        probableCause: 'O schema de governança ainda não foi sincronizado.',
        recommendedFix: 'Aplique a definição de whatsbot_schema_migrations via Drizzle/migração e registre a baseline verificada.',
        autoFixable: false,
      });
    }
    const ledger = validateMigrationLedger(localMigrations, applied.rows);
    for (const err of ledger.errors) {
      issues.push({
        id: `migration-${err.code}-${err.migrationName}`,
        severity: err.code === 'CHECKSUM_MISMATCH' || err.code === 'MISSING_LOCAL_FILE' ? 'critical' : 'high',
        category: 'migrations',
        title: err.code === 'CHECKSUM_MISMATCH' ? `Checksum divergente: ${err.migrationName}` : `Inconsistência de migração: ${err.migrationName}`,
        evidence: err.message,
        impact: 'A sequência de evolução do banco perdeu rastreabilidade ou imutabilidade.',
        probableCause: err.code === 'CHECKSUM_MISMATCH' ? 'Arquivo SQL alterado após ter sido aplicado.' : 'Histórico divergente entre repositório e banco.',
        recommendedFix: 'Restaure o arquivo original ou crie uma nova migração corretiva; nunca edite migrações aplicadas.',
        autoFixable: false,
      });
    }
    if (ledger.pending.length > 0 && applied.tableExists) {
      issues.push({
        id: 'migrations-pending',
        severity: 'medium',
        category: 'migrations',
        title: `${ledger.pending.length} migração(ões) pendente(s)`,
        evidence: ledger.pending.map((m) => m.name).join(', '),
        impact: 'O banco pode estar atrás do código mais recente.',
        probableCause: 'Arquivos SQL adicionados no repositório ainda não aplicados.',
        recommendedFix: 'Abra a aba Migrações, revise o plano e SQL, confirme o backup e execute a aplicação controlada.',
        autoFixable: false,
      });
    }
    checks.push({
      name: 'Histórico e checksums de migrações',
      status: !ledger.valid ? 'error' : !applied.tableExists || ledger.pending.length > 0 ? 'warning' : 'ok',
      detail: `Local: ${localMigrations.length}, Aplicadas: ${applied.rows.length}, Pendentes: ${ledger.pending.length}, Divergências: ${ledger.mismatches.length}.`,
      durationMs: Date.now() - t5,
    });

    // 6. Recent Connection Errors from system_logs / audit logs
    const t6 = Date.now();
    const recentLogsQ = await pool.query(`
      SELECT id, module, message, timestamp
      FROM public.system_logs
      WHERE level = 'error' AND (module ILIKE '%db%' OR module ILIKE '%sql%' OR message ILIKE '%relation%' OR message ILIKE '%database%')
      ORDER BY timestamp DESC
      LIMIT 10
    `);
    if (recentLogsQ.rows.length > 0) {
      issues.push({
        id: 'logs-recent-db-errors',
        severity: 'medium',
        category: 'logs',
        title: `${recentLogsQ.rows.length} erro(s) recente(s) relacionado(s) a banco em system_logs`,
        evidence: recentLogsQ.rows.slice(0, 3).map((r) => `${r.module}: ${String(r.message).slice(0, 120)}`).join(' | '),
        impact: 'Indica falhas passadas ou recorrentes em consultas/conexões.',
        probableCause: 'Consultas a tabelas/colunas ausentes, timeouts ou reconexões.',
        recommendedFix: 'Revise os registros em Registros e confirme se o problema persiste após as correções de schema.',
        autoFixable: false,
      });
    }
    checks.push({
      name: 'Erros recentes de banco e conexão',
      status: recentLogsQ.rows.length > 0 ? 'warning' : 'ok',
      detail: `${recentLogsQ.rows.length} ocorrência(s) encontrada(s) em system_logs.`,
      durationMs: Date.now() - t6,
    });

    // 7. Pool utilization
    const poolQ = await pool.query(`
      SELECT
        (SELECT setting::int FROM pg_settings WHERE name = 'max_connections') AS max_conn,
        (SELECT count(*)::int FROM pg_stat_activity) AS cur_conn
    `);
    const maxConn = Number(poolQ.rows[0]?.max_conn || 50);
    const curConn = Number(poolQ.rows[0]?.cur_conn || 0);
    const usagePct = Math.round((curConn / Math.max(1, maxConn)) * 100);
    if (usagePct >= 80) {
      issues.push({
        id: 'pool-high-utilization',
        severity: usagePct >= 92 ? 'critical' : 'high',
        category: 'pool',
        title: `Saturação de conexões (${usagePct}%)`,
        evidence: `${curConn} de ${maxConn} conexões em uso na instância Cloud SQL.`,
        impact: 'Novas requisições podem sofrer timeout ou falha de conexão.',
        probableCause: 'Muitas réplicas simultâneas, conexões ociosas ou vazamento de pool.',
        recommendedFix: 'Revise max do Pool, idleTimeoutMillis e avalie PgBouncer / tier maior.',
        autoFixable: false,
      });
    }

    const durationMs = Date.now() - startedAt;
    const hasCritical = issues.some((i) => i.severity === 'critical');
    const hasHigh = issues.some((i) => i.severity === 'high');
    const status = hasCritical ? 'error' : hasHigh ? 'warning' : 'success';

    await recordDbAudit({
      action: 'diagnostics.run',
      actor,
      status,
      durationMs,
      executionId,
      target: conn.database,
      summary: `Diagnóstico concluído: ${issues.length} achado(s) (${issues.filter((i) => i.severity === 'critical').length} crítico(s), ${issues.filter((i) => i.severity === 'high').length} alto(s)).`,
      details: {
        checksCount: checks.length,
        issuesCount: issues.length,
        missingTables: comparison.missingTables,
        missingColumns: comparison.missingColumns.map((c) => `${c.tableName}.${c.columnName}`),
        pendingMigrations: ledger.pending.map((m) => m.name),
      },
    });

    return {
      executionId,
      ranAt: new Date().toISOString(),
      durationMs,
      overallStatus: hasCritical ? 'critico' : hasHigh ? 'atencao' : 'saudavel',
      checks,
      issues,
      schemaDiff: {
        missingTables: comparison.missingTables,
        missingColumns: comparison.missingColumns,
        typeMismatches: comparison.typeMismatches,
        extraTables: comparison.extraTables,
      },
      migrations: {
        ledgerTableExists: applied.tableExists,
        pendingCount: ledger.pending.length,
        mismatchCount: ledger.mismatches.length,
      },
      recentErrors: recentLogsQ.rows,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message = sanitizeErrorMessage(err);
    await recordDbAudit({
      action: 'diagnostics.run',
      actor,
      status: 'error',
      durationMs,
      executionId,
      target: conn.database,
      summary: `Diagnóstico falhou: ${message}`,
    });
    throw err;
  }
}

export async function getMigrationsOverview() {
  const localMigrations = await loadLocalMigrations();
  const applied = await readAppliedMigrations();
  const ledger = validateMigrationLedger(localMigrations, applied.rows);
  const appliedMap = new Map(applied.rows.map((r) => [r.migration_name, r]));
  const conn = buildConnectionSummary(process.env);

  const items = localMigrations.map((m) => {
    const row = appliedMap.get(m.name);
    const dbChecksum = row ? String(row.checksum_sha256 || '').trim() : null;
    let status: 'applied' | 'pending' | 'checksum_mismatch' = 'pending';
    if (row) {
      status = dbChecksum === m.checksum ? 'applied' : 'checksum_mismatch';
    }
    return {
      name: m.name,
      version: m.version,
      checksum: m.checksum,
      appliedChecksum: dbChecksum,
      status,
      appliedAt: row?.applied_at || null,
      appliedBy: row?.applied_by || null,
      executionMs: row?.execution_ms ?? null,
      impact: m.impact,
      sqlPreview: m.sql,
    };
  });

  // Also check if runtime user has CREATE privilege
  let canCreateInPublic = false;
  try {
    const q = await pool.query(`SELECT has_schema_privilege(current_user, 'public', 'CREATE') AS ok`);
    canCreateInPublic = Boolean(q.rows[0]?.ok);
  } catch {
    canCreateInPublic = false;
  }

  return {
    ledgerTableExists: applied.tableExists,
    valid: ledger.valid,
    errors: ledger.errors,
    totalLocal: localMigrations.length,
    totalApplied: applied.rows.length,
    pendingCount: ledger.pending.length,
    mismatchCount: ledger.mismatches.length,
    hasDestructivePending: ledger.pending.some((m) => m.impact.isDestructive),
    migrationCredentialsConfigured: conn.migrationCredentialsConfigured,
    canApplyViaUi: conn.migrationCredentialsConfigured,
    runtimeCanCreateInPublic: canCreateInPublic,
    items,
  };
}

export async function generateMigrationPlan(actor: AuditActor | undefined, selectedMigrationNames: string[]) {
  const startedAt = Date.now();
  const overview = await getMigrationsOverview();
  const allPendingItems = overview.items.filter((i) => i.status === 'pending');
  const pendingItems = selectPendingMigrationPrefix(allPendingItems, selectedMigrationNames);

  let recordedBackups: any[] = [];
  let recordsLoadError: string | null = null;
  try {
    const backupsQ = await pool.query(
      `SELECT id, backup_ref, backup_type, status, verification_source, verified_at, cloudsql_backup_status, backup_timestamp, related_migration
       FROM public.db_backup_records
       WHERE project_id = $1
       ORDER BY backup_timestamp DESC
       LIMIT 10`,
      [PROJECT_ID],
    );
    recordedBackups = backupsQ.rows;
  } catch (err) {
    recordsLoadError = sanitizeErrorMessage(err);
    console.warn('[DbAdmin] Failed to read db_backup_records in migration plan:', recordsLoadError);
  }

  const cloudSqlBackups = await fetchCloudSqlLiveBackups();

  const plan = {
    generatedAt: new Date().toISOString(),
    valid: overview.valid,
    blockingErrors: overview.errors,
    migrationCredentialsConfigured: overview.migrationCredentialsConfigured,
    pendingCount: pendingItems.length,
    totalPendingCount: allPendingItems.length,
    selectedMigrationNames: pendingItems.map((item) => item.name),
    hasDestructive: pendingItems.some((i) => i.impact.isDestructive),
    hasNonTransactional: pendingItems.some((i) => !i.impact.isTransactional),
    cloudSqlApiStatus: cloudSqlBackups.apiStatus,
    cloudSqlApiMessage: cloudSqlBackups.apiMessage,
    hasRealBackupVerificationAvailable: cloudSqlBackups.apiStatus === 'connected',
    recordsLoadError,
    recentConfirmedBackups: recordedBackups,
    steps: pendingItems.map((item, idx) => ({
      order: idx + 1,
      name: item.name,
      version: item.version,
      checksum: item.checksum,
      riskLevel: item.impact.riskLevel,
      isDestructive: item.impact.isDestructive,
      isTransactional: item.impact.isTransactional,
      tablesAffected: item.impact.tablesAffected,
      columnsAffected: item.impact.columnsAffected,
      indexesAffected: item.impact.indexesAffected,
      constraintsAffected: item.impact.constraintsAffected,
      operations: item.impact.operations,
      riskReasons: item.impact.riskReasons,
      recoveryStrategy: item.impact.recoveryStrategy,
      sql: item.sqlPreview,
    })),
  };

  await recordDbAudit({
    action: 'migrations.plan',
    actor,
    status: overview.valid ? 'success' : 'warning',
    durationMs: Date.now() - startedAt,
    target: 'drizzle/',
    summary: `Plano de migração gerado para ${pendingItems.length} selecionada(s) de ${allPendingItems.length} pendente(s), ${overview.errors.length} erro(s) de validação.`,
  });

  return plan;
}

export async function applyPendingMigrations(params: {
  actor: AuditActor;
  backupConfirmed: boolean;
  backupRef?: string;
  confirmProduction?: boolean;
  confirmDestructive?: boolean;
  selectedMigrationNames: string[];
}) {
  const startedAt = Date.now();
  const executionId = `mig-${crypto.randomUUID()}`;

  const migrationPool = createMigrationPoolFromEnv();
  if (!migrationPool) {
    await recordDbAudit({
      action: 'migrations.apply',
      actor: params.actor,
      status: 'blocked',
      durationMs: Date.now() - startedAt,
      executionId,
      target: MIGRATIONS_TABLE,
      summary: 'Aplicação bloqueada: credenciais dedicadas de migração (SQL_MIGRATION_USER/SQL_MIGRATION_PASSWORD) não configuradas.',
    });
    const err = new Error(
      'Credenciais dedicadas de migração (SQL_MIGRATION_USER e SQL_MIGRATION_PASSWORD) não estão configuradas neste ambiente. O usuário de runtime permanece restrito pelo princípio do menor privilégio.',
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 403;
    err.code = 'MIGRATION_CREDENTIALS_REQUIRED';
    throw err;
  }

  const isProduction =
    process.env['NODE_ENV'] === 'production' ||
    process.env['SQL_MIGRATION_ENV'] === 'production';

  if (isProduction && !params.confirmProduction) {
    const err = new Error('Em produção, confirme explicitamente a execução de migrações.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  if (!params.backupConfirmed || !params.backupRef?.trim()) {
    const err = new Error(
      'Confirme o backup do Cloud SQL e informe a referência do backup verificado antes de aplicar migrações.',
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const localMigrations = await loadLocalMigrations();
  const client = await migrationPool.connect();
  let lockAcquired = false;
  const appliedNow: Array<{ name: string; executionMs: number }> = [];

  try {
    await client.query('SELECT pg_advisory_lock($1, $2)', [LOCK_NAMESPACE, LOCK_ID]);
    lockAcquired = true;

    // Ensure ledger exists using migration user
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        migration_name TEXT NOT NULL UNIQUE,
        checksum_sha256 CHAR(64) NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        applied_by TEXT NOT NULL,
        execution_ms INTEGER NOT NULL CHECK (execution_ms >= 0)
      )
    `);

    const appliedQ = await client.query(
      `SELECT migration_name, checksum_sha256, applied_at, applied_by, execution_ms FROM ${MIGRATIONS_TABLE} ORDER BY migration_name`,
    );
    const ledger = validateMigrationLedger(localMigrations, appliedQ.rows as AppliedMigrationRow[]);
    if (!ledger.valid) {
      const err = new Error(
        `Validação do ledger falhou: ${ledger.errors.map((e) => e.message).join(' ')}`,
      ) as Error & { statusCode?: number };
      err.statusCode = 409;
      throw err;
    }

    if (ledger.pending.length === 0) {
      return {
        executionId,
        status: 'up_to_date',
        applied: [],
        message: 'Banco já está atualizado. Nenhuma migração pendente.',
      };
    }

    const selectedMigrations = selectPendingMigrationPrefix(ledger.pending, params.selectedMigrationNames);
    const hasDestructive = selectedMigrations.some((m) => m.impact.isDestructive);
    if (hasDestructive && !params.confirmDestructive) {
      const err = new Error(
        'Há migrações destrutivas/irreversíveis pendentes. Exige confirmação explícita de risco destrutivo e backup verificado na API do Cloud SQL.',
      ) as Error & { statusCode?: number };
      err.statusCode = 400;
      throw err;
    }

    const conn = buildConnectionSummary(process.env);
    const cloudSqlBackups = await fetchCloudSqlLiveBackups();
    const verification = verifyBackupReferenceAgainstList({
      backupRef: params.backupRef.trim(),
      expectedInstance: conn.cloudSqlInstance,
      apiAvailable: cloudSqlBackups.apiStatus === 'connected',
      liveBackups: cloudSqlBackups.liveBackups,
    });

    if (hasDestructive && !verification.verified) {
      await recordDbAudit({
        action: 'migrations.apply',
        actor: params.actor,
        status: 'blocked',
        durationMs: Date.now() - startedAt,
        executionId,
        target: MIGRATIONS_TABLE,
        summary: `Migração destrutiva bloqueada sem verificação real de backup: ${verification.message}`,
        details: {
          backupRef: params.backupRef.trim(),
          verificationCode: verification.code,
          cloudSqlApiStatus: cloudSqlBackups.apiStatus,
        },
      });
      const err = new Error(
        `Migrações destrutivas exigem backup verificado diretamente na Cloud SQL Admin API. ${verification.message}`,
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 412;
      err.code = 'REAL_BACKUP_VERIFICATION_REQUIRED';
      throw err;
    }

    if (cloudSqlBackups.apiStatus === 'connected' && !verification.verified) {
      await recordDbAudit({
        action: 'migrations.apply',
        actor: params.actor,
        status: 'blocked',
        durationMs: Date.now() - startedAt,
        executionId,
        target: MIGRATIONS_TABLE,
        summary: `Aplicação bloqueada pela validação de backup na API Cloud SQL: ${verification.message}`,
        details: {
          backupRef: params.backupRef.trim(),
          verificationCode: verification.code,
        },
      });
      const err = new Error(verification.message) as Error & { statusCode?: number; code?: string };
      err.statusCode = 400;
      err.code = verification.code;
      throw err;
    }

    const backupVerificationMode = verification.verified
      ? 'cloudsql_api_verified'
      : 'operator_declared_api_unavailable';

    for (const migration of selectedMigrations) {
      const mStart = Date.now();
      if (migration.impact.isTransactional) {
        await client.query('BEGIN');
        try {
          await client.query(migration.sql);
          const execMs = Math.max(0, Date.now() - mStart);
          await client.query(
            `INSERT INTO ${MIGRATIONS_TABLE} (migration_name, checksum_sha256, applied_by, execution_ms) VALUES ($1, $2, $3, $4)`,
            [migration.name, migration.checksum, params.actor.email.slice(0, 120), execMs],
          );
          await client.query('COMMIT');
          appliedNow.push({ name: migration.name, executionMs: execMs });
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw new Error(
            `Falha em ${migration.name}; transação revertida: ${sanitizeErrorMessage(error)}`,
          );
        }
      } else {
        await client.query(migration.sql);
        const execMs = Math.max(0, Date.now() - mStart);
        await client.query(
          `INSERT INTO ${MIGRATIONS_TABLE} (migration_name, checksum_sha256, applied_by, execution_ms) VALUES ($1, $2, $3, $4)`,
          [migration.name, migration.checksum, params.actor.email.slice(0, 120), execMs],
        );
        appliedNow.push({ name: migration.name, executionMs: execMs });
      }
    }

    const durationMs = Date.now() - startedAt;
    await recordDbAudit({
      action: 'migrations.apply',
      actor: params.actor,
      status: verification.verified ? 'success' : 'warning',
      durationMs,
      executionId,
      target: appliedNow.map((a) => a.name).join(', '),
      summary: verification.verified
        ? `${appliedNow.length} migração(ões) aplicada(s) com backup verificado na API Cloud SQL (${params.backupRef.trim()}).`
        : `${appliedNow.length} migração(ões) não destrutiva(s) aplicada(s) com backup declarado pelo operador (${params.backupRef.trim()}); API Cloud SQL indisponível.`,
      details: {
        backupRef: params.backupRef.trim(),
        backupVerificationMode,
        verificationCode: verification.code,
        selectedMigrationNames: selectedMigrations.map((migration) => migration.name),
        applied: appliedNow,
      },
    });

    const postVerification = await runFullDiagnostics(params.actor);
    return {
      executionId,
      status: 'applied',
      backupVerificationMode,
      backupVerification: verification,
      applied: appliedNow,
      postVerification,
    };
  } catch (err) {
    await recordDbAudit({
      action: 'migrations.apply',
      actor: params.actor,
      status: 'error',
      durationMs: Date.now() - startedAt,
      executionId,
      target: MIGRATIONS_TABLE,
      summary: `Erro ao aplicar migrações: ${sanitizeErrorMessage(err)}`,
      details: { appliedBeforeFailure: appliedNow, backupRef: params.backupRef },
    });
    throw err;
  } finally {
    if (lockAcquired) {
      await client.query('SELECT pg_advisory_unlock($1, $2)', [LOCK_NAMESPACE, LOCK_ID]).catch(() => undefined);
    }
    client.release();
    await migrationPool.end().catch(() => undefined);
  }
}

export async function getPermissionsReport(actor?: AuditActor) {
  const startedAt = Date.now();
  const conn = buildConnectionSummary(process.env);

  const roleQ = await pool.query(`
    SELECT
      current_user AS user_name,
      r.rolsuper,
      r.rolcreaterole,
      r.rolcreatedb,
      r.rolbypassrls,
      has_database_privilege(current_user, current_database(), 'CONNECT') AS can_connect,
      has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_db,
      has_schema_privilege(current_user, 'public', 'USAGE') AS can_usage_public,
      has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_public,
      ARRAY(
        SELECT m.rolname
        FROM pg_auth_members am
        JOIN pg_roles m ON m.oid = am.roleid
        WHERE am.member = r.oid
        ORDER BY m.rolname
      ) AS member_of
    FROM pg_roles r
    WHERE r.rolname = current_user
  `);

  const tablesQ = await pool.query(`
    SELECT
      table_name,
      has_table_privilege(current_user, format('%I.%I', table_schema, table_name), 'SELECT') AS can_select,
      has_table_privilege(current_user, format('%I.%I', table_schema, table_name), 'INSERT') AS can_insert,
      has_table_privilege(current_user, format('%I.%I', table_schema, table_name), 'UPDATE') AS can_update,
      has_table_privilege(current_user, format('%I.%I', table_schema, table_name), 'DELETE') AS can_delete
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);

  const role = roleQ.rows[0];
  const allReadable = tablesQ.rows.every((t: any) => t.can_select);
  const allWritable = tablesQ.rows.every((t: any) => t.can_insert && t.can_update && t.can_delete);

  // Safe non-mutating write probe inside a rolled-back transaction
  let writeProbeOk = false;
  let writeProbeDetail = '';
  const probeClient = await pool.connect();
  try {
    await probeClient.query('BEGIN');
    await probeClient.query(
      `INSERT INTO public.db_admin_audit_logs (id, project_id, action, status, duration_ms, execution_id, summary)
       VALUES ($1, $2, 'permissions.probe', 'success', 0, $1, 'Sonda transacional revertida automaticamente')`,
      [`probe-${crypto.randomUUID()}`, PROJECT_ID],
    );
    await probeClient.query('ROLLBACK');
    writeProbeOk = true;
    writeProbeDetail = 'Escrita validada com sucesso em transação revertida (zero dados residuais).';
  } catch (err) {
    await probeClient.query('ROLLBACK').catch(() => undefined);
    writeProbeDetail = sanitizeErrorMessage(err);
  } finally {
    probeClient.release();
  }

  const matrix = [
    {
      capability: 'Leitura de dados (SELECT)',
      granted: allReadable,
      detail: `${tablesQ.rows.filter((t: any) => t.can_select).length}/${tablesQ.rows.length} tabelas em public.`,
      leastPrivilegeNote: 'Necessário para o runtime do WhatsBot.',
    },
    {
      capability: 'Escrita de dados (INSERT/UPDATE/DELETE)',
      granted: allWritable && writeProbeOk,
      detail: writeProbeDetail,
      leastPrivilegeNote: 'Necessário para o runtime do WhatsBot.',
    },
    {
      capability: 'Criação e alteração de schema (DDL / CREATE)',
      granted: Boolean(role.can_create_public),
      detail: role.can_create_public
        ? 'Identidade atual possui CREATE em public (avalie reduzir no runtime).'
        : 'Bloqueado corretamente para o usuário de runtime.',
      leastPrivilegeNote: 'Deve ficar restrito ao usuário dedicado de migração.',
    },
    {
      capability: 'Credenciais dedicadas de migração',
      granted: conn.migrationCredentialsConfigured,
      detail: conn.migrationCredentialsConfigured
        ? `Configurado separadamente (${conn.migrationUser}).`
        : 'SQL_MIGRATION_USER / SQL_MIGRATION_PASSWORD não definidos neste container.',
      leastPrivilegeNote: 'Use Secret Manager para injetar apenas em pipelines/jobs de migração.',
    },
    {
      capability: 'Monitoramento (pg_monitor)',
      granted: (role.member_of || []).includes('pg_monitor'),
      detail: (role.member_of || []).includes('pg_monitor')
        ? 'Permite ler pg_stat_activity e métricas de pool.'
        : 'Sem role pg_monitor; métricas detalhadas limitadas.',
      leastPrivilegeNote: 'Recomendado apenas para observabilidade.',
    },
  ];

  const report = {
    connection: conn,
    role: {
      name: role.user_name,
      isSuperuser: Boolean(role.rolsuper),
      canCreateRole: Boolean(role.rolcreaterole),
      canCreateDb: Boolean(role.rolcreatedb),
      bypassRls: Boolean(role.rolbypassrls),
      memberOf: role.member_of || [],
      canConnect: Boolean(role.can_connect),
      canUsagePublic: Boolean(role.can_usage_public),
      canCreatePublic: Boolean(role.can_create_public),
    },
    poolConfig: {
      max: 10,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 10000,
      totalCount: pool.totalCount,
      idleCount: pool.idleCount,
      waitingCount: pool.waitingCount,
    },
    matrix,
    tableGrants: tablesQ.rows,
    iamGuidance: [
      {
        layer: 'Administração da instância Cloud SQL',
        identity: 'Administrador GCP / CI-CD dedicado',
        permission: 'roles/cloudsql.admin (nunca atribuir ao runtime da aplicação)',
        purpose: 'Criar instância, backups manuais, PITR e gerenciar usuários PostgreSQL.',
      },
      {
        layer: 'Conexão Cloud Run -> Cloud SQL',
        identity: 'Service Account do Cloud Run',
        permission: 'roles/cloudsql.client',
        purpose: 'Permite abrir túnel autenticado via Auth Proxy/Unix Socket sem permissões administrativas.',
      },
      {
        layer: 'Runtime PostgreSQL (WhatsBot)',
        identity: role.user_name,
        permission: 'USAGE em public + SELECT/INSERT/UPDATE/DELETE (sem CREATE/DROP)',
        purpose: 'Operação diária segura sob princípio do menor privilégio.',
      },
      {
        layer: 'Execução de Migrações (DDL)',
        identity: 'whatsbot_migrator (SQL_MIGRATION_USER via Secret Manager)',
        permission: 'CREATE/ALTER em public + ownership do schema de migração',
        purpose: 'Aplicar migrações versionadas com advisory lock e backup confirmado.',
      },
    ],
  };

  if (actor) {
    await recordDbAudit({
      action: 'permissions.checked',
      actor,
      status: 'success',
      durationMs: Date.now() - startedAt,
      target: role.user_name,
      summary: `Permissões diagnosticadas para ${role.user_name} (DDL runtime: ${role.can_create_public ? 'sim' : 'não'}, migração dedicada: ${conn.migrationCredentialsConfigured ? 'sim' : 'não'}).`,
    });
  }

  return report;
}

export async function listExplorerSchema() {
  const schemasQ = await pool.query(`
    SELECT nspname AS schema_name
    FROM pg_namespace
    WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema'
    ORDER BY nspname
  `);

  const tablesQ = await pool.query(`
    SELECT
      t.table_schema,
      t.table_name,
      (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', t.table_schema, t.table_name), false, true, '')))[1]::text::bigint AS row_count,
      pg_total_relation_size(quote_ident(t.table_schema) || '.' || quote_ident(t.table_name))::bigint AS total_bytes,
      pg_relation_size(quote_ident(t.table_schema) || '.' || quote_ident(t.table_name))::bigint AS table_bytes,
      pg_indexes_size(quote_ident(t.table_schema) || '.' || quote_ident(t.table_name))::bigint AS index_bytes
    FROM information_schema.tables t
    WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
    ORDER BY t.table_name
  `);

  const extensionsQ = await pool.query(`SELECT extname, extversion FROM pg_extension ORDER BY extname`);

  return {
    schemas: schemasQ.rows.map((r: any) => r.schema_name),
    extensions: extensionsQ.rows,
    tables: tablesQ.rows.map((t: any) => ({
      schema: t.table_schema,
      name: t.table_name,
      rowCount: Number(t.row_count || 0),
      totalBytes: Number(t.total_bytes || 0),
      tableBytes: Number(t.table_bytes || 0),
      indexBytes: Number(t.index_bytes || 0),
    })),
  };
}

export async function inspectExplorerTable(tableName: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) {
    const err = new Error('Nome de tabela inválido.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const existsQ = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1 AND table_type = 'BASE TABLE'`,
    [tableName],
  );
  if (!existsQ.rowCount) {
    const err = new Error(`Tabela public.${tableName} não encontrada.`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 404;
    throw err;
  }

  const [columnsQ, indexesQ, constraintsQ, relationshipsQ, countQ] = await Promise.all([
    pool.query(
      `SELECT column_name, data_type, udt_name, is_nullable, column_default, character_maximum_length
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1
       ORDER BY ordinal_position`,
      [tableName],
    ),
    pool.query(
      `SELECT indexname, indexdef,
        (SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = pg_indexes.indexname) AS is_valid
       FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = $1
       ORDER BY indexname`,
      [tableName],
    ),
    pool.query(
      `SELECT conname AS constraint_name, contype AS constraint_type, pg_get_constraintdef(c.oid) AS definition, convalidated AS is_validated
       FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = 'public' AND t.relname = $1
       ORDER BY contype, conname`,
      [tableName],
    ),
    pool.query(
      `SELECT
         tc.constraint_name,
         kcu.column_name,
         ccu.table_name AS foreign_table_name,
         ccu.column_name AS foreign_column_name
       FROM information_schema.table_constraints AS tc
       JOIN information_schema.key_column_usage AS kcu
         ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
       JOIN information_schema.constraint_column_usage AS ccu
         ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
       WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public' AND tc.table_name = $1
       ORDER BY tc.constraint_name`,
      [tableName],
    ),
    pool.query(`SELECT count(*)::bigint AS total FROM public.${tableName}`),
  ]);

  return {
    tableName,
    rowCount: Number(countQ.rows[0]?.total || 0),
    columns: columnsQ.rows,
    indexes: indexesQ.rows,
    constraints: constraintsQ.rows,
    relationships: relationshipsQ.rows,
  };
}

export async function executeReadOnlyQuery(params: {
  sql: string;
  maxRows?: number;
  actor: AuditActor;
}) {
  const startedAt = Date.now();
  const executionId = `qry-${crypto.randomUUID()}`;
  const validation = validateReadOnlySql(params.sql, params.maxRows || 100);

  if (!validation.valid || !validation.sanitizedSql) {
    await recordDbAudit({
      action: 'explorer.query',
      actor: params.actor,
      status: 'blocked',
      durationMs: Date.now() - startedAt,
      executionId,
      target: 'read_only_editor',
      summary: `Consulta bloqueada: ${validation.reason || 'inválida'}`,
      details: { statementPreview: params.sql.slice(0, 200) },
    });
    const err = new Error(validation.reason || 'Consulta não permitida.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL default_transaction_read_only = on');
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '2000ms'");
    const result = await client.query(validation.sanitizedSql);
    await client.query('ROLLBACK');

    const columns = (result.fields || []).map((f) => f.name);
    const rows = (result.rows || []).slice(0, 200);
    const durationMs = Date.now() - startedAt;

    await recordDbAudit({
      action: 'explorer.query',
      actor: params.actor,
      status: 'success',
      durationMs,
      executionId,
      target: validation.statementType || 'SELECT',
      summary: `Consulta somente leitura executada (${rows.length} linha(s), ${durationMs} ms).`,
      details: {
        statementType: validation.statementType,
        rowCount: rows.length,
        limitApplied: validation.limitApplied || null,
        queryPreview: validation.sanitizedSql.slice(0, 200),
        securityBoundary: 'pg_read_only_tx_and_restricted_role',
      },
    });

    return {
      executionId,
      columns,
      rows,
      rowCount: rows.length,
      limitApplied: validation.limitApplied || null,
      durationMs,
      statementType: validation.statementType,
      securityBoundary: 'pg_read_only_tx_and_restricted_role',
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    const message = sanitizeErrorMessage(err);
    await recordDbAudit({
      action: 'explorer.query',
      actor: params.actor,
      status: 'error',
      durationMs: Date.now() - startedAt,
      executionId,
      target: validation.statementType || 'SELECT',
      summary: `Erro em consulta somente leitura: ${message}`,
      details: { queryPreview: params.sql.slice(0, 200) },
    });
    const wrapped = new Error(message) as Error & { statusCode?: number };
    wrapped.statusCode = 400;
    throw wrapped;
  } finally {
    client.release();
  }
}

export async function exportQueryAsCsv(params: {
  sql: string;
  actor: AuditActor;
}): Promise<{ filename: string; csv: string; rowCount: number }> {
  const result = await executeReadOnlyQuery({
    sql: params.sql,
    maxRows: 200,
    actor: params.actor,
  });
  const headerLine = result.columns.map(csvEscapeCell).join(',');
  const bodyLines = result.rows.map((row: Record<string, unknown>) =>
    result.columns.map((col) => csvEscapeCell(row[col])).join(','),
  );
  const csv = [headerLine, ...bodyLines].join('\n');

  await recordDbAudit({
    action: 'explorer.export_csv',
    actor: params.actor,
    status: 'success',
    durationMs: result.durationMs,
    executionId: result.executionId,
    target: 'csv_export',
    summary: `Exportação CSV autorizada (${result.rowCount} linha(s)).`,
  });

  return {
    filename: `whatsbot-query-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`,
    csv,
    rowCount: result.rowCount,
  };
}

export async function getBackupsOverview() {
  const conn = buildConnectionSummary(process.env);
  let recordedBackups: any[] = [];
  let recordsLoadError: string | null = null;
  try {
    const recordsQ = await pool.query(
      `SELECT id, backup_ref, backup_type, status, verification_source, verified_at, cloudsql_backup_status, instance_name, related_migration, recovery_strategy, notes, recorded_by, backup_timestamp, created_at
       FROM public.db_backup_records
       WHERE project_id = $1
       ORDER BY backup_timestamp DESC
       LIMIT 50`,
      [PROJECT_ID],
    );
    recordedBackups = recordsQ.rows;
  } catch (err) {
    recordsLoadError = sanitizeErrorMessage(err);
    console.warn('[DbAdmin] Failed to read db_backup_records:', recordsLoadError);
  }

  const cloudSqlBackups = await fetchCloudSqlLiveBackups();

  return {
    gcpProject: conn.gcpProject,
    gcpRegion: conn.gcpRegion,
    instanceName: conn.cloudSqlInstance,
    cloudSqlApiStatus: cloudSqlBackups.apiStatus,
    cloudSqlApiMessage: cloudSqlBackups.apiMessage,
    liveBackups: cloudSqlBackups.liveBackups,
    recordedBackups,
    recordsLoadError,
    consoleUrl: `https://console.cloud.google.com/sql/instances/${encodeURIComponent(conn.cloudSqlInstance)}/backups?project=${encodeURIComponent(conn.gcpProject)}`,
    recoveryNotes: [
      'A aplicação nunca executa restauração automática de banco.',
      'Alterações DDL aditivas dentro de transação usam ROLLBACK automático em caso de erro.',
      'Alterações DDL destrutivas (DROP TABLE, DROP COLUMN, ALTER TYPE) exigem backup verificado diretamente na Cloud SQL Admin API (roles/cloudsql.viewer).',
    ],
  };
}

export async function recordBackupConfirmation(params: {
  backupRef: string;
  backupType: 'automated' | 'manual' | 'pitr';
  relatedMigration?: string;
  recoveryStrategy?: string;
  notes?: string;
  backupTimestamp?: string;
  actor: AuditActor;
}) {
  const conn = buildConnectionSummary(process.env);
  const cleanRef = params.backupRef?.trim() || '';
  if (!cleanRef) {
    const err = new Error('Informe a referência/ID do backup do Cloud SQL.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const backupType = ['automated', 'manual', 'pitr'].includes(params.backupType)
    ? params.backupType
    : 'manual';
  const ts = params.backupTimestamp ? new Date(params.backupTimestamp) : new Date();
  if (Number.isNaN(ts.getTime())) {
    const err = new Error('Data do backup inválida.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const cloudSqlBackups = await fetchCloudSqlLiveBackups();
  const verification = verifyBackupReferenceAgainstList({
    backupRef: cleanRef,
    expectedInstance: conn.cloudSqlInstance,
    apiAvailable: cloudSqlBackups.apiStatus === 'connected',
    liveBackups: cloudSqlBackups.liveBackups,
  });

  if (cloudSqlBackups.apiStatus === 'connected' && !verification.verified) {
    await recordDbAudit({
      action: 'backup.rejected',
      actor: params.actor,
      status: 'blocked',
      durationMs: 0,
      target: cleanRef,
      summary: `Registro de backup rejeitado pela Cloud SQL Admin API: ${verification.message}`,
      details: {
        verificationCode: verification.code,
        instanceName: conn.cloudSqlInstance,
      },
    });
    const err = new Error(verification.message) as Error & { statusCode?: number; code?: string };
    err.statusCode = 400;
    err.code = verification.code;
    throw err;
  }

  const statusValue = verification.verified ? 'api_verified' : 'declared_unverified';
  const verificationSource = verification.verified ? 'cloudsql_api' : 'operator_declared';
  const verifiedAt = verification.verified ? new Date().toISOString() : null;
  const cloudSqlBackupStatus = verification.verified
    ? verification.matchedBackup?.status || 'SUCCESSFUL'
    : null;

  const id = `bkp-${crypto.randomUUID()}`;
  const q = await pool.query(
    `INSERT INTO public.db_backup_records
      (id, project_id, backup_ref, backup_type, status, verification_source, verified_at, cloudsql_backup_status, instance_name, related_migration, recovery_strategy, notes, recorded_by, backup_timestamp)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING *`,
    [
      id,
      PROJECT_ID,
      cleanRef.slice(0, 200),
      backupType,
      statusValue,
      verificationSource,
      verifiedAt,
      cloudSqlBackupStatus,
      conn.cloudSqlInstance,
      params.relatedMigration ? params.relatedMigration.slice(0, 200) : null,
      (params.recoveryStrategy || '').slice(0, 1000),
      (params.notes || '').slice(0, 1000),
      params.actor.email.slice(0, 120),
      ts.toISOString(),
    ],
  );

  await recordDbAudit({
    action: 'backup.recorded',
    actor: params.actor,
    status: verification.verified ? 'success' : 'warning',
    durationMs: 0,
    target: cleanRef,
    summary: verification.verified
      ? `Backup ${backupType} verificado na API Cloud SQL para ${conn.cloudSqlInstance}${params.relatedMigration ? ` (migração: ${params.relatedMigration})` : ''}.`
      : `Backup ${backupType} registrado como DECLARADO (NÃO verificado na API) para ${conn.cloudSqlInstance}${params.relatedMigration ? ` (migração: ${params.relatedMigration})` : ''}.`,
    details: {
      verificationSource,
      verificationCode: verification.code,
      status: statusValue,
    },
  });

  return {
    record: q.rows[0],
    verification,
  };
}

export async function getMonitoringMetrics() {
  const [activityQ, dbStatsQ, tablesStatsQ, slowQueriesQ] = await Promise.all([
    pool.query(`
      SELECT
        (SELECT setting::int FROM pg_settings WHERE name = 'max_connections') AS max_connections,
        count(*)::int AS total_connections,
        count(*) FILTER (WHERE state = 'active')::int AS active_connections,
        count(*) FILTER (WHERE state = 'idle')::int AS idle_connections,
        count(*) FILTER (WHERE state = 'idle in transaction')::int AS idle_in_tx,
        count(*) FILTER (WHERE wait_event_type IS NOT NULL AND state = 'active')::int AS waiting_connections
      FROM pg_stat_activity
    `),
    pool.query(`
      SELECT
        pg_database_size(current_database())::bigint AS db_size_bytes,
        xact_commit::bigint AS xact_commit,
        xact_rollback::bigint AS xact_rollback,
        blks_read::bigint AS blks_read,
        blks_hit::bigint AS blks_hit,
        deadlocks::bigint AS deadlocks,
        temp_bytes::bigint AS temp_bytes
      FROM pg_stat_database
      WHERE datname = current_database()
    `),
    pool.query(`
      SELECT
        relname AS table_name,
        n_live_tup::bigint AS live_tuples,
        n_dead_tup::bigint AS dead_tuples,
        seq_scan::bigint AS seq_scans,
        idx_scan::bigint AS idx_scans,
        pg_total_relation_size(relid)::bigint AS total_bytes,
        last_autovacuum,
        last_autoanalyze
      FROM pg_stat_user_tables
      WHERE schemaname = 'public'
      ORDER BY pg_total_relation_size(relid) DESC
      LIMIT 30
    `),
    pool.query(`
      SELECT
        pid,
        usename AS user_name,
        application_name,
        state,
        EXTRACT(EPOCH FROM (NOW() - query_start))::numeric(10,2) AS duration_sec,
        LEFT(query, 200) AS query_preview
      FROM pg_stat_activity
      WHERE state = 'active'
        AND pid <> pg_backend_pid()
        AND query_start IS NOT NULL
        AND NOW() - query_start > INTERVAL '1 second'
      ORDER BY duration_sec DESC
      LIMIT 15
    `),
  ]);

  const stats = dbStatsQ.rows[0] || {};
  const hits = Number(stats.blks_hit || 0);
  const reads = Number(stats.blks_read || 0);
  const cacheHitRatio = hits + reads > 0 ? Number(((hits / (hits + reads)) * 100).toFixed(2)) : null;

  return {
    collectedAt: new Date().toISOString(),
    connections: {
      ...activityQ.rows[0],
      appPoolTotal: pool.totalCount,
      appPoolIdle: pool.idleCount,
      appPoolWaiting: pool.waitingCount,
    },
    database: {
      sizeBytes: Number(stats.db_size_bytes || 0),
      xactCommit: Number(stats.xact_commit || 0),
      xactRollback: Number(stats.xact_rollback || 0),
      deadlocks: Number(stats.deadlocks || 0),
      tempBytes: Number(stats.temp_bytes || 0),
      cacheHitRatio,
    },
    tables: tablesStatsQ.rows.map((t: any) => ({
      tableName: t.table_name,
      liveTuples: Number(t.live_tuples || 0),
      deadTuples: Number(t.dead_tuples || 0),
      seqScans: Number(t.seq_scans || 0),
      idxScans: Number(t.idx_scans || 0),
      totalBytes: Number(t.total_bytes || 0),
      lastAutovacuum: t.last_autovacuum,
      lastAutoanalyze: t.last_autoanalyze,
    })),
    slowQueries: slowQueriesQ.rows,
  };
}

export async function getAuditLogs(limit = 100, statusFilter?: string) {
  const safeLimit = Math.max(1, Math.min(250, Math.floor(limit || 100)));
  const params: unknown[] = [PROJECT_ID];
  let where = 'WHERE project_id = $1';
  if (statusFilter && ['success', 'warning', 'error', 'blocked'].includes(statusFilter)) {
    params.push(statusFilter);
    where += ` AND status = $${params.length}`;
  }
  params.push(safeLimit);
  const q = await pool.query(
    `SELECT id, action, actor_uid, actor_email, actor_role, status, duration_ms, execution_id, target, summary, details, created_at
     FROM public.db_admin_audit_logs
     ${where}
     ORDER BY created_at DESC
     LIMIT $${params.length}`,
    params,
  );
  return q.rows;
}
