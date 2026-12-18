import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { DetectedOsType, SqliteEnvironmentInfo } from '../types';

export interface PlatformDetectionResult {
  osType: DetectedOsType;
  osLabel: string;
  platform: string;
  arch: string;
  nodeVersion: string;
  release: string;
  isWsl: boolean;
  wslDistro?: string;
  isWindowsMountInWsl: boolean;
  recommendedJournalMode: 'WAL' | 'DELETE';
}

export function detectPlatformEnvironment(targetDbPath?: string): PlatformDetectionResult {
  const platform = process.platform;
  const arch = process.arch;
  const release = os.release();
  const nodeVersion = process.version;
  const cwd = targetDbPath || process.cwd();

  if (platform === 'win32') {
    return {
      osType: 'windows',
      osLabel: `Windows (${os.release()})`,
      platform,
      arch,
      nodeVersion,
      release,
      isWsl: false,
      isWindowsMountInWsl: false,
      recommendedJournalMode: 'WAL'
    };
  }

  if (platform === 'linux') {
    let procVersion = '';
    let osReleaseFile = '';
    try {
      if (fs.existsSync('/proc/version')) {
        procVersion = fs.readFileSync('/proc/version', 'utf-8').toLowerCase();
      }
      if (fs.existsSync('/proc/sys/kernel/osrelease')) {
        osReleaseFile = fs.readFileSync('/proc/sys/kernel/osrelease', 'utf-8').toLowerCase();
      }
    } catch {
      // ignore read permission issues in restricted sandboxes
    }

    const hasWslEnv = Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP);
    const hasMicrosoftKernel =
      procVersion.includes('microsoft') ||
      procVersion.includes('wsl') ||
      osReleaseFile.includes('microsoft') ||
      osReleaseFile.includes('wsl') ||
      release.toLowerCase().includes('microsoft') ||
      release.toLowerCase().includes('wsl');

    const isWsl = hasWslEnv || hasMicrosoftKernel;

    if (isWsl) {
      const wslDistro = process.env.WSL_DISTRO_NAME || 'WSL Linux';
      // DrvFs mounts (/mnt/c, /mnt/d, etc.) in WSL don't reliably support POSIX mmap locking required by SQLite WAL
      const isWindowsMountInWsl = /^\/mnt\/[a-zA-Z](\/|$)/.test(cwd);
      return {
        osType: 'wsl',
        osLabel: `Linux (WSL - ${wslDistro})`,
        platform,
        arch,
        nodeVersion,
        release,
        isWsl: true,
        wslDistro,
        isWindowsMountInWsl,
        recommendedJournalMode: isWindowsMountInWsl ? 'DELETE' : 'WAL'
      };
    }

    return {
      osType: 'linux',
      osLabel: `Linux (${release})`,
      platform,
      arch,
      nodeVersion,
      release,
      isWsl: false,
      isWindowsMountInWsl: false,
      recommendedJournalMode: 'WAL'
    };
  }

  if (platform === 'darwin') {
    return {
      osType: 'macos',
      osLabel: `macOS (${release})`,
      platform,
      arch,
      nodeVersion,
      release,
      isWsl: false,
      isWindowsMountInWsl: false,
      recommendedJournalMode: 'WAL'
    };
  }

  return {
    osType: 'unknown',
    osLabel: `${platform} (${release})`,
    platform,
    arch,
    nodeVersion,
    release,
    isWsl: false,
    isWindowsMountInWsl: false,
    recommendedJournalMode: 'DELETE'
  };
}

export const SQLITE_TABLES = [
  'db_metadata',
  'instances',
  'waba_phone_numbers',
  'contacts',
  'conversations',
  'messages',
  'pipelines',
  'leads',
  'automations',
  'chatbot_config',
  'webhooks',
  'webhook_logs',
  'users',
  'auth_users',
  'auth_sessions',
  'api_keys',
  'system_logs',
  'products',
  'templates',
  'flows',
  'campaigns',
  'wa_provider_messages'
] as const;

