import type { ChatMessage } from '../../types';
import type { ConnectionManager } from './connection-manager';
import type { DeliveryTracker } from './delivery-tracker';
import type { MediaService } from './media-service';
import type { WhatsAppObservability } from './observability';
import {
  buildPhoneLookupCandidates,
  InvalidRecipientError,
  pickCanonicalWhatsAppJid,
  type RecipientResolver
} from './recipient-resolver';
import type { SessionManager } from './session-manager';
import type {
  OutboundMessageRecordStore,
  WhatsAppOutboundMessageInput
} from './types';

export class InstanceNotConnectedError extends Error {
  public readonly code = 'WHATSAPP_INSTANCE_NOT_CONNECTED';
  constructor(instanceId: string, status: string) {
    super(`Instância WhatsApp (${instanceId}) não conectada (estado atual: ${status}).`);
    this.name = 'InstanceNotConnectedError';
  }
}

export class WhatsAppRejectedMessageError extends Error {
  public readonly code = 'WHATSAPP_MESSAGE_REJECTED';
  public readonly ackCode?: string;
  constructor(message: string, ackCode?: string) {
    super(message);
    this.name = 'WhatsAppRejectedMessageError';
    this.ackCode = ackCode;
  }
}

export interface MessageServiceOptions {
  serverAckTimeoutMs?: number;
}

function isAmbiguousTransportError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('connection closed') ||
    msg.includes('socket closed') ||
    msg.includes('stream errored') ||
    msg.includes('broken pipe') ||
    msg.includes('econnreset')
  );
}

export class MessageService {
  private readonly serverAckTimeoutMs: number;

  constructor(
    private readonly connectionManager: ConnectionManager,
    private readonly sessionManager: SessionManager,
    private readonly recipientResolver: RecipientResolver,
    private readonly mediaService: MediaService,
    private readonly deliveryTracker: DeliveryTracker,
    private readonly outboundStore: OutboundMessageRecordStore,
    private readonly observability: WhatsAppObservability,
    options: MessageServiceOptions = {}
  ) {
    this.serverAckTimeoutMs = options.serverAckTimeoutMs ?? 8000;
  }

