import fs from 'fs';
import path from 'path';
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import {
  BufferJSON,
  initAuthCreds,
  makeCacheableSignalKeyStore,
  proto,
  useSqliteAuthState,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataTypeMap,
  type SignalKeyStore
} from '@whiskeysockets/baileys';
import type { BaileysLogger } from './types';

const require = createRequire(import.meta.url);
const getDatabaseSync = (): typeof import('node:sqlite').DatabaseSync =>
  (require('node:sqlite') as typeof import('node:sqlite')).DatabaseSync;

const INSTANCE_ID_PATTERN = /^[a-zA-Z0-9_-]{2,80}$/;
export const CREDS_ENTRY_KEY = '__creds__';

export class CorruptAuthStateError extends Error {
  public readonly code = 'CORRUPT_AUTH_STATE';
  constructor(instanceId: string, cause?: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause || 'erro desconhecido');
    super(`Estado de autenticação corrompido para instância "${instanceId}": ${reason}`);
    this.name = 'CorruptAuthStateError';
  }
}

export class InvalidInstanceIdError extends Error {
  public readonly code = 'INVALID_INSTANCE_ID';
  constructor(instanceId: string) {
    super(`Identificador de instância inválido para armazenamento: "${instanceId}"`);
    this.name = 'InvalidInstanceIdError';
  }
}

class AsyncWriteQueue {
  private tail: Promise<void> = Promise.resolve();

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }
}

export interface RemoteAuthStateBackend {
  readEntry(instanceId: string, entryKey: string): Promise<string | null>;
  readEntries(instanceId: string, entryKeys: string[]): Promise<Map<string, string>>;
  writeEntries(
    instanceId: string,
    entries: Array<{ entryKey: string; valueJson: string | null }>
  ): Promise<void>;
  listEntries(
    instanceId: string,
    keyPrefix?: string
  ): Promise<Array<{ entryKey: string; valueJson: string }>>;
  clearSignalKeys(instanceId: string): Promise<void>;
  clearInstance(instanceId: string): Promise<void>;
  hasRegisteredSession(instanceId: string): Promise<boolean>;
  listRegisteredInstanceIds(): Promise<string[]>;
}

export interface OpenedAuthSession {
  instanceId: string;
  dbPath: string;
  state: AuthenticationState;
  socketAuthState: AuthenticationState;
  saveCreds: () => Promise<void>;
  close: () => Promise<void>;
}

export interface AuthStorageOptions {
  baseDir?: string;
  remoteBackend?: RemoteAuthStateBackend;
}

export class AuthStorage {
  private readonly baseDir: string;
  private readonly remoteBackend?: RemoteAuthStateBackend;
  private readonly writeQueues = new Map<string, AsyncWriteQueue>();
  private readonly activeHandles = new Map<string, OpenedAuthSession>();

  constructor(optionsOrDir?: string | AuthStorageOptions) {
    const opts: AuthStorageOptions =
      typeof optionsOrDir === 'string'
        ? { baseDir: optionsOrDir }
        : optionsOrDir || {};

    this.remoteBackend = opts.remoteBackend;

    if (opts.baseDir) {
      const resolved = path.resolve(opts.baseDir);
      fs.mkdirSync(resolved, { recursive: true, mode: 0o755 });
      this.baseDir = resolved;
    } else if (this.remoteBackend) {
      this.baseDir = path.resolve(process.cwd(), 'data', 'wa-sessions');
    } else {
      const configuredRoot = process.env.SQLITE_STORAGE_DIR?.trim()
        ? path.resolve(process.env.SQLITE_STORAGE_DIR.trim())
        : path.resolve(process.cwd(), 'data');
      const sessionsDir = path.resolve(configuredRoot, 'wa-sessions');
      fs.mkdirSync(sessionsDir, { recursive: true, mode: 0o755 });
      this.baseDir = sessionsDir;
    }
  }

  getBaseDir(): string {
    return this.baseDir;
  }

  isRemoteBackend(): boolean {
    return Boolean(this.remoteBackend);
  }

