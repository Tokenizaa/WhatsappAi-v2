import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AuthStorage,
  CorruptAuthStateError,
  InvalidInstanceIdError
} from './auth-storage';

function makeTempDir(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-auth-test-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('AuthStorage: initializes SQLite auth, persists creds across restarts, and keeps instances isolated', async (t) => {
  const baseDir = makeTempDir(t);
  const storage = new AuthStorage(baseDir);

  const sessionA = await storage.openSession('inst-alpha');
  assert.equal(storage.hasRegisteredSession('inst-alpha'), false);

  sessionA.state.creds.me = { id: '5511999998888:1@s.whatsapp.net', name: 'Alpha' };
  sessionA.state.creds.registered = true;
  await sessionA.saveCreds();

  // Serialized Signal key writes including Baileys v7 message-secret
  await Promise.all([
    sessionA.state.keys.set({
      'pre-key': { '1': { private: Buffer.from('priv1'), public: Buffer.from('pub1') } } as any
    }),
    sessionA.state.keys.set({
      'message-secret': { 'msg-1': Buffer.from('secret-32-bytes-placeholder-0001') } as any
    })
  ]);

  await sessionA.close();

  const sessionB = await storage.openSession('inst-beta');
  assert.equal(sessionB.state.creds.me, undefined);
  await sessionB.close();

  // Reopen with a new AuthStorage instance simulating server reboot
  const reopenedStorage = new AuthStorage(baseDir);
  assert.equal(reopenedStorage.hasRegisteredSession('inst-alpha'), true);
  assert.equal(reopenedStorage.hasRegisteredSession('inst-beta'), false);
  assert.deepEqual(reopenedStorage.listPersistedInstanceIds(), ['inst-alpha']);

  const reopenedA = await reopenedStorage.openSession('inst-alpha');
  assert.equal(reopenedA.state.creds.me?.id, '5511999998888:1@s.whatsapp.net');
  assert.equal(reopenedA.state.creds.registered, true);
  const loadedSecrets = await reopenedA.state.keys.get('message-secret', ['msg-1']);
  assert.ok(loadedSecrets['msg-1'], 'message-secret Signal key should survive restart');
  await reopenedA.close();

  // Clearing inst-alpha does not disturb inst-beta directory
  await reopenedStorage.clearAuthState('inst-alpha');
  assert.equal(fs.existsSync(reopenedStorage.resolveInstanceDir('inst-alpha')), false);
  assert.equal(fs.existsSync(reopenedStorage.resolveInstanceDir('inst-beta')), true);
  await reopenedStorage.closeAll();
});

test('AuthStorage: rejects invalid instanceIds and path traversal attempts', (t) => {
  const baseDir = makeTempDir(t);
  const storage = new AuthStorage(baseDir);

  assert.throws(() => storage.resolveInstanceDir('../escape'), InvalidInstanceIdError);
  assert.throws(() => storage.resolveInstanceDir('foo/bar'), InvalidInstanceIdError);
  assert.throws(() => storage.resolveInstanceDir('a'), InvalidInstanceIdError);
  assert.throws(() => storage.resolveInstanceDir('..'), InvalidInstanceIdError);
});

test('AuthStorage: detects corrupted auth JSON and throws CorruptAuthStateError without deleting data', async (t) => {
  const baseDir = makeTempDir(t);
  const storage = new AuthStorage(baseDir);

  const session = await storage.openSession('inst-corrupt');
  session.state.creds.me = { id: '5511988887777@s.whatsapp.net', name: 'CorruptCheck' };
  session.state.creds.registered = true;
  await session.saveCreds();
  const dbPath = session.dbPath;
  await session.close();

  // Inject malformed JSON directly into creds row
  const rawDb = new DatabaseSync(dbPath);
  rawDb.prepare("UPDATE creds SET value = '{not-valid-json' WHERE key = '__creds__'").run();
  rawDb.close();

  await assert.rejects(() => storage.openSession('inst-corrupt'), CorruptAuthStateError);
  assert.equal(fs.existsSync(dbPath), true, 'corrupted SQLite file must not be silently wiped');
});