  async sendMessage(input: WhatsAppOutboundMessageInput): Promise<ChatMessage> {
    const state = this.connectionManager.getState(input.instanceId);
    const owner = this.sessionManager.getOwner(input.instanceId);

    if (state.status !== 'connected' || !owner) {
      throw new InstanceNotConnectedError(input.instanceId, state.status);
    }

    const resolvedTarget = this.recipientResolver.resolveOutboundTarget(input.to);
    let targetJid = resolvedTarget.jid;

    // Verify phone-number targets against WhatsApp directory and canonicalize (e.g., BR 9th digit)
    if (resolvedTarget.kind === 'pn' && typeof owner.socket.onWhatsApp === 'function') {
      const candidates = buildPhoneLookupCandidates(resolvedTarget.jid);
      let lookupResults: Array<{ jid: string; exists: boolean }> | undefined;
      try {
        lookupResults = await owner.socket.onWhatsApp(...candidates);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Não foi possível validar o destinatário no WhatsApp: ${msg}`);
      }

      if (Array.isArray(lookupResults)) {
        const canonical = pickCanonicalWhatsAppJid(lookupResults, resolvedTarget.jid);
        if (!canonical) {
          throw new InvalidRecipientError(
            `O número "${input.to}" não está registrado no WhatsApp. Verifique o DDI (ex: 55 para Brasil), DDD e o número completo.`
          );
        }
        targetJid = canonical;
      }
    }

    const contentPayload = await this.mediaService.buildOutboundContent({
      type: input.type,
      text: input.text,
      mediaUrl: input.mediaUrl,
      fileName: input.fileName,
      interactiveData: input.interactiveData,
      productData: input.productData
    });

    const localMessageId =
      input.localMessageId ||
      `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

    const listDisplay = input.interactiveData?.type === 'list' && input.interactiveData.sections?.length
      ? [input.interactiveData.header || input.text || 'Selecione uma opção:', ...input.interactiveData.sections.flatMap((section) => [section.title, ...section.rows.map((row) => row.title + (row.description ? ' — ' + row.description : ''))])].join('\n')
      : undefined;
    const displayContent = listDisplay || input.text || input.interactiveData?.header || (input.productData ? `Produto: ${input.productData.title}` : `[${input.type}]`);

    await this.outboundStore.createPendingMessage({
      id: localMessageId,
      instanceId: input.instanceId,
      to: targetJid.endsWith('@s.whatsapp.net') ? targetJid.split('@')[0] : input.to,
      providerJid: targetJid,
      type: input.type,
      content: displayContent,
      mediaUrl: input.mediaUrl,
      fileName: input.fileName,
      interactiveData: input.interactiveData,
      productData: input.productData,
      campaignId: input.campaignId
    });

    await this.deliveryTracker.markSending(localMessageId);

    // Re-check socket ownership right before wire dispatch
    if (!this.sessionManager.isCurrentOwner(input.instanceId, owner.attemptId)) {
      const failed = await this.deliveryTracker.markPreSendFailed({
        localMessageId,
        instanceId: input.instanceId,
        providerJid: targetJid,
        error: 'Conexão encerrada antes do envio.',
        campaignId: input.campaignId
      });
      throw new Error(failed?.deliveryError || 'Conexão encerrada antes do envio.');
    }

    const supportsServerAck = typeof owner.socket.ws?.on === 'function';
    let dispatched = false;

    try {
      dispatched = true;
      const waResult = await owner.socket.sendMessage(targetJid, contentPayload);
      const providerMessageId = waResult?.key?.id;
      const providerJid = waResult?.key?.remoteJid || targetJid;

      if (!providerMessageId) {
        const errorMsg = 'Socket Baileys retornou resposta sem chave de mensagem (key.id).';
        await this.deliveryTracker.markDeliveryUnknown({
          localMessageId,
          instanceId: input.instanceId,
          providerJid,
          error: errorMsg,
          campaignId: input.campaignId
        });
        throw new Error(errorMsg);
      }

      if (supportsServerAck) {
        const serverAck = await this.deliveryTracker.waitForServerAck(
          input.instanceId,
          providerMessageId,
          this.serverAckTimeoutMs
        );

        if (!serverAck) {
          const socketClosed =
            !this.sessionManager.isCurrentOwner(input.instanceId, owner.attemptId) ||
            owner.socket.ws?.isOpen === false;
          const timeoutMsg = socketClosed
            ? 'Conexão WebSocket encerrada antes da confirmação do servidor WhatsApp.'
            : 'O servidor WhatsApp não confirmou o recebimento da mensagem dentro do tempo limite.';

          await this.deliveryTracker.markDeliveryUnknown({
            localMessageId,
            instanceId: input.instanceId,
            providerJid,
            providerMessageId,
            error: timeoutMsg,
            campaignId: input.campaignId
          });
          this.observability.log(
            'warn',
            'messaging',
            `Envio sem confirmação (ACK) do servidor WhatsApp (${providerMessageId}): ${timeoutMsg}`,
            input.instanceId,
            { localMessageId, providerJid }
          );
          throw new Error(timeoutMsg);
        }

        if (serverAck.errorCode) {
          const reason = serverAck.errorMessage || `Servidor WhatsApp rejeitou a mensagem (erro ${serverAck.errorCode}).`;
          await this.deliveryTracker.markPreSendFailed({
            localMessageId,
            instanceId: input.instanceId,
            providerJid,
            providerMessageId,
            error: reason,
            campaignId: input.campaignId
          });
          this.observability.log(
            'error',
            'messaging',
            `Servidor WhatsApp rejeitou a mensagem (${providerMessageId}): ${reason}`,
            input.instanceId,
            { localMessageId, providerJid, ackCode: serverAck.errorCode }
          );
          throw new WhatsAppRejectedMessageError(reason, serverAck.errorCode);
        }
      }

      const confirmed = await this.deliveryTracker.confirmSent({
        localMessageId,
        instanceId: input.instanceId,
        providerMessageId,
        providerJid,
        rawMessage: waResult.message || undefined,
        campaignId: input.campaignId
      });

      this.observability.log(
        'info',
        'messaging',
        `Mensagem aceita pelo servidor WhatsApp (${providerMessageId})`,
        input.instanceId,
        { localMessageId, providerJid, type: input.type }
      );

      if (!confirmed) {
        throw new Error('Falha ao atualizar registro local após envio.');
      }
      return confirmed;
    } catch (err) {
      if (err instanceof WhatsAppRejectedMessageError) {
        throw err;
      }

      const message = err instanceof Error ? err.message : String(err);
      const alreadyMarkedUnknown =
        message.includes('sem chave de mensagem') ||
        message.includes('não confirmou o recebimento') ||
        message.includes('Conexão WebSocket encerrada antes da confirmação');

      if (!alreadyMarkedUnknown) {
        if (dispatched && isAmbiguousTransportError(err)) {
          await this.deliveryTracker.markDeliveryUnknown({
            localMessageId,
            instanceId: input.instanceId,
            providerJid: targetJid,
            error: `Estado incerto após tentativa de envio (sem retry automático): ${message}`,
            campaignId: input.campaignId
          });
          this.observability.log(
            'warn',
            'messaging',
            `Envio com confirmação incerta (delivery_unknown): ${message}`,
            input.instanceId,
            { localMessageId, providerJid: targetJid }
          );
        } else {
          await this.deliveryTracker.markPreSendFailed({
            localMessageId,
            instanceId: input.instanceId,
            providerJid: targetJid,
            error: message,
            campaignId: input.campaignId
          });
          this.observability.log(
            'error',
            'messaging',
            `Falha ao enviar mensagem: ${message}`,
            input.instanceId,
            { localMessageId, providerJid: targetJid }
          );
        }
      }

      throw err;
    }
  }
}