export function applySqliteSchema(sqliteDb: DatabaseSync, env: PlatformDetectionResult): void {
  sqliteDb.exec(`PRAGMA busy_timeout = 5000;`);
  sqliteDb.exec(`PRAGMA journal_mode = ${env.recommendedJournalMode};`);
  sqliteDb.exec(`PRAGMA synchronous = NORMAL;`);
  sqliteDb.exec(`PRAGMA foreign_keys = ON;`);

  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS db_metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      os_type TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS instances (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider TEXT NOT NULL,
      phone TEXT,
      status TEXT NOT NULL,
      waba_id TEXT,
      phone_number_id TEXT,
      is_official_verified INTEGER DEFAULT 0,
      quality_rating TEXT,
      messaging_limit TEXT,
      profile_name TEXT,
      profile_pic_url TEXT,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS waba_phone_numbers (
      id TEXT PRIMARY KEY,
      waba_id TEXT NOT NULL,
      phone_number_id TEXT NOT NULL,
      display_phone_number TEXT NOT NULL,
      verified_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      inbound_capable INTEGER NOT NULL DEFAULT 1,
      inbound_status TEXT NOT NULL DEFAULT 'enabled',
      throughput_limit TEXT NOT NULL DEFAULT '80 msgs/s',
      quality_rating TEXT NOT NULL DEFAULT 'GREEN',
      messaging_limit TEXT NOT NULL DEFAULT 'TIER_10K',
      linked_baileys_instance_id TEXT,
      profile_name TEXT NOT NULL,
      profile_pic_url TEXT,
      profile_description TEXT,
      last_baileys_sync_at TEXT,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_waba_phones_waba_id ON waba_phone_numbers(waba_id);

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      company TEXT,
      opt_in_status TEXT NOT NULL,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(phone);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      status TEXT NOT NULL,
      is_window_open INTEGER NOT NULL DEFAULT 1,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_conversations_instance ON conversations(instance_id);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      instance_id TEXT NOT NULL,
      from_me INTEGER NOT NULL,
      type TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      data_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);

    CREATE TABLE IF NOT EXISTS pipelines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      contact_id TEXT NOT NULL,
      stage_id TEXT NOT NULL,
      value REAL NOT NULL DEFAULT 0,
      priority TEXT NOT NULL,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(stage_id);

    CREATE TABLE IF NOT EXISTS automations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL,
      execution_count INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chatbot_config (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webhook_logs (
      id TEXT PRIMARY KEY,
      webhook_id TEXT NOT NULL,
      event TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      timestamp TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      avatar TEXT,
      password_hash TEXT NOT NULL,
      last_login_at TEXT,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_users_email ON auth_users(email);

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      refresh_token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_token ON auth_sessions(token);
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      prefix TEXT NOT NULL,
      key_masked TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_logs (
      id TEXT PRIMARY KEY,
      level TEXT NOT NULL,
      module TEXT NOT NULL,
      message TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      sku TEXT NOT NULL,
      price REAL NOT NULL,
      in_stock INTEGER NOT NULL DEFAULT 1,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS flows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT NOT NULL,
      instance_id TEXT NOT NULL,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wa_provider_messages (
      instance_id TEXT NOT NULL,
      provider_message_id TEXT NOT NULL,
      remote_jid TEXT NOT NULL,
      from_me INTEGER NOT NULL,
      raw_message_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (instance_id, provider_message_id, remote_jid)
    );
    CREATE INDEX IF NOT EXISTS idx_wa_provider_msgs_lookup ON wa_provider_messages(instance_id, provider_message_id);
  `);

  const now = new Date().toISOString();
  const upsertMeta = sqliteDb.prepare(`
    INSERT INTO db_metadata (key, value, os_type, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      os_type = excluded.os_type,
      updated_at = excluded.updated_at
  `);

  upsertMeta.run('os_type', env.osType, env.osType, now);
  upsertMeta.run('os_label', env.osLabel, env.osType, now);
  upsertMeta.run('schema_version', '3.2.0', env.osType, now);
  upsertMeta.run('auto_installed_at', now, env.osType, now);

  // Migração suave: adiciona colunas ausentes em tabelas existentes (sem apagar dados)
  migrateTableColumns(sqliteDb);
}

/**
 * Verifica cada tabela conhecida e adiciona colunas que faltem via ALTER TABLE.
 * Permite atualizar o schema de um banco pré-existente sem recriá-lo.
 */
function migrateTableColumns(sqliteDb: DatabaseSync): void {
  const expectedColumns: Record<string, string[]> = {
    instances: [
      'qr_code TEXT',
      'pairing_code TEXT',
      'last_connected_at TEXT',
      'failure_reason TEXT',
      'battery_level INTEGER',
      'uptime_seconds INTEGER DEFAULT 0',
      'messages_sent INTEGER DEFAULT 0',
      'messages_received INTEGER DEFAULT 0'
    ],
    waba_phone_numbers: [],
    contacts: [],
    conversations: [],
    messages: [],
    pipelines: [],
    leads: [],
    automations: [],
    chatbot_config: [],
    webhooks: [],
    webhook_logs: [],
    users: [],
    auth_users: [],
    auth_sessions: [],
    api_keys: [],
    system_logs: [],
    products: [],
    templates: [],
    flows: [],
    campaigns: [],
    wa_provider_messages: []
  };

  for (const [table, columns] of Object.entries(expectedColumns)) {
    let existing: string[] = [];
    try {
      const rows = sqliteDb.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      existing = rows.map(r => r.name);
    } catch {
      continue;
    }

    for (const colDef of columns) {
      const colName = colDef.split(' ')[0];
      if (!existing.includes(colName)) {
        try {
          sqliteDb.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef}`);
          console.log(`[SQLite Migracao] Adicionada coluna "${colName}" à tabela "${table}"`);
        } catch {
          // Ignora se já existir (condição de corrida) ou outro erro de ALTER
        }
      }
    }
  }
}

