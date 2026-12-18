import type { BaileysEventMap, WAMessage } from '@whiskeysockets/baileys';
import type { OpenedAuthSession } from './auth-storage';
import type { ConnectionManager } from './connection-manager';
import { parseMessageAckNode } from './delivery-tracker';
import type { DeliveryTracker } from './delivery-tracker';
import { formatByteSize, type MediaService } from './media-service';
import type { WhatsAppObservability } from './observability';
import type { RecipientResolver } from './recipient-resolver';
import type { SessionManager } from './session-manager';
import type {
  BaileysSocketAdapter,
  WhatsAppInboundMessageEvent
} from './types';

export interface InboundMediaStorage {
  saveInboundMedia(params: {
    instanceId: string;
    messageId: string;
    mimeType: string;
    fileName?: string;
    buffer: Buffer;
  }): Promise<{ id: string; url: string; sizeBytes: number }>;
}

export interface EventProcessorCallbacks {
  onInboundMessage: (event: WhatsAppInboundMessageEvent) => void;
  onLidMapped: (mapping: { instanceId: string; pn: string; lid: string }) => void;
}

export class EventProcessor {
  constructor(
    private readonly sessionManager: SessionManager,
    private readonly connectionManager: ConnectionManager,
    private readonly deliveryTracker: DeliveryTracker,
    private readonly recipientResolver: RecipientResolver,
    private readonly mediaService: MediaService,
    private readonly observability: WhatsAppObservability,
    private readonly callbacks: EventProcessorCallbacks,
    private readonly mediaStorage?: InboundMediaStorage
  ) {}

  attach(
    instanceId: string,
    attemptId: number,
    socket: BaileysSocketAdapter,
    authHandle: OpenedAuthSession
  ): void {
    if (typeof socket.ws?.on === 'function') {
      socket.ws.on('CB:ack,class:message', (node: unknown) => {
        if (!this.sessionManager.isCurrentOwner(instanceId, attemptId)) {
          return;
        }
        const ack = parseMessageAckNode(node);
        if (!ack) return;
        this.deliveryTracker.recordServerMessageAck(instanceId, ack);
      });
    }

    socket.ev.process(async (events: Partial<BaileysEventMap>) => {
      if (!this.sessionManager.isCurrentOwner(instanceId, attemptId)) {
        return;
      }

      if (events['creds.update']) {
        Object.assign(authHandle.state.creds, events['creds.update']);
        await authHandle.saveCreds();
      }

      if (events['lid-mapping.update']) {
        const mapping = events['lid-mapping.update'];
        if (mapping?.pn && mapping?.lid) {
          this.recipientResolver.recordLidMapping(mapping.pn, mapping.lid);
          this.callbacks.onLidMapped({ instanceId, pn: mapping.pn, lid: mapping.lid });
        }
      }

      if (events['connection.update']) {
        if (events['connection.update'].connection === 'close') {
          this.deliveryTracker.abortPendingServerAcks(instanceId);
        }
        await this.connectionManager.handleConnectionUpdate(
          instanceId,
          attemptId,
          events['connection.update']
        );
      }

      if (!this.sessionManager.isCurrentOwner(instanceId, attemptId)) {
        return;
      }

      if (events['messages.update']) {
        await this.deliveryTracker.handleMessagesUpdate(instanceId, events['messages.update']);
      }

      if (events['message-receipt.update']) {
        await this.deliveryTracker.handleReceiptUpdates(
          instanceId,
          events['message-receipt.update']
        );
      }

      if (events['messages.upsert']) {
        const upsert = events['messages.upsert'];
        if (upsert.type === 'notify') {
          for (const msg of upsert.messages) {
            await this.handleUpsertMessage(instanceId, attemptId, socket, msg);
          }
        }
      }
    });
  }

  private async handleUpsertMessage(
    instanceId: string,
    attemptId: number,
    socket: BaileysSocketAdapter,
    msg: WAMessage
  ): Promise<void> {
    if (!this.sessionManager.isCurrentOwner(instanceId, attemptId)) {
      return;
    }

    if (!msg.message || !msg.key?.id) {
      return;
    }

    const identity = this.recipientResolver.resolveInboundIdentity(msg.key);
    if (!identity) {
      return;
    }

    await this.deliveryTracker.saveInboundRawMessage({
      instanceId,
      providerMessageId: msg.key.id,
      remoteJid: identity.chatJid,
      fromMe: Boolean(msg.key.fromMe),
      rawMessage: msg.message
    });

    // Skip outbound self-echoes unless explicitly needed; outbound sends are tracked directly
    if (msg.key.fromMe) {
      return;
    }

    const extracted = this.mediaService.extractInboundPayload(msg);
    if (!extracted) {
      return;
    }

    let mediaUrl: string | undefined;
    let fileSize: string | undefined;

    if (this.mediaStorage && ['image', 'video', 'audio', 'document'].includes(extracted.type)) {
      try {
        const downloaded = await this.mediaService.downloadInboundMedia({
          msg,
          socket,
          extracted
        });
        if (downloaded) {
          const saved = await this.mediaStorage.saveInboundMedia({
            instanceId,
            messageId: msg.key.id,
            mimeType: downloaded.mimeType,
            fileName: downloaded.fileName,
            buffer: downloaded.buffer
          });
          mediaUrl = saved.url;
          fileSize = formatByteSize(saved.sizeBytes);
        }
      } catch (err) {
        this.observability.log(
          'warn',
          'media-download',
          `Falha ao baixar mídia recebida (${extracted.type}): ${err instanceof Error ? err.message : String(err)}`,
          instanceId,
          { providerMessageId: msg.key.id }
        );
      }
    }

    const tsSeconds = Number(msg.messageTimestamp || 0);
    const timestamp =
      Number.isFinite(tsSeconds) && tsSeconds > 0
        ? new Date(tsSeconds * 1000).toISOString()
        : new Date().toISOString();

    this.observability.log(
      'info',
      'event-processor',
      `Mensagem recebida de ${identity.displayPhone} (${identity.isGroup ? 'grupo' : 'direto'})`,
      instanceId,
      {
        providerMessageId: msg.key.id,
        type: extracted.type,
        isGroup: identity.isGroup,
        hasMediaUrl: Boolean(mediaUrl)
      }
    );

    this.callbacks.onInboundMessage({
      instanceId,
      providerMessageId: msg.key.id,
      chatJid: identity.chatJid,
      senderJid: identity.senderJid,
      senderPhone: identity.senderPhone,
      displayPhone: identity.displayPhone,
      pushName: msg.pushName || undefined,
      isGroup: identity.isGroup,
      fromMe: false,
      type: extracted.type,
      content: extracted.content,
      mediaUrl,
      fileName: extracted.fileName,
      fileSize,
      mimetype: extracted.mimetype,
      timestamp,
      rawMessage: msg.message
    });
  }
}
