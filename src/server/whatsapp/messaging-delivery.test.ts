import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  WAMessageStatus,
  type AnyMessageContent,
  type BaileysEventMap,
  type WAMessage,
  type WAMessageKey,
  type proto
} from '@whiskeysockets/baileys';
import { EventEmitter } from 'node:events';
import { WhatsAppProvider } from './whatsapp-provider';
import {
  formatWhatsAppAckError,
  parseMessageAckNode,
  shouldTransitionMessageStatus
} from './delivery-tracker';
import { WhatsAppRejectedMessageError } from './message-service';
import { InvalidRecipientError } from './recipient-resolver';
import type { ChatMessage } from '../../types';
import type {
  BaileysSocketAdapter,
  OutboundMessageRecordStore,
  ProviderMessagePersistence,
  WhatsAppInboundMessageEvent
} from './types';

class MessagingMockSocket implements BaileysSocketAdapter {
  public user = { id: '5511999990000:1@s.whatsapp.net', name: 'Sender' };
  public ws = { isOpen: true };
  public sendCalls = 0;
  public sendImpl: (jid: string, content: AnyMessageContent) => Promise<WAMessage | undefined> =
    async (jid) => ({
      key: { id: 'wa-msg-default', remoteJid: jid, fromMe: true },
      message: { conversation: 'hello' }
    });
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

  async sendMessage(jid: string, content: AnyMessageContent): Promise<WAMessage | undefined> {
    this.sendCalls++;
    return this.sendImpl(jid, content);
  }

  async requestPairingCode(): Promise<string> {
    return '0000-0000';
  }

  end(): void {}
  async logout(): Promise<void> {}
}

function createInMemoryStores() {
  const messages = new Map<string, ChatMessage>();
  const rawStore = new Map<string, { fromMe: boolean; remoteJid: string; raw: proto.IMessage }>();

  const outboundStore: OutboundMessageRecordStore = {
    createPendingMessage(input) {
      const record: ChatMessage = {
        id: input.id,
        conversationId: 'conv-test',
        instanceId: input.instanceId,
        fromMe: true,
        senderPhone: input.to,
        type: input.type,
        content: input.content,
        mediaUrl: input.mediaUrl,
        fileName: input.fileName,
        interactiveData: input.interactiveData,
        productData: input.productData,
        campaignId: input.campaignId,
        status: 'pending',
        providerJid: input.providerJid,
        timestamp: new Date().toISOString()
      };
      messages.set(record.id, record);
      return { ...record };
    },
    updateMessageById(id, updates) {
      const existing = messages.get(id);
      if (!existing) return null;
      const next = { ...existing, ...updates };
      messages.set(id, next);
      return { ...next };
    },
    findMessageByProviderKey({ instanceId, providerMessageId, equivalentJids }) {
      for (const msg of messages.values()) {
        if (msg.instanceId !== instanceId || msg.providerMessageId !== providerMessageId) continue;
        if (equivalentJids?.length && msg.providerJid && !equivalentJids.includes(msg.providerJid)) {
          continue;
        }
        return { ...msg };
      }
      return null;
    },
    updateMessageByProviderKey({ instanceId, providerMessageId, equivalentJids, updates }) {
      const found = this.findMessageByProviderKey({ instanceId, providerMessageId, equivalentJids });
      if (!found || (found instanceof Promise)) return null;
      return this.updateMessageById(found.id, updates);
    }
  };

  const providerMessageStore: ProviderMessagePersistence = {
    saveProviderMessage({ instanceId, providerMessageId, remoteJid, fromMe, rawMessage }) {
      rawStore.set(`${instanceId}:${providerMessageId}`, {
        fromMe,
        remoteJid,
        raw: rawMessage
      });
    },
    getProviderMessage(instanceId: string, key: WAMessageKey) {
      if (!key.id) return undefined;
      const row = rawStore.get(`${instanceId}:${key.id}`);
      if (!row) return undefined;
      if (typeof key.fromMe === 'boolean' && row.fromMe !== key.fromMe) return undefined;
      if (key.remoteJid && row.remoteJid !== key.remoteJid) return undefined;
      return row.raw;
    }
  };

  return { messages, outboundStore, providerMessageStore };
}

