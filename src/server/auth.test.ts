import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('Auth & Runtime JWT Secret: generates persistent random secret when JWT_SECRET is unset and signs/verifies tokens', async (t) => {
  const prevStorage = process.env.SQLITE_STORAGE_DIR;
  const prevJwt = process.env.JWT_SECRET;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-auth-test-'));

  process.env.SQLITE_STORAGE_DIR = tmpDir;
  delete process.env.JWT_SECRET;

  t.after(() => {
    if (prevStorage === undefined) delete process.env.SQLITE_STORAGE_DIR;
    else process.env.SQLITE_STORAGE_DIR = prevStorage;
    if (prevJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwt;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const { db } = await import('./db');
  const { generateAccessToken, verifyToken } = await import('./auth');

  const s1 = db.getOrCreateRuntimeJwtSecret();
  const s2 = db.getOrCreateRuntimeJwtSecret();
  assert.equal(s1, s2);
  assert.ok(s1.length >= 64);

  const token = generateAccessToken({
    sub: 'user-1',
    email: 'admin@example.com',
    role: 'super_admin',
    sid: 'sess-1'
  });

  const verified = verifyToken(token);
  assert.ok(verified);
  assert.equal(verified.sub, 'user-1');
  assert.equal(verified.sid, 'sess-1');
  assert.equal(verifyToken(`${token}tamper`), null);
});
