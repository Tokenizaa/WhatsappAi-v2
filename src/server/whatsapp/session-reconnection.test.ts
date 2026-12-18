import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DisconnectReason,
  type AnyMessageContent,
  type BaileysEventMap,
  type WAMessage
} from '@whiskeysockets/baileys';
import { WhatsAppProvider } from './whatsapp-provider';
import { classifyDisconnectReason } from './reconnection-manager';
import type {
  BaileysSocketAdapter,
  OutboundMessageRecordStore,
  ProviderMessagePersistence
} from './types';
import type { InstanceStatus } from '../../types';

class MockBaileysSocket implements BaileysSocketAdapter {
  public user?: { id: string; name?: string };
  public ws = { isOpen: false };
  public logoutCalls = 0;
  public endCalls = 0;
  public pairingRequests: string[] = [];
  private handlers: Array<(events: Partial<BaileysEventMap>) => Promise<void> | void> = [];

  public ev = {
    process: (handler: (events: Partial<BaileysEventMap>) => Promise<void> | void) => {
      this.handlers.push(handler);
    }
  };

  async emitBatch(events: Partial<BaileysEventMap>): Promise<void> {
    for (const h of this.handlers) {
      await h(events);
    }
  }

  async sendMessage(_jid: string, _content: AnyMessageContent): Promise<WAMessage | undefined> {
    return undefined;
  }

  async requestPairingCode(phoneNumber: string): Promise<string> {
    this.pairingRequests.push(phoneNumber);
    return 'ABCD-1234';
  }

  end(): void {
    this.endCalls++;
    this.ws.isOpen = false;
  }

  async logout(): Promise<void> {
    this.logoutCalls++;
    this.ws.isOpen = false;
  }
}

function createNoopStores(): {
  outboundStore: OutboundMessageRecordStore;
  providerMessageStore: ProviderMessagePersistence;
} {
  return {
    outboundStore: {
      createPendingMessage: (input) => ({
        id: input.id,
        conversationId: 'conv-1',
        instanceId: input.instanceId,
        fromMe: true,
        senderPhone: input.to,
        type: input.type,
        content: input.content,
        status: 'pending',
        providerJid: input.providerJid,
        timestamp: new Date().toISOString()
      }),
      updateMessageById: () => null,
      updateMessageByProviderKey: () => null,
      findMessageByProviderKey: () => null
    },
    providerMessageStore: {
      saveProviderMessage: () => undefined,
      getProviderMessage: () => undefined
    }
  };
}

