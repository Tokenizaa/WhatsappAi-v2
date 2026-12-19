import test from 'node:test';
import assert from 'node:assert/strict';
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
  type LocalMigrationFile,
} from './db-admin-core.ts';
import { roleHasPermission } from './auth-helpers.ts';

function makeLocal(name: string, sql: string): LocalMigrationFile {
  return {
    name,
    version: name.split('_', 1)[0],
    sql,
    checksum: sha256Hex(sql),
    impact: extractSqlImpact(sql),
  };
}

test('validateReadOnlySql: accepts safe SELECT/WITH/EXPLAIN/SHOW and enforces LIMIT cap', () => {
  const select = validateReadOnlySql('SELECT id, name FROM public.users;');
  assert.equal(select.valid, true);
  assert.equal(select.statementType, 'SELECT');
  assert.equal(select.limitApplied, 200);
  assert.match(select.sanitizedSql || '', /LIMIT 200$/);

  const bounded = validateReadOnlySql('SELECT id FROM public.users LIMIT 15', 100);
  assert.equal(bounded.valid, true);
  assert.equal(bounded.limitApplied, undefined);

  const excessive = validateReadOnlySql('SELECT id FROM public.users LIMIT 5000', 50);
  assert.equal(excessive.valid, true);
  assert.equal(excessive.limitApplied, 50);
  assert.match(excessive.sanitizedSql || '', /LIMIT 50$/);

  const withCte = validateReadOnlySql('WITH c AS (SELECT 1 AS x) SELECT * FROM c');
  assert.equal(withCte.valid, true);
  assert.equal(withCte.statementType, 'WITH');

  const explain = validateReadOnlySql('EXPLAIN SELECT * FROM public.users LIMIT 5');
  assert.equal(explain.valid, true);
  assert.equal(explain.statementType, 'EXPLAIN');

  const show = validateReadOnlySql('SHOW max_connections');
  assert.equal(show.valid, true);
  assert.equal(show.statementType, 'SHOW');
});

test('validateReadOnlySql: blocks mutations, multi-statements, comments bypass, and dangerous functions', () => {
  assert.equal(validateReadOnlySql('').valid, false);
  assert.equal(validateReadOnlySql('   -- only comment').valid, false);
  assert.equal(validateReadOnlySql('DELETE FROM public.users').valid, false);
  assert.equal(validateReadOnlySql('DROP TABLE public.users').valid, false);
  assert.equal(validateReadOnlySql('UPDATE public.users SET role = \'admin\'').valid, false);
  assert.equal(validateReadOnlySql('INSERT INTO public.users(uid) VALUES (\'x\')').valid, false);
  assert.equal(validateReadOnlySql('SELECT 1; DROP TABLE public.users;').valid, false);
  assert.equal(validateReadOnlySql('WITH d AS (DELETE FROM public.users RETURNING *) SELECT * FROM d').valid, false);
  assert.equal(validateReadOnlySql('SELECT pg_terminate_backend(123)').valid, false);
  assert.equal(validateReadOnlySql('SELECT $$DROP TABLE x$$ AS note').valid, true);
  assert.equal(validateReadOnlySql('/* block */ TRUNCATE public.users').valid, false);
});

test('extractSqlImpact: classifies additive, destructive, and non-transactional SQL accurately', () => {
  const additive = extractSqlImpact(
    'CREATE TABLE IF NOT EXISTS public.demo(id TEXT PRIMARY KEY); CREATE INDEX idx_demo ON public.demo(id);',
  );
  assert.equal(additive.isDestructive, false);
  assert.equal(additive.isTransactional, true);
  assert.equal(additive.riskLevel, 'low');
  assert.deepEqual(additive.tablesAffected, ['demo']);
  assert.deepEqual(additive.indexesAffected, ['idx_demo']);

  const destructive = extractSqlImpact('ALTER TABLE public.users DROP COLUMN legacy_pin;');
  assert.equal(destructive.isDestructive, true);
  assert.equal(destructive.riskLevel, 'high');
  assert.ok(destructive.riskReasons.length > 0);
  assert.ok(destructive.columnsAffected.includes('legacy_pin'));

  const critical = extractSqlImpact('DROP TABLE public.old_logs;');
  assert.equal(critical.isDestructive, true);
  assert.equal(critical.riskLevel, 'critical');

  const concurrent = extractSqlImpact('CREATE INDEX CONCURRENTLY idx_msg ON public.messages(timestamp);');
  assert.equal(concurrent.isTransactional, false);
  assert.equal(concurrent.riskLevel, 'medium');
});