function makeTempDir(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-msg-test-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('Messaging & DeliveryTracker: correlates real receipts, enforces monotonic states, and replays early receipts', async (t) => {
  const authDir = makeTempDir(t);
  const { messages, outboundStore, providerMessageStore } = createInMemoryStores();
  let capturedSocketConfig: any;
  const mockSock = new MessagingMockSocket();

  const provider = new WhatsAppProvider({
    authDir,
    outboundStore,
    providerMessageStore,
    connectionOptions: {
      socketFactory: (cfg) => {
        capturedSocketConfig = cfg;
        return mockSock;
      }
    }
  });
  t.after(() => provider.stop());

  await provider.connect('inst-m');
  await mockSock.emitBatch({
    'creds.update': { me: mockSock.user, registered: true } as any,
    'connection.update': { connection: 'open' }
  });

  // 1. Standard lifecycle: sent -> delivered -> read, and monotonic regression guard
  mockSock.sendImpl = async (jid) => ({
    key: { id: 'wa-100', remoteJid: jid, fromMe: true },
    message: { conversation: 'Olá cliente' }
  });

  const sent = await provider.sendMessage({
    instanceId: 'inst-m',
    to: '5511999991234',
    type: 'text',
    text: 'Olá cliente'
  });
  assert.equal(sent.status, 'sent');
  assert.equal(sent.providerMessageId, 'wa-100');

  // Verify Baileys getMessage callback resolves persisted raw message cleanly
  const fetchedRaw = await capturedSocketConfig.getMessage({
    id: 'wa-100',
    remoteJid: '5511999991234@s.whatsapp.net',
    fromMe: true
  });
  assert.equal(fetchedRaw?.conversation, 'Olá cliente');
  const mismatchRaw = await capturedSocketConfig.getMessage({
    id: 'wa-100',
    remoteJid: '5511999991234@s.whatsapp.net',
    fromMe: false
  });
  assert.equal(mismatchRaw, undefined);

  await mockSock.emitBatch({
    'messages.update': [
      {
        key: { id: 'wa-100', remoteJid: '5511999991234@s.whatsapp.net', fromMe: true },
        update: { status: WAMessageStatus.DELIVERY_ACK }
      }
    ]
  });
  assert.equal(messages.get(sent.id)?.status, 'delivered');
  assert.ok(messages.get(sent.id)?.deliveredAt);

  await mockSock.emitBatch({
    'message-receipt.update': [
      {
        key: { id: 'wa-100', remoteJid: '5511999991234@s.whatsapp.net', fromMe: true },
        receipt: { userJid: '5511999991234@s.whatsapp.net', readTimestamp: 1730000000 }
      }
    ]
  });
  assert.equal(messages.get(sent.id)?.status, 'read');
  assert.ok(messages.get(sent.id)?.readAt);

  // Stale DELIVERY_ACK must NOT downgrade read -> delivered
  await mockSock.emitBatch({
    'messages.update': [
      {
        key: { id: 'wa-100', remoteJid: '5511999991234@s.whatsapp.net', fromMe: true },
        update: { status: WAMessageStatus.DELIVERY_ACK }
      }
    ]
  });
  assert.equal(messages.get(sent.id)?.status, 'read');
  assert.equal(shouldTransitionMessageStatus('read', 'delivered'), false);

  // 2. Early receipt arriving BEFORE sendMessage resolves must be buffered & applied
  mockSock.sendImpl = async (jid) => {
    await mockSock.emitBatch({
      'messages.update': [
        {
          key: { id: 'wa-early', remoteJid: jid, fromMe: true },
          update: { status: WAMessageStatus.DELIVERY_ACK }
        }
      ]
    });
    return {
      key: { id: 'wa-early', remoteJid: jid, fromMe: true },
      message: { conversation: 'early receipt msg' }
    };
  };

  const earlySent = await provider.sendMessage({
    instanceId: 'inst-m',
    to: '5511999995555',
    type: 'text',
    text: 'early receipt msg'
  });
  assert.equal(earlySent.status, 'delivered');
});

test('Messaging: distinguishes failed vs delivery_unknown (no auto-retry) and processes inbound notify upserts', async (t) => {
  const authDir = makeTempDir(t);
  const { messages, outboundStore, providerMessageStore } = createInMemoryStores();
  const mockSock = new MessagingMockSocket();
  const inboundEvents: WhatsAppInboundMessageEvent[] = [];

  const provider = new WhatsAppProvider({
    authDir,
    outboundStore,
    providerMessageStore,
    connectionOptions: {
      socketFactory: () => mockSock
    }
  });
  t.after(() => provider.stop());
  provider.on('message.inbound', (ev) => inboundEvents.push(ev));

  await provider.connect('inst-e');
  await mockSock.emitBatch({
    'creds.update': { me: mockSock.user, registered: true } as any,
    'connection.update': { connection: 'open' }
  });

  // Pre-send deterministic failure -> failed
  mockSock.sendCalls = 0;
  mockSock.sendImpl = async () => {
    throw new Error('No Signal sessions for recipient');
  };
  await assert.rejects(() =>
    provider.sendMessage({
      instanceId: 'inst-e',
      to: '5511977776666',
      type: 'text',
      text: 'msg fail'
    })
  );
  const failedRecord = Array.from(messages.values()).find((m) => m.content === 'msg fail');
  assert.equal(failedRecord?.status, 'failed');
  assert.equal(mockSock.sendCalls, 1);

  // Ambiguous transport timeout -> delivery_unknown with ZERO automatic retries
  mockSock.sendCalls = 0;
  mockSock.sendImpl = async () => {
    throw new Error('Timed Out waiting for response');
  };
  await assert.rejects(() =>
    provider.sendMessage({
      instanceId: 'inst-e',
      to: '5511977776666',
      type: 'text',
      text: 'msg timeout'
    })
  );
  const unknownRecord = Array.from(messages.values()).find((m) => m.content === 'msg timeout');
  assert.equal(unknownRecord?.status, 'delivery_unknown');
  assert.equal(mockSock.sendCalls, 1, 'must never auto-retry delivery_unknown');

  // Inbound notify upsert preserves LID and ignores append history sync
  await mockSock.emitBatch({
    'messages.upsert': {
      type: 'append',
      messages: [
        {
          key: { id: 'hist-1', remoteJid: '5511900000000@s.whatsapp.net', fromMe: false },
          message: { conversation: 'history should be ignored' }
        }
      ]
    }
  });
  assert.equal(inboundEvents.length, 0);

  await mockSock.emitBatch({
    'messages.upsert': {
      type: 'notify',
      messages: [
        {
          key: { id: 'in-1', remoteJid: '88776655443322@lid', fromMe: false },
          pushName: 'Cliente LID',
          messageTimestamp: 1730000100,
          message: {
            buttonsResponseMessage: {
              selectedButtonId: 'btn-1',
              selectedDisplayText: 'Quero orçamento'
            }
          }
        }
      ]
    }
  });

  assert.equal(inboundEvents.length, 1);
  assert.equal(inboundEvents[0].chatJid, '88776655443322@lid');
  assert.equal(inboundEvents[0].displayPhone, 'LID:88776655443322');
  assert.equal(inboundEvents[0].content, 'Quero orçamento');
});

class AckCapableMockSocket implements BaileysSocketAdapter {
  public user = { id: '5511999990000:1@s.whatsapp.net', name: 'Sender' };
  public ws: NonNullable<BaileysSocketAdapter['ws']> & EventEmitter;
  public sendCalls = 0;
  public lastSentJid: string | null = null;
  public onWhatsAppImpl?: (...phones: string[]) => Promise<Array<{ jid: string; exists: boolean }>>;
  public sendImpl: (jid: string, content: AnyMessageContent) => Promise<WAMessage | undefined> =
    async (jid) => ({
      key: { id: 'ack-msg-1', remoteJid: jid, fromMe: true },
      message: { conversation: 'ok' }
    });
  private handlers: Array<(events: Partial<BaileysEventMap>) => Promise<void> | void> = [];

  constructor() {
    const emitter = new EventEmitter() as NonNullable<BaileysSocketAdapter['ws']> & EventEmitter;
    emitter.isOpen = true;
    this.ws = emitter;
  }

  public ev = {
    process: (handler: (events: Partial<BaileysEventMap>) => Promise<void> | void) => {
      this.handlers.push(handler);
    }
  };

  async onWhatsApp(...phones: string[]): Promise<Array<{ jid: string; exists: boolean }>> {
    if (this.onWhatsAppImpl) {
      return this.onWhatsAppImpl(...phones);
    }
    return phones.slice(0, 1).map((p) => ({ jid: p, exists: true }));
  }

  async emitBatch(events: Partial<BaileysEventMap>): Promise<void> {
    for (const h of this.handlers) {
      await h(events);
    }
  }

  async sendMessage(jid: string, content: AnyMessageContent): Promise<WAMessage | undefined> {
    this.sendCalls++;
    this.lastSentJid = jid;
    return this.sendImpl(jid, content);
  }

  async requestPairingCode(): Promise<string> {
    return '0000-0000';
  }

  end(): void {}
  async logout(): Promise<void> {}
}

test('Messaging: validates phone via onWhatsApp, waits for server ACK, and surfaces NACK/timeout failures', async (t) => {
  assert.deepEqual(
    parseMessageAckNode({
      tag: 'ack',
      attrs: { class: 'message', id: 'm-ack', from: '5511999991111@s.whatsapp.net', error: '463' }
    })?.errorCode,
    '463'
  );
  assert.match(formatWhatsAppAckError('479'), /479/);

  const authDir = makeTempDir(t);
  const { messages, outboundStore, providerMessageStore } = createInMemoryStores();
  const sock = new AckCapableMockSocket();

  const provider = new WhatsAppProvider({
    authDir,
    outboundStore,
    providerMessageStore,
    messageOptions: { serverAckTimeoutMs: 60 },
    connectionOptions: {
      socketFactory: () => sock
    }
  });
  t.after(() => provider.stop());

  await provider.connect('inst-ack');
  await sock.emitBatch({
    'creds.update': { me: sock.user, registered: true } as any,
    'connection.update': { connection: 'open' }
  });

  // 1. Unregistered phone must reject BEFORE calling sendMessage
  sock.onWhatsAppImpl = async () => [];
  sock.sendCalls = 0;
  await assert.rejects(
    () =>
      provider.sendMessage({
        instanceId: 'inst-ack',
        to: '5511900000000',
        type: 'text',
        text: 'unregistered'
      }),
    InvalidRecipientError
  );
  assert.equal(sock.sendCalls, 0);

  // 2. Brazilian 9th digit canonicalization + clean server ACK -> sent to canonical JID
  sock.onWhatsAppImpl = async () => [{ jid: '551187654321@s.whatsapp.net', exists: true }];
  sock.sendImpl = async (jid) => {
    setTimeout(() => {
      sock.ws.emit('CB:ack,class:message', {
        tag: 'ack',
        attrs: { class: 'message', id: 'wa-canon-1', from: jid }
      });
    }, 10);
    return {
      key: { id: 'wa-canon-1', remoteJid: jid, fromMe: true },
      message: { conversation: 'oi brasil' }
    };
  };

  const sentCanon = await provider.sendMessage({
    instanceId: 'inst-ack',
    to: '5511987654321',
    type: 'text',
    text: 'oi brasil'
  });
  assert.equal(sock.lastSentJid, '551187654321@s.whatsapp.net');
  assert.equal(sentCanon.providerJid, '551187654321@s.whatsapp.net');
  assert.equal(sentCanon.status, 'sent');

  // 3. Server NACK (error="463") after sendNode must reject and mark failed (never sent)
  sock.onWhatsAppImpl = async (first) => [{ jid: first, exists: true }];
  sock.sendImpl = async (jid) => {
    setTimeout(() => {
      sock.ws.emit('CB:ack,class:message', {
        tag: 'ack',
        attrs: { class: 'message', id: 'wa-nack-463', from: jid, error: '463' }
      });
    }, 10);
    return {
      key: { id: 'wa-nack-463', remoteJid: jid, fromMe: true },
      message: { conversation: 'blocked send' }
    };
  };

  await assert.rejects(
    () =>
      provider.sendMessage({
        instanceId: 'inst-ack',
        to: '5511988887777',
        type: 'text',
        text: 'blocked send'
      }),
    (err: unknown) => err instanceof WhatsAppRejectedMessageError && err.ackCode === '463'
  );
  const nackRecord = Array.from(messages.values()).find((m) => m.content === 'blocked send');
  assert.equal(nackRecord?.status, 'failed');
  assert.match(nackRecord?.deliveryError || '', /463/);

  // 4. Missing server ACK within timeout -> marks delivery_unknown and rejects
  sock.sendImpl = async (jid) => ({
    key: { id: 'wa-no-ack', remoteJid: jid, fromMe: true },
    message: { conversation: 'silent drop' }
  });
  await assert.rejects(
    () =>
      provider.sendMessage({
        instanceId: 'inst-ack',
        to: '5511988887777',
        type: 'text',
        text: 'silent drop'
      }),
    /não confirmou o recebimento/
  );
  const timeoutRecord = Array.from(messages.values()).find((m) => m.content === 'silent drop');
  assert.equal(timeoutRecord?.status, 'delivery_unknown');
});
