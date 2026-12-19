import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { AnyMessageContent, BaileysEventMap, WAMessage } from '@whiskeysockets/baileys';
import { createWhatsAppApiRouter } from './api-adapter';
import { EventBus } from './observability';
import { WhatsAppProvider } from './whatsapp-provider';
import { CrmOrchestrator, createDbOutboundStore, createDbProviderMessagePersistence } from '../crm-orchestrator';
import type { ChatMessage, WhatsAppInstance } from '../../types';
import type { BaileysSocketAdapter } from './types';

class HttpMockSocket implements BaileysSocketAdapter {
  public user = { id: '5511999994444:1@s.whatsapp.net', name: 'API Tester' };
  public ws = { isOpen: false };
  public logoutCalls = 0;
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

  async sendMessage(jid: string, _content: AnyMessageContent): Promise<WAMessage | undefined> {
    return {
      key: { id: 'api-msg-1', remoteJid: jid, fromMe: true },
      message: { conversation: 'ok' }
    };
  }

  async requestPairingCode(): Promise<string> {
    return 'ZXCV-9876';
  }

  end(): void {
    this.ws.isOpen = false;
  }

  async logout(): Promise<void> {
    this.logoutCalls++;
    this.ws.isOpen = false;
  }
}

function makeTempDir(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-api-test-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('API Adapter: exposes connect, pairing-code, status, restart, disconnect, and sendMessage contracts cleanly', async (t) => {
  const authDir = makeTempDir(t);
  const sockets: HttpMockSocket[] = [];
  const emittedEvents: Array<{ event: string; data: any }> = [];

  const instances = new Map<string, WhatsAppInstance>([
    [
      'inst-api',
      {
        id: 'inst-api',
        name: 'API Instance',
        provider: 'baileys',
        status: 'disconnected',
        uptimeSeconds: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messagesSent: 0,
        messagesReceived: 0
      }
    ]
  ]);
  const messages = new Map<string, ChatMessage>();
  const rawStore = new Map<string, any>();

  const dbStub: any = {
    getInstances: () => Array.from(instances.values()),
    getInstance: (id: string) => instances.get(id),
    getConversation: (id: string) => {
      const records: Record<string, any> = {
        'conv-disconnected': { id: 'conv-disconnected', instanceId: 'inst-api', contactId: 'c-1', contactPhone: '5511999998888', assignedAgentId: null },
        'conv-invalid-recipient': { id: 'conv-invalid-recipient', instanceId: 'inst-api', contactId: 'c-1', contactPhone: 'LID:999', assignedAgentId: null },
        'conv-send-ok': { id: 'conv-send-ok', instanceId: 'inst-api', contactId: 'c-1', contactPhone: '5511988887777', assignedAgentId: null },
      };
      return records[id];
    },
    createInstance: ({ name, phone }: any) => {
      const id = `inst-${Date.now()}`;
      const rec: WhatsAppInstance = {
        id,
        name,
        phone,
        provider: 'baileys',
        status: 'disconnected',
        uptimeSeconds: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messagesSent: 0,
        messagesReceived: 0
      };
      instances.set(id, rec);
      return rec;
    },
    updateInstance: (id: string, patch: any) => {
      const prev = instances.get(id);
      if (!prev) return null;
      const next = { ...prev, ...patch };
      instances.set(id, next);
      return next;
    },
    deleteInstance: (id: string) => instances.delete(id),
    getMessages: () => Array.from(messages.values()),
    addMessage: (msg: any) => {
      const id = msg.id || `msg-${Date.now()}`;
      const rec: ChatMessage = {
        id,
        conversationId: msg.conversationId || 'conv-1',
        instanceId: msg.instanceId,
        fromMe: msg.fromMe ?? true,
        senderPhone: msg.senderPhone || '',
        type: msg.type || 'text',
        content: msg.content || '',
        status: msg.status || 'pending',
        providerJid: msg.providerJid,
        providerMessageId: msg.providerMessageId,
        timestamp: new Date().toISOString()
      };
      messages.set(id, rec);
      return rec;
    },
    updateMessageById: (id: string, patch: any) => {
      const prev = messages.get(id);
      if (!prev) return null;
      const next = { ...prev, ...patch };
      messages.set(id, next);
      return next;
    },
    findMessageByProviderKey: ({ instanceId, providerMessageId }: any) => {
      for (const m of messages.values()) {
        if (m.instanceId === instanceId && m.providerMessageId === providerMessageId) return m;
      }
      return null;
    },
    updateMessageByProviderKey: () => null,
    findConversationByTarget: () => ({ id: 'conv-1' }),
    findOrCreateContactByIdentity: ({ chatJid, displayPhone }: any) => ({
      id: 'c-1',
      name: displayPhone,
      phone: displayPhone,
      whatsappJid: chatJid,
      tags: []
    }),
    createOrGetConversation: () => ({ id: 'conv-1' }),
    updateConversation: () => null,
    saveProviderMessage: (p: any) => rawStore.set(`${p.instanceId}:${p.providerMessageId}`, p),
    getProviderMessage: () => undefined,
    deleteProviderMessagesByInstance: () => 0,
    recalculateCampaignStats: () => undefined,
    addLog: () => undefined,
    getWebhooks: () => [],
    getProduct: () => undefined
  };

  const eventBus = new EventBus();
  eventBus.on('event', (ev) => emittedEvents.push(ev));

  const provider = new WhatsAppProvider({
    authDir,
    outboundStore: createDbOutboundStore(dbStub),
    providerMessageStore: createDbProviderMessagePersistence(dbStub),
    connectionOptions: {
      socketFactory: () => {
        const s = new HttpMockSocket();
        sockets.push(s);
        return s;
      }
    }
  });
  t.after(() => provider.stop());

  const orchestrator = new CrmOrchestrator(provider, eventBus, dbStub);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = { user: { id: 'admin-1', role: 'super_admin', email: 'admin@test.local' } };
    next();
  });
  app.use('/api', createWhatsAppApiRouter({ provider, db: dbStub, orchestrator }));

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Legacy confirm-pairing route must no longer exist
  const legacyRes = await fetch(`${baseUrl}/api/instances/inst-api/confirm-pairing`, { method: 'POST' });
  assert.equal(legacyRes.status, 404);

  // Chat sends must identify the exact conversation.
  const missingConversation = await fetch(`${baseUrl}/api/messages/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instanceId: 'inst-api', to: '5511999998888', text: 'missing conversation' })
  });
  assert.equal(missingConversation.status, 400);

  // Sending message while disconnected returns HTTP 409
  const sendDisconnected = await fetch(`${baseUrl}/api/messages/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId: 'conv-disconnected', instanceId: 'inst-api', to: '5511999998888', text: 'hi' })
  });
  assert.equal(sendDisconnected.status, 409);

  // Connect returns 202 and triggers QR event via EventBus
  const connectRes = await fetch(`${baseUrl}/api/instances/inst-api/connect`, { method: 'POST' });
  assert.equal(connectRes.status, 202);
  assert.equal(sockets.length, 1);

  await sockets[0].emitBatch({ 'connection.update': { qr: 'qr-api-token' } });
  const statusRes = await fetch(`${baseUrl}/api/instances/inst-api/status`);
  assert.equal(statusRes.status, 200);
  const statusJson = (await statusRes.json()) as any;
  assert.equal(statusJson.status, 'qrcode');
  assert.ok(emittedEvents.some((e) => e.event === 'instance.updated'));

  // Request pairing code validates empty phone (400) and returns code (200)
  const badPairing = await fetch(`${baseUrl}/api/instances/inst-api/pairing-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  assert.equal(badPairing.status, 400);

  const okPairing = await fetch(`${baseUrl}/api/instances/inst-api/pairing-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phoneNumber: '5511999994444' })
  });
  assert.equal(okPairing.status, 200);
  const okPairingJson = (await okPairing.json()) as any;
  assert.equal(okPairingJson.pairingCode, 'ZXCV-9876');
  assert.equal(okPairingJson.status, 'pairing');

  // Open socket and send message
  await sockets[0].emitBatch({
    'creds.update': { me: sockets[0].user, registered: true } as any,
    'connection.update': { connection: 'open' }
  });

  const wrongInstanceRes = await fetch(`${baseUrl}/api/messages/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId: 'conv-send-ok', instanceId: 'another-instance', to: '5511988887777', text: 'wrong instance' })
  });
  assert.equal(wrongInstanceRes.status, 409);

  const wrongRecipientRes = await fetch(`${baseUrl}/api/messages/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId: 'conv-send-ok', instanceId: 'inst-api', to: '5511777776666', text: 'wrong recipient' })
  });
  assert.equal(wrongRecipientRes.status, 409);

  const invalidRecipientRes = await fetch(`${baseUrl}/api/messages/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId: 'conv-invalid-recipient', instanceId: 'inst-api', to: 'LID:999', text: 'nope' })
  });
  assert.equal(invalidRecipientRes.status, 400);

  const sendOk = await fetch(`${baseUrl}/api/messages/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId: 'conv-send-ok', instanceId: 'inst-api', to: '5511988887777', text: 'hello' })
  });
  assert.equal(sendOk.status, 201);
  const sentJson = (await sendOk.json()) as any;
  assert.equal(sentJson.status, 'sent');
  assert.equal(sentJson.providerMessageId, 'api-msg-1');

  // Restart does NOT call logout()
  const restartRes = await fetch(`${baseUrl}/api/instances/inst-api/restart`, { method: 'POST' });
  assert.equal(restartRes.status, 202);
  assert.equal(sockets[0].logoutCalls, 0);

  // Explicit disconnect DOES call logout() and transitions to logged_out
  const discRes = await fetch(`${baseUrl}/api/instances/inst-api/disconnect`, { method: 'POST' });
  assert.equal(discRes.status, 200);
  assert.equal(sockets[1].logoutCalls, 1);
  const finalStatus = await (await fetch(`${baseUrl}/api/instances/inst-api/status`)).json() as any;
  assert.equal(finalStatus.status, 'logged_out');
});
