import {
  WAMessageStatus,
  type MessageUserReceiptUpdate,
  type WAMessageKey,
  type WAMessageUpdate,
  type proto
} from '@whiskeysockets/baileys';
import type { ChatMessage, MessageStatus } from '../../types';
import type { RecipientResolver } from './recipient-resolver';
import type { WhatsAppObservability } from './observability';
import type {
  DeliveryReceiptEvent,
  OutboundMessageRecordStore,
  ProviderMessagePersistence
} from './types';

const STATUS_RANK: Record<MessageStatus, number> = {
  pending: 1,
  sending: 2,
  delivery_unknown: 2.5,
  failed: 2.5,
  sent: 3,
  delivered: 4,
  read: 5
};

interface BufferedReceipt {
  status: MessageStatus;
  providerJid?: string;
  timestamp: string;
  error?: string;
  expiresAt: number;
}

export interface ServerMessageAckEvent {
  messageId: string;
  from?: string;
  errorCode?: string;
  errorMessage?: string;
  receivedAt: number;
}

interface BufferedServerAck extends ServerMessageAckEvent {
  expiresAt: number;
}

export function formatWhatsAppAckError(errorCode?: string | number | null, extraReason?: string): string {
  const code = errorCode !== undefined && errorCode !== null ? String(errorCode).trim() : '';
  const suffix = extraReason ? ` (${extraReason})` : '';

  switch (code) {
    case '463':
      return `WhatsApp bloqueou o envio (erro 463): conta com restrição temporária ou token de privacidade ausente para novo contato${suffix}.`;
    case '479':
      return `WhatsApp rejeitou a mensagem (erro 479): sessão de dispositivo desatualizada ou destinatário inválido. Tente reconectar a instância${suffix}.`;
    case '420':
    case '421':
      return `WhatsApp recusou o envio (erro ${code}): destinatário indisponível, bloqueado ou inválido${suffix}.`;
    case '401':
    case '403':
    case '405':
      return `Sem autorização do WhatsApp para enviar para este destinatário (erro ${code})${suffix}.`;
    case '500':
      return `Erro interno temporário no servidor do WhatsApp (erro 500)${suffix}.`;
    default:
      return code
        ? `Servidor WhatsApp rejeitou a mensagem (código ${code})${suffix}.`
        : `Servidor WhatsApp rejeitou o envio da mensagem${suffix}.`;
  }
}

export function parseMessageAckNode(node: unknown): ServerMessageAckEvent | null {
  if (!node || typeof node !== 'object') return null;
  const candidate = node as {
    tag?: unknown;
    attrs?: Record<string, unknown>;
    content?: unknown;
  };
  if (candidate.tag !== 'ack' || !candidate.attrs || candidate.attrs.class !== 'message') {
    return null;
  }

  const id = typeof candidate.attrs.id === 'string' ? candidate.attrs.id.trim() : '';
  if (!id) return null;

  const from = typeof candidate.attrs.from === 'string' ? candidate.attrs.from : undefined;
  let errorCode =
    candidate.attrs.error !== undefined && candidate.attrs.error !== null
      ? String(candidate.attrs.error).trim()
      : undefined;

  if (!errorCode && Array.isArray(candidate.content)) {
    const errorChild = candidate.content.find(
      (child) => child && typeof child === 'object' && (child as { tag?: unknown }).tag === 'error'
    ) as { attrs?: Record<string, unknown> } | undefined;
    if (errorChild?.attrs?.code !== undefined && errorChild?.attrs?.code !== null) {
      errorCode = String(errorChild.attrs.code).trim();
    }
  }

  return {
    messageId: id,
    from,
    errorCode: errorCode || undefined,
    errorMessage: errorCode ? formatWhatsAppAckError(errorCode) : undefined,
    receivedAt: Date.now()
  };
}

export function mapBaileysStatusToMessageStatus(waStatus: number | null | undefined): MessageStatus | null {
  switch (waStatus) {
    case WAMessageStatus.ERROR:
      return 'failed';
    case WAMessageStatus.PENDING:
      return 'sending';
    case WAMessageStatus.SERVER_ACK:
      return 'sent';
    case WAMessageStatus.DELIVERY_ACK:
      return 'delivered';
    case WAMessageStatus.READ:
    case WAMessageStatus.PLAYED:
      return 'read';
    default:
      return null;
  }
}

