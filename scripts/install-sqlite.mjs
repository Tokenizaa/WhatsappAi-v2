#!/usr/bin/env node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';

function detectOs() {
  const platform = process.platform;
  const release = os.release();

  if (platform === 'win32') {
    return {
      osType: 'windows',
      osLabel: `Windows (${release})`,
      isWsl: false,
      isDrvFs: false,
      journalMode: 'WAL'
    };
  }

  if (platform === 'linux') {
    let procVersion = '';
    let osRelease = '';
    try {
      if (fs.existsSync('/proc/version')) {
        procVersion = fs.readFileSync('/proc/version', 'utf-8').toLowerCase();
      }
      if (fs.existsSync('/proc/sys/kernel/osrelease')) {
        osRelease = fs.readFileSync('/proc/sys/kernel/osrelease', 'utf-8').toLowerCase();
      }
    } catch {
      // ignore
    }

    const isWsl =
      Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) ||
      procVersion.includes('microsoft') ||
      procVersion.includes('wsl') ||
      osRelease.includes('microsoft') ||
      osRelease.includes('wsl') ||
      release.toLowerCase().includes('microsoft');

    if (isWsl) {
      const distro = process.env.WSL_DISTRO_NAME || 'WSL Linux';
      const isDrvFs = /^\/mnt\/[a-zA-Z](\/|$)/.test(process.cwd());
      return {
        osType: 'wsl',
        osLabel: `Linux (WSL - ${distro})`,
        wslDistro: distro,
        isWsl: true,
        isDrvFs,
        journalMode: isDrvFs ? 'DELETE' : 'WAL'
      };
    }

    return {
      osType: 'linux',
      osLabel: `Linux Nativo (${release})`,
      isWsl: false,
      isDrvFs: false,
      journalMode: 'WAL'
    };
  }

  return {
    osType: platform,
    osLabel: `${platform} (${release})`,
    isWsl: false,
    isDrvFs: false,
    journalMode: 'WAL'
  };
}