  assertValidInstanceId(instanceId: string): void {
    if (!INSTANCE_ID_PATTERN.test(instanceId)) {
      throw new InvalidInstanceIdError(instanceId);
    }
  }

  resolveInstanceDir(instanceId: string): string {
    this.assertValidInstanceId(instanceId);
    const baseResolved = path.resolve(this.baseDir);
    const targetDir = path.resolve(baseResolved, instanceId);
    if (!targetDir.startsWith(baseResolved + path.sep)) {
      throw new InvalidInstanceIdError(instanceId);
    }
    return targetDir;
  }

  resolveAuthDbPath(instanceId: string): string {
    return path.join(this.resolveInstanceDir(instanceId), 'auth.sqlite');
  }

  private getWriteQueue(instanceId: string): AsyncWriteQueue {
    let queue = this.writeQueues.get(instanceId);
    if (!queue) {
      queue = new AsyncWriteQueue();
      this.writeQueues.set(instanceId, queue);
    }
    return queue;
  }

  private verifyExistingAuthIntegrity(instanceId: string, dbPath: string): void {
    if (!fs.existsSync(dbPath)) return;

    let probe: DatabaseSync | null = null;
    try {
      const SqliteDatabase = getDatabaseSync();
      probe = new SqliteDatabase(dbPath);
      const tableCheck = probe
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='creds'")
        .get() as { name?: string } | undefined;

      if (tableCheck?.name === 'creds') {
        const row = probe
          .prepare("SELECT value FROM creds WHERE key = '__creds__'")
          .get() as { value?: string } | undefined;
        if (row && typeof row.value === 'string') {
          JSON.parse(row.value, BufferJSON.reviver);
        }
      }

      const keyTableCheck = probe
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='signal_keys'")
        .get() as { name?: string } | undefined;
      if (keyTableCheck?.name === 'signal_keys') {
        for (const row of probe.prepare('SELECT id, value FROM signal_keys LIMIT 25').iterate() as Iterable<{
          id: string;
          value: string;
        }>) {
          JSON.parse(row.value, BufferJSON.reviver);
        }
      }
    } catch (err) {
      throw new CorruptAuthStateError(instanceId, err);
    } finally {
      try {
        probe?.close();
      } catch {
        // ignore close failure on probe
      }
    }
  }

  async openSession(instanceId: string, logger?: BaileysLogger): Promise<OpenedAuthSession> {
    this.assertValidInstanceId(instanceId);
    const existing = this.activeHandles.get(instanceId);
    if (existing) {
      await existing.close();
    }

    if (this.remoteBackend) {
      return this.openRemoteSession(instanceId, this.remoteBackend, logger);
    }

    const instanceDir = this.resolveInstanceDir(instanceId);
    fs.mkdirSync(instanceDir, { recursive: true, mode: 0o755 });
    const dbPath = this.resolveAuthDbPath(instanceId);

    this.verifyExistingAuthIntegrity(instanceId, dbPath);

    let sqliteAuth: Awaited<ReturnType<typeof useSqliteAuthState>>;
    try {
      sqliteAuth = await useSqliteAuthState({ dbPath });
    } catch (err) {
      throw new CorruptAuthStateError(instanceId, err);
    }

    const queue = this.getWriteQueue(instanceId);
    const wrappedKeys: SignalKeyStore = {
      get: (type, ids) => sqliteAuth.state.keys.get(type, ids),
      set: (data) => queue.enqueue(() => Promise.resolve(sqliteAuth.state.keys.set(data))),
      clear: sqliteAuth.state.keys.clear
        ? () => queue.enqueue(() => Promise.resolve(sqliteAuth.state.keys.clear!()))
        : undefined,
      list: sqliteAuth.state.keys.list
        ? (type) => sqliteAuth.state.keys.list!(type)
        : undefined,
      listIds: sqliteAuth.state.keys.listIds
        ? (type) => sqliteAuth.state.keys.listIds!(type)
        : undefined
    };

    const cachedKeys = makeCacheableSignalKeyStore(wrappedKeys, logger);
    const socketAuthState: AuthenticationState = {
      creds: sqliteAuth.state.creds,
      keys: cachedKeys
    };

    let closed = false;
    const session: OpenedAuthSession = {
      instanceId,
      dbPath,
      state: {
        creds: sqliteAuth.state.creds,
        keys: wrappedKeys
      },
      socketAuthState,
      saveCreds: async () => {
        if (closed) return;
        await queue.enqueue(() => sqliteAuth.saveCreds());
      },
      close: async () => {
        if (closed) return;
        await queue.enqueue(async () => {
          if (closed) return;
          closed = true;
          sqliteAuth.close();
          if (this.activeHandles.get(instanceId) === session) {
            this.activeHandles.delete(instanceId);
          }
        });
      }
    };

    this.activeHandles.set(instanceId, session);
    return session;
  }