test('validateMigrationLedger: detects pending, duplicate prefixes, missing files, out-of-order, and checksum mismatches', () => {
  const m1 = makeLocal('0001_init.sql', 'CREATE TABLE a(id INT);');
  const m2 = makeLocal('0002_add_b.sql', 'CREATE TABLE b(id INT);');

  const okRes = validateMigrationLedger(
    [m1, m2],
    [{ migration_name: m1.name, checksum_sha256: m1.checksum, applied_at: new Date(), applied_by: 'test', execution_ms: 5 }],
  );
  assert.equal(okRes.valid, true);
  assert.equal(okRes.pending.length, 1);
  assert.equal(okRes.pending[0].name, m2.name);

  const tampered = validateMigrationLedger(
    [m1],
    [{ migration_name: m1.name, checksum_sha256: '0'.repeat(64), applied_at: new Date(), applied_by: 'test', execution_ms: 5 }],
  );
  assert.equal(tampered.valid, false);
  assert.deepEqual(tampered.mismatches, [m1.name]);

  const missingLocal = validateMigrationLedger(
    [],
    [{ migration_name: '0009_ghost.sql', checksum_sha256: m1.checksum, applied_at: new Date(), applied_by: 'test', execution_ms: 5 }],
  );
  assert.equal(missingLocal.valid, false);
  assert.equal(missingLocal.errors[0].code, 'MISSING_LOCAL_FILE');

  const dupPrefix = validateMigrationLedger(
    [makeLocal('0001_a.sql', 'SELECT 1;'), makeLocal('0001_b.sql', 'SELECT 2;')],
    [],
  );
  assert.equal(dupPrefix.valid, false);
  assert.equal(dupPrefix.errors[0].code, 'DUPLICATE_PREFIX');

  const outOfOrder = validateMigrationLedger(
    [m1, m2],
    [{ migration_name: m2.name, checksum_sha256: m2.checksum, applied_at: new Date(), applied_by: 'test', execution_ms: 5 }],
  );
  assert.equal(outOfOrder.valid, false);
  assert.ok(outOfOrder.errors.some((e) => e.code === 'OUT_OF_ORDER'));
});

test('selectPendingMigrationPrefix: accepts only a contiguous ordered prefix of pending migrations', () => {
  const pending = [
    makeLocal('0016_first.sql', 'CREATE TABLE first_table(id INT);'),
    makeLocal('0017_second.sql', 'CREATE TABLE second_table(id INT);'),
    makeLocal('0018_third.sql', 'CREATE TABLE third_table(id INT);'),
  ];

  assert.deepEqual(
    selectPendingMigrationPrefix(pending, ['0016_first.sql', '0017_second.sql']).map((m) => m.name),
    ['0016_first.sql', '0017_second.sql'],
  );
  assert.deepEqual(selectPendingMigrationPrefix(pending).map((m) => m.name), pending.map((m) => m.name));
  assert.throws(() => selectPendingMigrationPrefix(pending, []), /Selecione ao menos uma/);
  assert.throws(() => selectPendingMigrationPrefix(pending, ['0017_second.sql']), /fora de ordem/);
  assert.throws(() => selectPendingMigrationPrefix(pending, ['0016_first.sql', '0018_third.sql']), /fora de ordem/);
  assert.throws(() => selectPendingMigrationPrefix(pending, ['0016_first.sql', '0016_first.sql']), /duplicados/);
  assert.throws(() => selectPendingMigrationPrefix(pending, ['0099_unknown.sql']), /fora de ordem/);
});