export function resolvePersistentStorageDir(preferredDir: string, env: PlatformDetectionResult): string {
  // 1. Respect explicit env override if provided
  const envOverride = process.env.SQLITE_STORAGE_DIR || process.env.WACONNECT_DATA_DIR;
  if (envOverride && envOverride.trim()) {
    const resolved = path.resolve(envOverride.trim());

    // Render Free has no persistent disks. Refuse to silently create this
    // directory on the ephemeral root filesystem when the declared mount is absent.
    if (process.env.RENDER && resolved.startsWith('/var/data/') && !fs.existsSync('/var/data')) {
      throw new Error('Persistent disk is not mounted at /var/data. Refusing to start with ephemeral SQLite and Baileys credentials.');
    }

    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }

  // 2. Try project-local persistent storage directory first
  try {
    if (!fs.existsSync(preferredDir)) {
      fs.mkdirSync(preferredDir, { recursive: true, mode: 0o755 });
    }
    fs.accessSync(preferredDir, fs.constants.W_OK);
    return preferredDir;
  } catch {
    // Fallback to OS-standard persistent directory if project directory is read-only
  }

  try {
    if (env.osType === 'windows') {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      const winDir = path.join(localAppData, 'WAConnect', 'data');
      fs.mkdirSync(winDir, { recursive: true });
      fs.accessSync(winDir, fs.constants.W_OK);
      return winDir;
    }

    const xdgData = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
    const posixDir = path.join(xdgData, 'waconnect', 'data');
    fs.mkdirSync(posixDir, { recursive: true, mode: 0o755 });
    fs.accessSync(posixDir, fs.constants.W_OK);
    return posixDir;
  } catch {
    // Final fallback for restricted/read-only container filesystems
    const tmpDir = path.join(os.tmpdir(), 'waconnect', 'data');
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o755 });
    return tmpDir;
  }
}

export function initializeSqliteEngine(dataDir: string, dbFileName = 'waconnect.sqlite'): {
  sqliteDb: DatabaseSync;
  dbPath: string;
  env: PlatformDetectionResult;
} {
  const initialEnv = detectPlatformEnvironment(dataDir);
  const storageDir = resolvePersistentStorageDir(dataDir, initialEnv);
  const dbPath = path.join(storageDir, dbFileName);
  const env = detectPlatformEnvironment(dbPath);
  const sqliteDb = new DatabaseSync(dbPath);

  applySqliteSchema(sqliteDb, env);

  try {
    fs.writeFileSync(
      path.join(storageDir, 'sqlite-env.json'),
      JSON.stringify(
        {
          osType: env.osType,
          osLabel: env.osLabel,
          platform: env.platform,
          arch: env.arch,
          isWsl: env.isWsl,
          wslDistro: env.wslDistro || null,
          isWindowsMountInWsl: env.isWindowsMountInWsl,
          journalMode: env.recommendedJournalMode,
          storageDir,
          dbPath,
          initializedAt: new Date().toISOString()
        },
        null,
        2
      ),
      'utf-8'
    );
  } catch {
    // ignore metadata manifest error
  }

  console.log(
    `[SQLite Auto-Install] Ambiente detectado: ${env.osLabel} | Armazenamento: ${storageDir} | Modo Journal: ${env.recommendedJournalMode} | Banco: ${dbPath}`
  );

  return { sqliteDb, dbPath, env };
}

export function buildSqliteDiagnostics(
  sqliteDb: DatabaseSync,
  dbPath: string,
  env: PlatformDetectionResult
): SqliteEnvironmentInfo {
  const versionRow = sqliteDb.prepare('SELECT sqlite_version() AS version').get() as { version: string } | undefined;
  const journalRow = sqliteDb.prepare('PRAGMA journal_mode').get() as { journal_mode: string } | undefined;
  const metaRow = sqliteDb
    .prepare(`SELECT value FROM db_metadata WHERE key = 'auto_installed_at'`)
    .get() as { value: string } | undefined;

  let dbExists = false;
  let dbSizeBytes = 0;
  try {
    if (fs.existsSync(dbPath)) {
      dbExists = true;
      dbSizeBytes = fs.statSync(dbPath).size;
    }
  } catch {
    // ignore
  }

  const tables = SQLITE_TABLES.map((tableName) => {
    try {
      const row = sqliteDb.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get() as { count: number };
      return { name: tableName, rows: Number(row?.count || 0) };
    } catch {
      return { name: tableName, rows: 0 };
    }
  });

  return {
    osType: env.osType,
    osLabel: env.osLabel,
    platform: env.platform,
    arch: env.arch,
    nodeVersion: env.nodeVersion,
    release: env.release,
    isWsl: env.isWsl,
    wslDistro: env.wslDistro,
    isWindowsMountInWsl: env.isWindowsMountInWsl,
    sqliteEngine: 'node:sqlite (DatabaseSync Nativo)',
    sqliteVersion: versionRow?.version || '3.x',
    dbPath,
    dbExists,
    dbSizeBytes,
    journalMode: (journalRow?.journal_mode || env.recommendedJournalMode).toUpperCase(),
    autoInstalledAt: metaRow?.value || new Date().toISOString(),
    tables
  };
}