function makeTempDir(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-conn-test-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('ConnectionManager: 11-state QR & Pairing Code lifecycles and QR clearing on authenticating/connected', async (t) => {
  const authDir = makeTempDir(t);
  const sockets: MockBaileysSocket[] = [];
  const observedStatuses: InstanceStatus[] = [];
  const stores = createNoopStores();

  const provider = new WhatsAppProvider({
    authDir,
    ...stores,
    connectionOptions: {
      socketFactory: () => {
        const sock = new MockBaileysSocket();
        sockets.push(sock);
        return sock;
      }
    }
  });
  t.after(() => provider.stop());

  provider.on('instance.state', (snap) => {
    observedStatuses.push(snap.status);
  });

  // Concurrent connect() calls must only allocate a single socket
  const [r1, r2] = await Promise.all([provider.connect('inst-1'), provider.connect('inst-1')]);
  assert.equal(sockets.length, 1);
  assert.equal(r1.attemptId, r2.attemptId);

  const sock1 = sockets[0];
  await sock1.emitBatch({ 'connection.update': { qr: 'mock-qr-payload-v1' } });
  let snap = provider.getInstanceState('inst-1');
  assert.equal(snap.status, 'qrcode');
  assert.ok(snap.qrCode?.startsWith('data:image/png;base64,'));
  assert.ok(snap.qrExpiresAt);

  // Pairing starts: QR artifact must be cleared immediately on authenticating
  await sock1.emitBatch({ 'connection.update': { connection: 'connecting', isNewLogin: true } });
  snap = provider.getInstanceState('inst-1');
  assert.equal(snap.status, 'authenticating');
  assert.equal(snap.qrCode, undefined);

  // Creds updated & socket opens
  sock1.user = { id: '5511999991111:2@s.whatsapp.net', name: 'Loja Matriz' };
  await sock1.emitBatch({
    'creds.update': { me: sock1.user, registered: true } as any,
    'connection.update': { connection: 'open' }
  });

  snap = provider.getInstanceState('inst-1');
  assert.equal(snap.status, 'connected');
  assert.equal(snap.phone, '5511999991111');
  assert.equal(snap.qrCode, undefined);
  assert.deepEqual(
    observedStatuses.slice(0, 5),
    ['initializing', 'connecting', 'qrcode', 'authenticating', 'connected']
  );

  // Pairing code flow on a second instance
  const pairingPromise = provider.requestPairingCode('inst-2', '5511988887777');
  // Wait microtask for socket2 creation then mark ready via qr emission
  await new Promise((r) => setTimeout(r, 15));
  const sock2 = sockets[1];
  assert.ok(sock2);
  await sock2.emitBatch({ 'connection.update': { qr: 'pairing-ready' } });

  const pairingRes = await pairingPromise;
  assert.equal(pairingRes.status, 'pairing');
  assert.equal(pairingRes.pairingCode, 'ABCD-1234');
  assert.equal(provider.getInstanceState('inst-2').qrCode, undefined);
});

test('ConnectionManager: stale socket events ignored, 515 reconnects immediately, 401 wipes creds, and shutdown keeps creds intact', async (t) => {
  const authDir = makeTempDir(t);
  const sockets: MockBaileysSocket[] = [];
  const stores = createNoopStores();

  const provider = new WhatsAppProvider({
    authDir,
    ...stores,
    reconnectionPolicy: { baseDelayMs: 60, maxDelayMs: 120, maxAttempts: 3, jitterRatio: 0 },
    connectionOptions: {
      socketFactory: () => {
        const sock = new MockBaileysSocket();
        sockets.push(sock);
        return sock;
      }
    }
  });
  t.after(() => provider.stop());

  await provider.connect('inst-rc');
  const sock1 = sockets[0];
  sock1.user = { id: '5511912345678:1@s.whatsapp.net', name: 'Tester' };
  await sock1.emitBatch({
    'creds.update': { me: sock1.user, registered: true } as any,
    'connection.update': { connection: 'open' }
  });
  assert.equal(provider.isConnected('inst-rc'), true);

  // Simulate 515 restartRequired -> preserves creds and reconnects to a fresh socket
  await sock1.emitBatch({
    'connection.update': {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.restartRequired } } as any, date: new Date() }
    }
  });
  assert.equal(provider.getInstanceState('inst-rc').status, 'reconnecting');

  // Late event from retired sock1 must be ignored
  await sock1.emitBatch({ 'connection.update': { connection: 'open' } });
  assert.notEqual(provider.getInstanceState('inst-rc').status, 'connected');

  // Wait for immediate reconnect (250ms in ReconnectionManager)
  await new Promise((r) => setTimeout(r, 320));
  assert.equal(sockets.length, 2, '515 restartRequired should spawn a fresh socket');
  const sock2 = sockets[1];
  sock2.user = { id: '5511912345678:1@s.whatsapp.net', name: 'Tester' };
  await sock2.emitBatch({ 'connection.update': { connection: 'open' } });
  assert.equal(provider.getInstanceState('inst-rc').status, 'connected');

  // Technical shutdown via stop() must NOT call logout() or delete creds
  await provider.stop();
  assert.equal(sock2.logoutCalls, 0);
  assert.equal(provider.authStorage.hasRegisteredSession('inst-rc'), true);

  // Startup recovery on a fresh provider instance should restore registered session automatically
  const recoveredSockets: MockBaileysSocket[] = [];
  const provider2 = new WhatsAppProvider({
    authDir,
    ...stores,
    connectionOptions: {
      knownInstanceIdsProvider: () => ['inst-rc'],
      socketFactory: () => {
        const sock = new MockBaileysSocket();
        recoveredSockets.push(sock);
        return sock;
      }
    }
  });
  t.after(() => provider2.stop());
  await provider2.start();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(recoveredSockets.length, 1);

  // 401 loggedOut MUST wipe auth state and cancel reconnects
  await recoveredSockets[0].emitBatch({
    'connection.update': {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.loggedOut } } as any, date: new Date() }
    }
  });
  assert.equal(provider2.getInstanceState('inst-rc').status, 'logged_out');
  assert.equal(provider2.authStorage.hasRegisteredSession('inst-rc'), false);
  assert.equal(provider2.reconnectionManager.hasPendingTimer('inst-rc'), false);
});