test('compareSchemaExpectations: identifies missing tables, missing columns, type mismatches, and extra tables', () => {
  const diff = compareSchemaExpectations(
    [
      { tableName: 'users', columnName: 'id', dataType: 'integer', notNull: true },
      { tableName: 'users', columnName: 'email', dataType: 'text', notNull: true },
      { tableName: 'users', columnName: 'role', dataType: 'text', notNull: true },
      { tableName: 'missing_tbl', columnName: 'id', dataType: 'text', notNull: true },
    ],
    [
      { table_name: 'users', column_name: 'id', data_type: 'integer', is_nullable: 'NO' },
      { table_name: 'users', column_name: 'email', data_type: 'integer', is_nullable: 'NO' },
      { table_name: 'legacy_extra', column_name: 'id', data_type: 'text', is_nullable: 'NO' },
    ],
  );
  assert.deepEqual(diff.missingTables, ['missing_tbl']);
  assert.deepEqual(diff.extraTables, ['legacy_extra']);
  assert.equal(diff.missingColumns.length, 1);
  assert.equal(diff.missingColumns[0].columnName, 'role');
  assert.equal(diff.typeMismatches.length, 1);
  assert.equal(diff.typeMismatches[0].columnName, 'email');
});

test('buildConnectionSummary: never leaks passwords and detects unix socket vs tcp', () => {
  const summary = buildConnectionSummary({
    SQL_HOST: '/cloudsql/absolute-presence-9v85f:us-west2:ai-studio-5386a404',
    SQL_DB_NAME: 'cloud_sql_development_database',
    SQL_USER: 'ai_studio_app_user',
    SQL_PASSWORD: 'super-secret-value',
    SQL_MIGRATION_USER: 'whatsbot_migrator',
    SQL_MIGRATION_PASSWORD: 'other-secret-value',
  });
  assert.equal(summary.connectionMode, 'unix_socket');
  assert.equal(summary.migrationCredentialsConfigured, true);
  assert.equal(summary.migrationUser, 'whatsbot_migrator');
  assert.ok(!JSON.stringify(summary).includes('super-secret-value'));
  assert.ok(!JSON.stringify(summary).includes('other-secret-value'));
});

