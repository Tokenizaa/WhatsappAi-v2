#!/usr/bin/env node
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'drizzle');
const TABLE = 'public.whatsbot_schema_migrations';
const LOCK_NAMESPACE = 731942;
const LOCK_ID = 1;

function usage() {
  console.log([
    'Uso:',
    '  npm run db:migrate:check',
    '  npm run db:migrate:plan',
    '  npm run db:migrate:status',
    '  npm run db:migrate:verify',
    '  npm run db:migrate:history',
    '  npm run db:migrate:apply',
    '',
    'Em produção:',
    '  NODE_ENV=production npm run db:migrate:apply -- --confirm-production --backup-confirmed',
  ].join('\n'));
}

async function getMigrations() {
  let entries;
  try {
    entries = await readdir(MIGRATIONS_DIR, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }

  const names = entries
    .filter((entry) => entry.isFile() && /^\d{4,}_[a-z0-9][a-z0-9_-]*\.sql$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  const migrations = [];
  const prefixes = new Set();
  for (const name of names) {
    const prefix = name.split('_', 1)[0];
    if (prefixes.has(prefix)) throw new Error('Prefixo de migração duplicado: ' + prefix);
    prefixes.add(prefix);
    const sql = await readFile(path.join(MIGRATIONS_DIR, name), 'utf8');
    if (!sql.trim()) throw new Error('Migração vazia: ' + name);
    migrations.push({
      name,
      sql,
      checksum: createHash('sha256').update(sql, 'utf8').digest('hex'),
    });
  }
  return migrations;
}

function createPool() {
  const host = process.env.SQL_MIGRATION_HOST || process.env.SQL_HOST;
  const database = process.env.SQL_DB_NAME;
  const user = process.env.SQL_MIGRATION_USER;
  const password = process.env.SQL_MIGRATION_PASSWORD;

  if (!host || !database || !user || !password) {
    throw new Error(
      'Defina SQL_MIGRATION_HOST (ou SQL_HOST), SQL_DB_NAME, SQL_MIGRATION_USER e SQL_MIGRATION_PASSWORD. ' +
      'As credenciais administrativas devem ser separadas das credenciais de runtime.',
    );
  }

  const isSocket = host.startsWith('/');
  const ssl = !isSocket && process.env.SQL_MIGRATION_SSL === 'true'
    ? { rejectUnauthorized: true }
    : false;

  return new Pool({
    host,
    port: Number(process.env.SQL_MIGRATION_PORT || process.env.SQL_PORT || 5432),
    database,
    user,
    password,
    ssl,
    max: 1,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 5000,
    application_name: 'whatsbot-schema-migrations',
  });
}

async function tableExists(client) {
  const result = await client.query('SELECT to_regclass($1) AS table_name', [TABLE]);
  return Boolean(result.rows[0]?.table_name);
}

async function ensureLedger(client) {
  await client.query(
    'CREATE TABLE IF NOT EXISTS ' + TABLE + ' (' +
    'id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ' +
    'migration_name TEXT NOT NULL UNIQUE, ' +
    'checksum_sha256 CHAR(64) NOT NULL, ' +
    'applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), ' +
    'applied_by TEXT NOT NULL, ' +
    'execution_ms INTEGER NOT NULL CHECK (execution_ms >= 0))',
  );
}

async function readApplied(client) {
  if (!(await tableExists(client))) return [];
  const result = await client.query(
    'SELECT migration_name, checksum_sha256, applied_at, applied_by, execution_ms ' +
    'FROM ' + TABLE + ' ORDER BY migration_name',
  );
  return result.rows;
}

function validateLedger(migrations, applied) {
  const localByName = new Map(migrations.map((item) => [item.name, item]));
  const appliedByName = new Map(applied.map((item) => [item.migration_name, item]));

  for (const row of applied) {
    const local = localByName.get(row.migration_name);
    if (!local) throw new Error('Migração registrada no banco, mas ausente no repositório: ' + row.migration_name);
    if (local.checksum !== row.checksum_sha256.trim()) {
      throw new Error(
        'Checksum divergente em ' + row.migration_name +
        '. Migrações aplicadas são imutáveis; crie uma nova migração corretiva.',
      );
    }
  }
  return migrations.filter((item) => !appliedByName.has(item.name));
}

function printPlan(migrations, applied) {
  const pending = validateLedger(migrations, applied);
  console.log('Migrações no repositório: ' + migrations.length);
  console.log('Migrações registradas no banco: ' + applied.length);
  console.log('Migrações pendentes: ' + pending.length);
  for (const item of migrations) {
    const state = applied.some((row) => row.migration_name === item.name) ? 'APLICADA' : 'PENDENTE';
    console.log(state.padEnd(9) + item.name + '  sha256:' + item.checksum);
  }
  return pending;
}

async function main() {
  const [command = 'help', ...flags] = process.argv.slice(2);
  if (command === 'help' || command === '--help') {
    usage();
    return;
  }

  const migrations = await getMigrations();
  if (command === 'check') {
    console.log('Arquivos SQL válidos: ' + migrations.length);
    console.log('Diretório: ' + MIGRATIONS_DIR);
    return;
  }
  if (command === 'plan') {
    if (migrations.length === 0) {
      console.log('Nenhuma migração SQL encontrada. Não há alterações a aplicar.');
      return;
    }
    for (const item of migrations) {
      console.log(item.name + '  sha256:' + item.checksum);
    }
    return;
  }
  if (!['status', 'verify', 'apply', 'history'].includes(command)) {
    usage();
    throw new Error('Comando desconhecido: ' + command);
  }

  const isProduction = process.env.NODE_ENV === 'production' ||
    process.env.SQL_MIGRATION_ENV === 'production';
  if (command === 'apply' && isProduction &&
      (!flags.includes('--confirm-production') || !flags.includes('--backup-confirmed'))) {
    throw new Error(
      'Em produção, informe --confirm-production e --backup-confirmed somente após confirmar um backup recente do Cloud SQL.',
    );
  }

  const pool = createPool();
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    if (command === 'apply') {
      await client.query('SELECT pg_advisory_lock($1, $2)', [LOCK_NAMESPACE, LOCK_ID]);
      lockAcquired = true;
      if (migrations.length === 0) {
        throw new Error('Nenhum arquivo SQL versionado foi encontrado. Nada foi alterado.');
      }
      await ensureLedger(client);
    }

    const applied = await readApplied(client);
    if (command === 'history') {
      console.log('Histórico em ' + TABLE + ': ' + applied.length + ' registro(s)');
      for (const row of applied) {
        console.log(
          `${new Date(row.applied_at).toISOString()}  ${row.migration_name}  by=${row.applied_by}  ${row.execution_ms}ms  sha256:${String(row.checksum_sha256).trim()}`,
        );
      }
      return;
    }
    const pending = printPlan(migrations, applied);

    if (command === 'verify') {
      if (pending.length > 0) throw new Error('Existem migrações pendentes.');
      console.log('Integridade do histórico verificada.');
      return;
    }
    if (command === 'status') return;
    if (command === 'apply' && pending.length === 0) {
      console.log('Banco já está atualizado. Nenhuma alteração executada.');
      return;
    }

    for (const migration of pending) {
      const startedAt = Date.now();
      console.log('Aplicando ' + migration.name + ' ...');
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        const executionMs = Math.max(0, Date.now() - startedAt);
        await client.query(
          'INSERT INTO ' + TABLE +
          ' (migration_name, checksum_sha256, applied_by, execution_ms) VALUES ($1, $2, $3, $4)',
          [
            migration.name,
            migration.checksum,
            (process.env.GITHUB_ACTOR || process.env.USER || 'manual').slice(0, 120),
            executionMs,
          ],
        );
        await client.query('COMMIT');
        console.log('Aplicada: ' + migration.name + ' (' + executionMs + ' ms)');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw new Error('Falha em ' + migration.name + '; transação revertida: ' + error.message);
      }
    }
    console.log('Migrações concluídas com sucesso.');
  } finally {
    if (lockAcquired) {
      await client.query('SELECT pg_advisory_unlock($1, $2)', [LOCK_NAMESPACE, LOCK_ID]).catch(() => undefined);
    }
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error('[db:migrate] ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