function resolveStorageDir(env) {
  const override = process.env.SQLITE_STORAGE_DIR || process.env.WACONNECT_DATA_DIR;
  if (override && override.trim()) {
    const dir = path.resolve(override.trim());
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  const localData = path.resolve(process.cwd(), 'data');
  try {
    if (!fs.existsSync(localData)) {
      fs.mkdirSync(localData, { recursive: true, mode: 0o755 });
    }
    fs.accessSync(localData, fs.constants.W_OK);
    return localData;
  } catch {
    // Fallback to OS standard persistent location
  }

  if (env.osType === 'windows') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const dir = path.join(base, 'WAConnect', 'data');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  const dir = path.join(base, 'waconnect', 'data');
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  return dir;
}

function checkCliSqlite(osType) {
  try {
    const cmd = osType === 'windows' ? 'where sqlite3' : 'which sqlite3';
    const result = execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    return result || null;
  } catch {
    return null;
  }
}

async function main() {
  console.log('==============================================================');
  console.log('  WA Connect — Inicializador Persistente SQLite Cross-OS      ');
  console.log('==============================================================');

  const env = detectOs();
  console.log(`[1/5] Sistema Detectado : ${env.osLabel}`);
  console.log(`[1/5] Arquitetura       : ${process.arch} | Node ${process.version}`);
  if (env.isWsl) {
    console.log(
      `[1/5] Modo WSL          : ${
        env.isDrvFs
          ? 'Montagem Windows (/mnt/*) -> Journal DELETE seguro contra locks DrvFs'
          : 'Sistema ext4 nativo -> Journal WAL habilitado'
      }`
    );
  }

  let DatabaseSync;
  try {
    const sqliteMod = await import('node:sqlite');
    DatabaseSync = sqliteMod.DatabaseSync;
    console.log('[2/5] Driver SQLite     : node:sqlite nativo disponível!');
  } catch (err) {
    console.error('[ERRO] Driver node:sqlite indisponível nesta versão do Node.js:', err.message);
    console.error('       Recomendado Node.js >= 22.5.0.');
    process.exit(1);
  }

  const cliPath = checkCliSqlite(env.osType);
  if (cliPath) {
    console.log(`[2/5] SQLite3 CLI       : Encontrado em ${cliPath}`);
  } else {
    console.log('[2/5] SQLite3 CLI       : Não obrigatório (driver embutido ativo).');
    if (env.osType === 'windows') {
      console.log('      Dica Windows      : winget install SQLite.SQLite');
    } else if (env.osType === 'wsl' || env.osType === 'linux') {
      console.log('      Dica Linux/WSL    : sudo apt-get update && sudo apt-get install -y sqlite3');
    }
  }

  const storageDir = resolveStorageDir(env);
  const dbPath = path.join(storageDir, 'waconnect.sqlite');
  const db = new DatabaseSync(dbPath);

  db.exec(`PRAGMA busy_timeout = 5000;`);
  db.exec(`PRAGMA journal_mode = ${env.journalMode};`);
  db.exec(`PRAGMA synchronous = NORMAL;`);
  db.exec(`PRAGMA foreign_keys = ON;`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS db_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL, os_type TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS instances (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, phone TEXT, status TEXT NOT NULL, waba_id TEXT, phone_number_id TEXT, is_official_verified INTEGER DEFAULT 0, quality_rating TEXT, messaging_limit TEXT, profile_name TEXT, profile_pic_url TEXT, data_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS waba_phone_numbers (id TEXT PRIMARY KEY, waba_id TEXT NOT NULL, phone_number_id TEXT NOT NULL, display_phone_number TEXT NOT NULL, verified_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', inbound_capable INTEGER NOT NULL DEFAULT 1, inbound_status TEXT NOT NULL DEFAULT 'enabled', throughput_limit TEXT NOT NULL DEFAULT '80 msgs/s', quality_rating TEXT NOT NULL DEFAULT 'GREEN', messaging_limit TEXT NOT NULL DEFAULT 'TIER_10K', linked_baileys_instance_id TEXT, profile_name TEXT NOT NULL, profile_pic_url TEXT, profile_description TEXT, last_baileys_sync_at TEXT, data_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_waba_phones_waba_id ON waba_phone_numbers(waba_id);
    CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT, company TEXT, opt_in_status TEXT NOT NULL, data_json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(phone);
    CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, instance_id TEXT NOT NULL, contact_id TEXT NOT NULL, contact_phone TEXT NOT NULL, status TEXT NOT NULL, is_window_open INTEGER NOT NULL DEFAULT 1, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_conversations_instance ON conversations(instance_id);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, instance_id TEXT NOT NULL, from_me INTEGER NOT NULL, type TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL, timestamp TEXT NOT NULL, data_json TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
    CREATE TABLE IF NOT EXISTS pipelines (id TEXT PRIMARY KEY, name TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, title TEXT NOT NULL, contact_id TEXT NOT NULL, stage_id TEXT NOT NULL, value REAL NOT NULL DEFAULT 0, priority TEXT NOT NULL, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(stage_id);
    CREATE TABLE IF NOT EXISTS automations (id TEXT PRIMARY KEY, title TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, trigger_type TEXT NOT NULL, execution_count INTEGER NOT NULL DEFAULT 0, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chatbot_config (id TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS webhooks (id TEXT PRIMARY KEY, url TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS webhook_logs (id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL, event TEXT NOT NULL, status_code INTEGER NOT NULL, timestamp TEXT NOT NULL, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, name TEXT NOT NULL, prefix TEXT NOT NULL, key_masked TEXT NOT NULL, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS system_logs (id TEXT PRIMARY KEY, level TEXT NOT NULL, module TEXT NOT NULL, message TEXT NOT NULL, timestamp TEXT NOT NULL, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, title TEXT NOT NULL, sku TEXT NOT NULL, price REAL NOT NULL, in_stock INTEGER NOT NULL DEFAULT 1, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS flows (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL, data_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, instance_id TEXT NOT NULL, data_json TEXT NOT NULL);
  `);

  const now = new Date().toISOString();
  const upsertMeta = db.prepare(`
    INSERT INTO db_metadata (key, value, os_type, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, os_type = excluded.os_type, updated_at = excluded.updated_at
  `);
  upsertMeta.run('os_type', env.osType, env.osType, now);
  upsertMeta.run('os_label', env.osLabel, env.osType, now);
  upsertMeta.run('cli_installed_at', now, env.osType, now);

  const version = db.prepare('SELECT sqlite_version() AS v').get();
  db.close();

  fs.writeFileSync(
    path.join(storageDir, 'sqlite-env.json'),
    JSON.stringify(
      {
        osType: env.osType,
        osLabel: env.osLabel,
        platform: process.platform,
        arch: process.arch,
        isWsl: env.isWsl,
        wslDistro: env.wslDistro || null,
        isWindowsMountInWsl: env.isDrvFs,
        journalMode: env.journalMode,
        storageDir,
        dbPath,
        initializedAt: now
      },
      null,
      2
    ),
    'utf-8'
  );

  console.log(`[3/5] Storage Dir       : ${storageDir}`);
  console.log(`[4/5] Banco SQLite      : ${dbPath}`);
  console.log(`[5/5] Versão & Schema   : SQLite v${version?.v || '3.x'} | 19 tabelas prontas (${env.journalMode})`);
  console.log('==============================================================');
  console.log('  ✅ SQLite persistente inicializado e configurado com sucesso!');
  console.log('==============================================================');
}

main().catch((err) => {
  console.error('[FALHA] Erro ao inicializar SQLite:', err);
  process.exit(1);
});