test('csvEscapeCell: neutralizes formula injection and escapes quotes/commas', () => {
  assert.equal(csvEscapeCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(csvEscapeCell('+cmd'), "'+cmd");
  assert.equal(csvEscapeCell('a, "b"'), '"a, ""b"""');
  assert.equal(csvEscapeCell(null), '');
});

test('RBAC & alerts: enforces database permissions for admin/super_admin only and builds accurate alerts', () => {
  assert.equal(roleHasPermission('super_admin', 'database', 'admin'), true);
  assert.equal(roleHasPermission('admin', 'database', 'read'), true);
  assert.equal(roleHasPermission('admin', 'database', 'admin'), true);
  assert.equal(roleHasPermission('supervisor', 'database', 'read'), false);
  assert.equal(roleHasPermission('agent', 'database', 'read'), false);

  const downAlerts = buildDbAlerts({
    connected: false,
    pendingMigrations: 2,
    checksumMismatches: 0,
    canCreateInPublic: false,
    migrationCredentialsConfigured: false,
    totalConnections: 0,
    maxConnections: 50,
    missingTablesCount: 0,
    missingColumnsCount: 0,
    hasRecentConnectionErrors: false,
  });
  assert.equal(downAlerts.length, 1);
  assert.equal(downAlerts[0].code, 'DATABASE_UNAVAILABLE');

  const okAlerts = buildDbAlerts({
    connected: true,
    pendingMigrations: 0,
    checksumMismatches: 1,
    canCreateInPublic: false,
    migrationCredentialsConfigured: false,
    totalConnections: 45,
    maxConnections: 50,
    missingTablesCount: 0,
    missingColumnsCount: 0,
    hasRecentConnectionErrors: true,
  });
  assert.ok(okAlerts.some((a) => a.code === 'MIGRATION_CHECKSUM_MISMATCH'));
  assert.ok(okAlerts.some((a) => a.code === 'CONNECTION_POOL_HIGH'));
  assert.ok(okAlerts.some((a) => a.code === 'LEAST_PRIVILEGE_ACTIVE'));
  assert.ok(okAlerts.some((a) => a.code === 'RECENT_DB_ERRORS'));
});

test('verifyBackupReferenceAgainstList: validates existence, instance, status, age, and API availability honestly', () => {
  const nowMs = Date.parse('2026-12-19T12:00:00Z');
  const recentSuccess = {
    id: '1734567890000',
    status: 'SUCCESSFUL',
    type: 'ON_DEMAND',
    instance: 'ai-studio-5386a404',
    startTime: '2026-12-19T10:00:00Z',
    endTime: '2026-12-19T10:02:00Z',
  };

  // API unavailable -> never claim verified
  const unavailable = verifyBackupReferenceAgainstList({
    backupRef: '1734567890000',
    expectedInstance: 'ai-studio-5386a404',
    apiAvailable: false,
    liveBackups: [],
    nowMs,
  });
  assert.equal(unavailable.verified, false);
  assert.equal(unavailable.code, 'BACKUP_API_UNAVAILABLE');
  assert.equal(unavailable.status, 'declared_unverified');
  assert.equal(unavailable.verificationSource, 'operator_declared');

  // Matching recent successful backup on expected instance
  const verified = verifyBackupReferenceAgainstList({
    backupRef: '1734567890000',
    expectedInstance: 'ai-studio-5386a404',
    apiAvailable: true,
    liveBackups: [recentSuccess],
    nowMs,
  });
  assert.equal(verified.verified, true);
  assert.equal(verified.code, 'API_VERIFIED');
  assert.equal(verified.status, 'api_verified');
  assert.equal(verified.verificationSource, 'cloudsql_api');

  // Not found
  const notFound = verifyBackupReferenceAgainstList({
    backupRef: '999999',
    expectedInstance: 'ai-studio-5386a404',
    apiAvailable: true,
    liveBackups: [recentSuccess],
    nowMs,
  });
  assert.equal(notFound.verified, false);
  assert.equal(notFound.code, 'BACKUP_NOT_FOUND');
  assert.equal(notFound.status, 'api_not_found');

  // Wrong instance
  const wrongInstance = verifyBackupReferenceAgainstList({
    backupRef: '1734567890000',
    expectedInstance: 'other-instance',
    apiAvailable: true,
    liveBackups: [recentSuccess],
    nowMs,
  });
  assert.equal(wrongInstance.verified, false);
  assert.equal(wrongInstance.code, 'BACKUP_WRONG_INSTANCE');
  assert.equal(wrongInstance.status, 'api_failed');

  // Not successful
  const failedStatus = verifyBackupReferenceAgainstList({
    backupRef: '1734567890000',
    expectedInstance: 'ai-studio-5386a404',
    apiAvailable: true,
    liveBackups: [{ ...recentSuccess, status: 'FAILED' }],
    nowMs,
  });
  assert.equal(failedStatus.verified, false);
  assert.equal(failedStatus.code, 'BACKUP_NOT_SUCCESSFUL');
  assert.equal(failedStatus.status, 'api_failed');

  // Stale (> 7 days)
  const stale = verifyBackupReferenceAgainstList({
    backupRef: '1734567890000',
    expectedInstance: 'ai-studio-5386a404',
    apiAvailable: true,
    liveBackups: [{ ...recentSuccess, startTime: '2026-12-01T10:00:00Z', endTime: '2026-12-01T10:02:00Z' }],
    nowMs,
  });
  assert.equal(stale.verified, false);
  assert.equal(stale.code, 'BACKUP_STALE');
  assert.equal(stale.status, 'api_failed');
});