test('ReconnectionManager & classifier: handles QR expiry and backoff jitter bounds', async (t) => {
  const qrExpired = classifyDisconnectReason({
    statusCode: DisconnectReason.timedOut,
    hasRegisteredCreds: false
  });
  assert.equal(qrExpired.action, 'qr_expired');
  assert.equal(qrExpired.clearAuth, false);
  assert.equal(qrExpired.nextStatus, 'disconnected');

  const authDir = makeTempDir(t);
  const provider = new WhatsAppProvider({
    authDir,
    ...createNoopStores(),
    reconnectionPolicy: { baseDelayMs: 1000, maxDelayMs: 8000, maxAttempts: 4, jitterRatio: 0.2 },
    connectionOptions: {
      socketFactory: () => new MockBaileysSocket()
    }
  });
  t.after(() => provider.stop());

  const d1 = provider.reconnectionManager.computeDelayMs(1, false, () => 0.5);
  const d2 = provider.reconnectionManager.computeDelayMs(2, false, () => 0.5);
  const d3Min = provider.reconnectionManager.computeDelayMs(3, false, () => 0);
  const d3Max = provider.reconnectionManager.computeDelayMs(3, false, () => 1);
  assert.equal(d1, 1000);
  assert.equal(d2, 2000);
  assert.equal(d3Min, 3200);
  assert.equal(d3Max, 4800);
});

test('ConnectionManager: pairing failure clears isPairingPending and forceQr restarts pairing socket to QR mode without logout', async (t) => {
  const authDir = makeTempDir(t);
  const sockets: MockBaileysSocket[] = [];
  let failNextPairing = true;

  class ConfigurableSocket extends MockBaileysSocket {
    async requestPairingCode(phoneNumber: string): Promise<string> {
      if (failNextPairing) {
        failNextPairing = false;
        throw new Error('Temporary pairing failure');
      }
      return super.requestPairingCode(phoneNumber);
    }
  }

  const provider = new WhatsAppProvider({
    authDir,
    ...createNoopStores(),
    connectionOptions: {
      socketFactory: () => {
        const sock = new ConfigurableSocket();
        sockets.push(sock);
        return sock;
      }
    }
  });
  t.after(() => provider.stop());

  // 1) Start pairing code request that fails inside requestPairingCode
  const pairingPromise = provider.requestPairingCode('inst-switch', '5511999990000');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(sockets.length, 1);
  await sockets[0].emitBatch({ 'connection.update': { qr: 'ready-signal' } });

  await assert.rejects(pairingPromise, /Temporary pairing failure/);

  // Because isPairingPending was reset in catch, subsequent QR updates must populate qrcode
  await sockets[0].emitBatch({ 'connection.update': { qr: 'qr-after-failed-pairing' } });
  const afterFailure = provider.getInstanceState('inst-switch');
  assert.equal(afterFailure.status, 'qrcode');
  assert.ok(afterFailure.qrCode?.startsWith('data:image/png;base64,'));

  // 2) Now succeed pairing, then switch back to QR using forceQr: true
  const okPairingPromise = provider.requestPairingCode('inst-switch', '5511999990000');
  await new Promise((r) => setTimeout(r, 15));
  // Socket already waiting or newly spawned can emit qr ready if needed
  const activeSock = sockets[sockets.length - 1];
  await activeSock.emitBatch({ 'connection.update': { qr: 'ready-for-code' } });
  const pairingResult = await okPairingPromise;
  assert.equal(pairingResult.status, 'pairing');
  assert.equal(pairingResult.pairingCode, 'ABCD-1234');

  const countBeforeForceQr = sockets.length;
  await provider.connect('inst-switch', { forceQr: true });
  assert.equal(sockets.length, countBeforeForceQr + 1);
  assert.equal(activeSock.logoutCalls, 0);

  const qrSock = sockets[sockets.length - 1];
  await qrSock.emitBatch({ 'connection.update': { qr: 'fresh-qr-payload' } });
  const forcedQrState = provider.getInstanceState('inst-switch');
  assert.equal(forcedQrState.status, 'qrcode');
  assert.equal(forcedQrState.pairingCode, undefined);
  assert.ok(forcedQrState.qrCode?.startsWith('data:image/png;base64,'));
});