export function shouldTransitionMessageStatus(current: MessageStatus, next: MessageStatus): boolean {
  if (current === next) return false;

  if (next === 'failed') {
    return current === 'pending' || current === 'sending' || current === 'delivery_unknown' || current === 'sent';
  }

  if (next === 'delivery_unknown') {
    return current === 'pending' || current === 'sending';
  }

  return STATUS_RANK[next] > STATUS_RANK[current];
}

export class DeliveryTracker {
  private readonly pendingReceipts = new Map<string, BufferedReceipt>();
  private readonly serverAcks = new Map<string, BufferedServerAck>();
  private readonly serverAckWaiters = new Map<string, Set<(ack: ServerMessageAckEvent | null) => void>>();
  private readonly receiptListeners = new Set<(event: DeliveryReceiptEvent) => void>();

  constructor(
    private readonly outboundStore: OutboundMessageRecordStore,
    private readonly providerMessageStore: ProviderMessagePersistence,
    private readonly recipientResolver: RecipientResolver,
    private readonly observability: WhatsAppObservability
  ) {}

  onStatusUpdate(listener: (event: DeliveryReceiptEvent) => void): () => void {
    this.receiptListeners.add(listener);
    return () => this.receiptListeners.delete(listener);
  }

  private emitStatusUpdate(event: DeliveryReceiptEvent): void {
    for (const listener of this.receiptListeners) {
      listener(event);
    }
  }

  private bufferKey(instanceId: string, providerMessageId: string): string {
    return `${instanceId}:${providerMessageId}`;
  }

  private sweepExpiredBuffers(): void {
    const now = Date.now();
    for (const [key, entry] of this.pendingReceipts.entries()) {
      if (entry.expiresAt <= now) {
        this.pendingReceipts.delete(key);
      }
    }
    for (const [key, entry] of this.serverAcks.entries()) {
      if (entry.expiresAt <= now) {
        this.serverAcks.delete(key);
      }
    }
  }

  recordServerMessageAck(instanceId: string, ack: ServerMessageAckEvent): void {
    this.sweepExpiredBuffers();
    const key = this.bufferKey(instanceId, ack.messageId);
    const enriched: BufferedServerAck = {
      ...ack,
      errorMessage: ack.errorMessage || (ack.errorCode ? formatWhatsAppAckError(ack.errorCode) : undefined),
      expiresAt: Date.now() + 60_000
    };
    this.serverAcks.set(key, enriched);

    const waiters = this.serverAckWaiters.get(key);
    if (waiters) {
      this.serverAckWaiters.delete(key);
      for (const resolve of waiters) {
        resolve(enriched);
      }
    }
  }