  private async openRemoteSession(
    instanceId: string,
    backend: RemoteAuthStateBackend,
    logger?: BaileysLogger
  ): Promise<OpenedAuthSession> {
    const queue = this.getWriteQueue(instanceId);

    const rawCreds = await backend.readEntry(instanceId, CREDS_ENTRY_KEY);
    let creds: AuthenticationCreds;
    if (rawCreds) {
      try {
        creds = JSON.parse(rawCreds, BufferJSON.reviver) as AuthenticationCreds;
      } catch (err) {
        throw new CorruptAuthStateError(instanceId, err);
      }
    } else {
      creds = initAuthCreds();
    }

    const wrappedKeys: SignalKeyStore = {
      get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
        const result: { [id: string]: SignalDataTypeMap[T] } = {};
        if (!ids.length) return result;

        const entryKeys = ids.map((id) => `${type}:${id}`);
        const rows = await backend.readEntries(instanceId, entryKeys);
        for (const id of ids) {
          const raw = rows.get(`${type}:${id}`);
          if (!raw) continue;
          let value: unknown;
          try {
            value = JSON.parse(raw, BufferJSON.reviver);
          } catch (err) {
            throw new CorruptAuthStateError(instanceId, err);
          }
          if (type === 'app-state-sync-key' && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(value as Record<string, unknown>);
          }
          result[id] = value as SignalDataTypeMap[T];
        }
        return result;
      },
      set: async (data) => {
        await queue.enqueue(async () => {
          const batch: Array<{ entryKey: string; valueJson: string | null }> = [];
          for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
            const categoryMap = data[category];
            if (!categoryMap) continue;
            for (const id of Object.keys(categoryMap)) {
              const val = categoryMap[id];
              const entryKey = `${String(category)}:${id}`;
              if (val === null || val === undefined) {
                batch.push({ entryKey, valueJson: null });
              } else {
                batch.push({
                  entryKey,
                  valueJson: JSON.stringify(val, BufferJSON.replacer)
                });
              }
            }
          }
          if (batch.length > 0) {
            await backend.writeEntries(instanceId, batch);
          }
        });
      },
      clear: async () => {
        await queue.enqueue(() => backend.clearSignalKeys(instanceId));
      },
      list: <T extends keyof SignalDataTypeMap>(
        type: T
      ): AsyncIterable<readonly [string, SignalDataTypeMap[T]]> => ({
        [Symbol.asyncIterator]: async function* () {
          const prefix = `${String(type)}:`;
          const rows = await backend.listEntries(instanceId, prefix);
          for (const row of rows) {
            let value: unknown = JSON.parse(row.valueJson, BufferJSON.reviver);
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value as Record<string, unknown>);
            }
            yield [row.entryKey.slice(prefix.length), value as SignalDataTypeMap[T]] as const;
          }
        }
      }),
      listIds: <T extends keyof SignalDataTypeMap>(type: T): AsyncIterable<string> => ({
        [Symbol.asyncIterator]: async function* () {
          const prefix = `${String(type)}:`;
          const rows = await backend.listEntries(instanceId, prefix);
          for (const row of rows) {
            yield row.entryKey.slice(prefix.length);
          }
        }
      })
    };

    const cachedKeys = makeCacheableSignalKeyStore(wrappedKeys, logger);
    const socketAuthState: AuthenticationState = {
      creds,
      keys: cachedKeys
    };

    let closed = false;
    const session: OpenedAuthSession = {
      instanceId,
      dbPath: `postgres://wa_auth_states/${instanceId}`,
      state: {
        creds,
        keys: wrappedKeys
      },
      socketAuthState,
      saveCreds: async () => {
        if (closed) return;
        await queue.enqueue(async () => {
          if (closed) return;
          await backend.writeEntries(instanceId, [
            {
              entryKey: CREDS_ENTRY_KEY,
              valueJson: JSON.stringify(creds, BufferJSON.replacer)
            }
          ]);
        });
      },
      close: async () => {
        if (closed) return;
        await queue.enqueue(async () => {
          closed = true;
          if (this.activeHandles.get(instanceId) === session) {
            this.activeHandles.delete(instanceId);
          }
        });
      }
    };

    this.activeHandles.set(instanceId, session);
    return session;
  }

  async hasRegisteredSessionAsync(instanceId: string): Promise<boolean> {
    if (this.remoteBackend) {
      const active = this.activeHandles.get(instanceId);
      if (active) {
        return Boolean(active.state.creds.me?.id || active.state.creds.registered);
      }
      return this.remoteBackend.hasRegisteredSession(instanceId);
    }
    return this.hasRegisteredSession(instanceId);
  }

  hasRegisteredSession(instanceId: string): boolean {
    if (this.remoteBackend) {
      const active = this.activeHandles.get(instanceId);
      return Boolean(active?.state.creds.me?.id || active?.state.creds.registered);
    }

    let dbPath: string;
    try {
      dbPath = this.resolveAuthDbPath(instanceId);
    } catch {
      return false;
    }

    if (!fs.existsSync(dbPath)) return false;

    const active = this.activeHandles.get(instanceId);
    if (active) {
      return Boolean(active.state.creds.me?.id || active.state.creds.registered);
    }

    let probe: DatabaseSync | null = null;
    try {
      const SqliteDatabase = getDatabaseSync();
      probe = new SqliteDatabase(dbPath);
      const tableCheck = probe
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='creds'")
        .get() as { name?: string } | undefined;
      if (tableCheck?.name !== 'creds') return false;

      const row = probe
        .prepare("SELECT value FROM creds WHERE key = '__creds__'")
        .get() as { value?: string } | undefined;
      if (!row?.value) return false;

      const parsed = JSON.parse(row.value, BufferJSON.reviver) as {
        me?: { id?: string };
        registered?: boolean;
      };
      return Boolean(parsed?.me?.id || parsed?.registered);
    } catch {
      return false;
    } finally {
      try {
        probe?.close();
      } catch {
        // ignore
      }
    }
  }

  async listPersistedInstanceIdsAsync(): Promise<string[]> {
    if (this.remoteBackend) {
      return this.remoteBackend.listRegisteredInstanceIds();
    }
    return this.listPersistedInstanceIds();
  }

  listPersistedInstanceIds(): string[] {
    if (this.remoteBackend) {
      return Array.from(this.activeHandles.keys()).filter((id) => this.hasRegisteredSession(id));
    }
    if (!fs.existsSync(this.baseDir)) return [];
    const entries = fs.readdirSync(this.baseDir, { withFileTypes: true });
    const ids: string[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!INSTANCE_ID_PATTERN.test(entry.name)) continue;
      if (this.hasRegisteredSession(entry.name)) {
        ids.push(entry.name);
      }
    }
    return ids;
  }

  async clearAuthState(instanceId: string): Promise<void> {
    const active = this.activeHandles.get(instanceId);
    if (active) {
      await active.close();
    }
    const queue = this.getWriteQueue(instanceId);
    await queue.enqueue(async () => {
      if (this.remoteBackend) {
        await this.remoteBackend.clearInstance(instanceId);
        return;
      }
      const instanceDir = this.resolveInstanceDir(instanceId);
      if (fs.existsSync(instanceDir)) {
        fs.rmSync(instanceDir, { recursive: true, force: true });
      }
    });
  }

  async closeAll(): Promise<void> {
    const open = Array.from(this.activeHandles.values());
    await Promise.all(open.map((handle) => handle.close().catch(() => undefined)));
  }
}