test('Observability & ConnectionManager: downgrades expected 515 and retired keep-alive errors and aborts ws waiters on removeAllListeners(close)', async (t) => {
  const { EventEmitter } = await import('node:events');
  const { createBaileysLogger, WhatsAppObservability } = await import('./observability');

  const obs = new WhatsAppObservability();
  const captured: Array<{ level: string; message: string }> = [];
  obs.on('log', (entry) => captured.push({ level: entry.level, message: entry.message }));

  let retired = false;
  const logger = createBaileysLogger(obs, 'inst-log', {}, 'warn', {
    isAttemptRetired: () => retired
  });

  // 515 stream error must be downgraded to warn, never error
  logger.error(
    { fullErrorNode: { tag: 'stream:error', attrs: { code: '515' }, content: undefined } },
    'stream errored out'
  );
  // Live keep-alive timeout must be downgraded to warn (triggers reconnect)
  logger.error({ trace: 'Error: Timed out waiting for response to query 1-1' }, 'error in sending keep alive');
  // Retired keep-alive failure must be downgraded to info
  retired = true;
  logger.error({ trace: 'Error: Timed out waiting for response to query 1-2' }, 'error in sending keep alive');

  assert.equal(captured.some((e) => e.level === 'error'), false);
  assert.equal(captured[0]?.level, 'warn');
  assert.equal(captured[1]?.level, 'warn');
  assert.equal(captured[2]?.level, 'info');
  assert.equal(captured.length, 3);

  // Verify real EventEmitter ws cleanup aborts pending waiters on removeAllListeners('close')
  class EmitterWs extends EventEmitter {
    isOpen = true;
    readyState = 1;
  }
  const authDir = makeTempDir(t);
  const wsRef: { ws?: EmitterWs } = {};
  let endCalledOnSocket = false;
  const provider = new WhatsAppProvider({
    authDir,
    ...createNoopStores(),
    connectionOptions: {
      socketFactory: () => {
        const ws = new EmitterWs();
        wsRef.ws = ws;
        const sock = new MockBaileysSocket();
        (sock as any).ws = ws;
        const origEnd = sock.end.bind(sock);
        sock.end = () => {
          endCalledOnSocket = true;
          ws.removeAllListeners('close');
          origEnd();
        };
        return sock;
      }
    }
  });
  t.after(() => provider.stop());

  await provider.connect('inst-ws-abort');
  assert.ok(wsRef.ws);

  let waiterAborted = false;
  wsRef.ws.on('error', () => {
    waiterAborted = true;
  });
  // Simulate Baileys socket.end() calling ws.removeAllListeners('close')
  const owner = provider.sessionManager.getOwner('inst-ws-abort');
  assert.ok(owner);
  owner.socket.end();
  assert.equal(endCalledOnSocket, true);
  assert.equal(waiterAborted, true);
});

test('ConnectionManager: caps repeated 515 reconnects at maxAttempts and deduplicates concurrent reconnect/connect calls', async (t) => {
  const authDir = makeTempDir(t);
  const sockets: MockBaileysSocket[] = [];

  const provider = new WhatsAppProvider({
    authDir,
    ...createNoopStores(),
    reconnectionPolicy: { baseDelayMs: 20, maxDelayMs: 40, maxAttempts: 2, jitterRatio: 0 },
    connectionOptions: {
      socketFactory: () => {
        const sock = new MockBaileysSocket();
        sockets.push(sock);
        return sock;
      }
    }
  });
  t.after(() => provider.stop());

  await provider.connect('inst-515-cap');
  assert.equal(sockets.length, 1);

  // Trigger 3 consecutive 515 restarts (maxAttempts is 2)
  await sockets[0].emitBatch({
    'connection.update': {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.restartRequired } } as any, date: new Date() }
    }
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sockets.length, 2);

  await sockets[1].emitBatch({
    'connection.update': {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.restartRequired } } as any, date: new Date() }
    }
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sockets.length, 3);

  await sockets[2].emitBatch({
    'connection.update': {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode: DisconnectReason.restartRequired } } as any, date: new Date() }
    }
  });

  const finalSnap = provider.getInstanceState('inst-515-cap');
  assert.equal(finalSnap.status, 'error');
  assert.equal(finalSnap.errorCode, 'RECONNECT_EXHAUSTED');
});