  waitForServerAck(
    instanceId: string,
    providerMessageId: string,
    timeoutMs = 8000
  ): Promise<ServerMessageAckEvent | null> {
    this.sweepExpiredBuffers();
    const key = this.bufferKey(instanceId, providerMessageId);
    const existing = this.serverAcks.get(key);
    if (existing) {
      return Promise.resolve(existing);
    }

    return new Promise((resolve) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;

      const onAck = (ack: ServerMessageAckEvent | null) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(ack);
      };

      let waiters = this.serverAckWaiters.get(key);
      if (!waiters) {
        waiters = new Set();
        this.serverAckWaiters.set(key, waiters);
      }
      waiters.add(onAck);

      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const currentWaiters = this.serverAckWaiters.get(key);
        if (currentWaiters) {
          currentWaiters.delete(onAck);
          if (currentWaiters.size === 0) {
            this.serverAckWaiters.delete(key);
          }
        }
        resolve(null);
      }, timeoutMs);
    });
  }

  abortPendingServerAcks(instanceId: string): void {
    const prefix = `${instanceId}:`;
    for (const [key, waiters] of this.serverAckWaiters.entries()) {
      if (!key.startsWith(prefix)) continue;
      this.serverAckWaiters.delete(key);
      for (const onAck of waiters) {
        onAck(null);
      }
    }
  }

  async markSending(localMessageId: string): Promise<ChatMessage | null> {
    return this.outboundStore.updateMessageById(localMessageId, { status: 'sending' });
  }

  async confirmSent(params: {
    localMessageId: string;
    instanceId: string;
    providerMessageId: string;
    providerJid: string;
    rawMessage?: proto.IMessage | null;
    campaignId?: string;
  }): Promise<ChatMessage | null> {
    const { localMessageId, instanceId, providerMessageId, providerJid, rawMessage, campaignId } = params;

    if (rawMessage) {
      await this.providerMessageStore.saveProviderMessage({
        instanceId,
        providerMessageId,
        remoteJid: providerJid,
        fromMe: true,
        rawMessage
      });
    }

    const updated = await this.outboundStore.updateMessageById(localMessageId, {
      status: 'sent',
      providerMessageId,
      providerJid,
      deliveryError: undefined
    });

    this.observability.metrics.totalMessagesSent++;

    // Replay any early receipt that arrived while sendMessage was still returning
    this.sweepExpiredBuffers();
    const key = this.bufferKey(instanceId, providerMessageId);
    const buffered = this.pendingReceipts.get(key);
    if (buffered) {
      this.pendingReceipts.delete(key);
      if (
        updated &&
        (!buffered.providerJid ||
          !updated.providerJid ||
          this.recipientResolver.areEquivalent(updated.providerJid, buffered.providerJid)) &&
        shouldTransitionMessageStatus(updated.status, buffered.status)
      ) {
        const reconciled = await this.applyStatusToRecord(updated, buffered.status, buffered.timestamp, buffered.error);
        return reconciled;
      }
    }

    this.emitStatusUpdate({
      instanceId,
      conversationId: updated?.conversationId,
      localMessageId,
      providerMessageId,
      providerJid,
      status: updated?.status || 'sent',
      timestamp: new Date().toISOString(),
      campaignId: updated?.campaignId || campaignId
    });

    return updated;
  }

  async markPreSendFailed(params: {
    localMessageId: string;
    instanceId: string;
    providerJid: string;
    providerMessageId?: string;
    error: string;
    campaignId?: string;
  }): Promise<ChatMessage | null> {
    const { localMessageId, instanceId, providerJid, providerMessageId, error, campaignId } = params;
    this.observability.metrics.totalMessagesFailed++;
    const updated = await this.outboundStore.updateMessageById(localMessageId, {
      status: 'failed',
      providerJid,
      ...(providerMessageId ? { providerMessageId } : {}),
      deliveryError: error
    });

    this.emitStatusUpdate({
      instanceId,
      conversationId: updated?.conversationId,
      localMessageId,
      providerMessageId: providerMessageId || updated?.providerMessageId || '',
      providerJid,
      status: 'failed',
      timestamp: new Date().toISOString(),
      error,
      campaignId: updated?.campaignId || campaignId
    });

    return updated;
  }

  async markDeliveryUnknown(params: {
    localMessageId: string;
    instanceId: string;
    providerJid: string;
    providerMessageId?: string;
    error: string;
    campaignId?: string;
  }): Promise<ChatMessage | null> {
    const { localMessageId, instanceId, providerJid, providerMessageId, error, campaignId } = params;
    this.observability.metrics.totalMessagesDeliveryUnknown++;
    const updated = await this.outboundStore.updateMessageById(localMessageId, {
      status: 'delivery_unknown',
      providerJid,
      ...(providerMessageId ? { providerMessageId } : {}),
      deliveryError: error
    });

    this.emitStatusUpdate({
      instanceId,
      conversationId: updated?.conversationId,
      localMessageId,
      providerMessageId: providerMessageId || updated?.providerMessageId || '',
      providerJid,
      status: 'delivery_unknown',
      timestamp: new Date().toISOString(),
      error,
      campaignId: updated?.campaignId || campaignId
    });

    return updated;
  }

  async handleMessagesUpdate(instanceId: string, updates: WAMessageUpdate[]): Promise<void> {
    for (const item of updates) {
      const providerMessageId = item.key?.id;
      if (!providerMessageId) continue;

      const mappedStatus = mapBaileysStatusToMessageStatus(item.update?.status);
      if (!mappedStatus) continue;

      let error: string | undefined;
      if (mappedStatus === 'failed') {
        const stubParams = item.update?.messageStubParameters;
        const code = Array.isArray(stubParams) && stubParams.length > 0 ? stubParams[0] : undefined;
        const extra = Array.isArray(stubParams) && stubParams.length > 1 ? stubParams[1] : undefined;
        error = formatWhatsAppAckError(code, extra);
        if (code && !this.serverAcks.has(this.bufferKey(instanceId, providerMessageId))) {
          this.recordServerMessageAck(instanceId, {
            messageId: providerMessageId,
            from: item.key?.remoteJid || undefined,
            errorCode: String(code),
            errorMessage: error,
            receivedAt: Date.now()
          });
        }
      }

      await this.reconcileReceipt({
        instanceId,
        providerMessageId,
        providerJid: item.key?.remoteJid || undefined,
        status: mappedStatus,
        timestamp: new Date().toISOString(),
        error
      });
    }
  }

  async handleReceiptUpdates(instanceId: string, updates: MessageUserReceiptUpdate[]): Promise<void> {
    for (const item of updates) {
      const providerMessageId = item.key?.id;
      if (!providerMessageId) continue;

      const receipt = item.receipt;
      let status: MessageStatus | null = null;
      let timestampMs: number | undefined;

      if (receipt.playedTimestamp || receipt.readTimestamp) {
        status = 'read';
        timestampMs = Number(receipt.readTimestamp || receipt.playedTimestamp) * 1000;
      } else if (receipt.receiptTimestamp) {
        status = 'delivered';
        timestampMs = Number(receipt.receiptTimestamp) * 1000;
      }

      if (!status) continue;

      const isoTimestamp =
        timestampMs && Number.isFinite(timestampMs) && timestampMs > 0
          ? new Date(timestampMs).toISOString()
          : new Date().toISOString();

      await this.reconcileReceipt({
        instanceId,
        providerMessageId,
        providerJid: item.key?.remoteJid || receipt.userJid || undefined,
        status,
        timestamp: isoTimestamp
      });
    }
  }

  private async reconcileReceipt(params: {
    instanceId: string;
    providerMessageId: string;
    providerJid?: string;
    status: MessageStatus;
    timestamp: string;
    error?: string;
  }): Promise<void> {
    const { instanceId, providerMessageId, providerJid, status, timestamp, error } = params;
    this.observability.metrics.totalReceiptsProcessed++;

    const equivalentJids = providerJid
      ? this.recipientResolver.getEquivalentJids(providerJid)
      : undefined;

    const record = await this.outboundStore.findMessageByProviderKey({
      instanceId,
      providerMessageId,
      equivalentJids
    });

    if (!record) {
      this.sweepExpiredBuffers();
      const key = this.bufferKey(instanceId, providerMessageId);
      const prev = this.pendingReceipts.get(key);
      if (!prev || STATUS_RANK[status] > STATUS_RANK[prev.status]) {
        this.pendingReceipts.set(key, {
          status,
          providerJid,
          timestamp,
          error,
          expiresAt: Date.now() + 60_000
        });
      }
      return;
    }

    if (!shouldTransitionMessageStatus(record.status, status)) {
      return;
    }

    await this.applyStatusToRecord(record, status, timestamp, error);
  }

  private async applyStatusToRecord(
    record: ChatMessage,
    nextStatus: MessageStatus,
    timestamp: string,
    error?: string
  ): Promise<ChatMessage | null> {
    const updates: Partial<ChatMessage> = { status: nextStatus };
    if (nextStatus === 'delivered' && !record.deliveredAt) {
      updates.deliveredAt = timestamp;
    }
    if (nextStatus === 'read') {
      if (!record.deliveredAt) updates.deliveredAt = timestamp;
      if (!record.readAt) updates.readAt = timestamp;
    }
    if (nextStatus === 'failed' && error) {
      updates.deliveryError = error;
    }

    const updated = await this.outboundStore.updateMessageById(record.id, updates);

    this.emitStatusUpdate({
      instanceId: record.instanceId,
      conversationId: record.conversationId,
      localMessageId: record.id,
      providerMessageId: record.providerMessageId || '',
      providerJid: record.providerJid,
      status: nextStatus,
      timestamp,
      error,
      campaignId: record.campaignId
    });

    return updated;
  }

  async saveInboundRawMessage(params: {
    instanceId: string;
    providerMessageId: string;
    remoteJid: string;
    fromMe: boolean;
    rawMessage: proto.IMessage;
  }): Promise<void> {
    await this.providerMessageStore.saveProviderMessage(params);
  }

  async getMessage(instanceId: string, key: WAMessageKey): Promise<proto.IMessage | undefined> {
    return this.providerMessageStore.getProviderMessage(instanceId, key);
  }
}
