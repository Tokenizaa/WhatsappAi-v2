import {
  downloadMediaMessage,
  getContentType,
  normalizeMessageContent,
  type AnyMessageContent,
  type WAMessage
} from '@whiskeysockets/baileys';
import type { ChatMessage, MessageType } from '../../types';
import { validatePublicHttpUrl } from '../webhook-security';
import type { BaileysLogger, BaileysSocketAdapter } from './types';

export const MAX_INBOUND_MEDIA_BYTES = 15 * 1024 * 1024; // 15 MB

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ExtractedInboundMediaPayload {
  type: MessageType;
  content: string;
  fileName?: string;
  mimetype?: string;
}

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg'
};

export function guessMimeType(fileName?: string): string {
  if (!fileName) return 'application/octet-stream';
  const lower = fileName.toLowerCase();
  for (const [ext, mime] of Object.entries(MIME_BY_EXT)) {
    if (lower.endsWith(ext)) return mime;
  }
  return 'application/octet-stream';
}

export class MediaService {
  async buildOutboundContent(params: {
    type: MessageType;
    text?: string;
    mediaUrl?: string;
    fileName?: string;
    interactiveData?: ChatMessage['interactiveData'];
    productData?: ChatMessage['productData'];
  }): Promise<AnyMessageContent> {
    const { type, text = '', mediaUrl, fileName, interactiveData, productData } = params;

    if (type === 'image') {
      if (!mediaUrl) throw new Error('mediaUrl é obrigatória para envio de imagem.');
      await validatePublicHttpUrl(mediaUrl);
      return {
        image: { url: mediaUrl },
        caption: text || undefined
      };
    }

    if (type === 'video') {
      if (!mediaUrl) throw new Error('mediaUrl é obrigatória para envio de vídeo.');
      await validatePublicHttpUrl(mediaUrl);
      return {
        video: { url: mediaUrl },
        caption: text || undefined
      };
    }

    if (type === 'audio') {
      if (!mediaUrl) throw new Error('mediaUrl é obrigatória para envio de áudio.');
      await validatePublicHttpUrl(mediaUrl);
      return {
        audio: { url: mediaUrl },
        ptt: true
      };
    }

    if (type === 'document') {
      if (!mediaUrl) throw new Error('mediaUrl é obrigatória para envio de documento.');
      await validatePublicHttpUrl(mediaUrl);
      return {
        document: { url: mediaUrl },
        fileName: fileName || 'documento',
        mimetype: guessMimeType(fileName),
        caption: text || undefined
      };
    }

    if (type === 'interactive' && interactiveData) {
      const body = interactiveData.header || text || 'Selecione uma opção:';
      const buttons = interactiveData.buttons || [];
      if (interactiveData.type === 'list' && interactiveData.sections?.length) {
        let optionNumber = 1;
        const lines = [body];
        for (const section of interactiveData.sections) {
          lines.push('', section.title);
          for (const row of section.rows) {
            const detail = row.description ? ' — ' + row.description : '';
            lines.push(String(optionNumber) + '. ' + row.title + detail);
            optionNumber += 1;
          }
        }
        lines.push('', 'Responda com o número ou o nome da opção desejada.');
        return { text: lines.join('\n') };
      }
      const hasOnlyReplyButtons =
        buttons.length > 0 && buttons.every((btn) => btn.type === 'reply');

      if (hasOnlyReplyButtons) {
        return {
          replyButtons: {
            body,
            footer: interactiveData.footer,
            buttons: buttons.slice(0, 3).map((btn) => ({
              id: btn.id,
              text: btn.title
            }))
          }
        };
      }

      if (buttons.length > 0) {
        return {
          interactive: {
            body,
            footer: interactiveData.footer,
            nativeFlow: {
              buttons: buttons.slice(0, 3).map((btn) => {
                if (btn.type === 'url' && btn.url) {
                  return { type: 'cta_url' as const, text: btn.title, url: btn.url };
                }
                if (btn.type === 'call' && btn.phone) {
                  return { type: 'cta_call' as const, text: btn.title, phoneNumber: btn.phone };
                }
                return { type: 'quick_reply' as const, id: btn.id, text: btn.title };
              })
            }
          }
        };
      }

      return { text: body };
    }

    if (type === 'product' && productData) {
      const formattedCaption = `*${productData.title}*\n💰 R$ ${productData.price.toFixed(2)}\n\n${productData.description || ''}`.trim();
      if (productData.imageUrl) {
        try {
          await validatePublicHttpUrl(productData.imageUrl);
          return {
            image: { url: productData.imageUrl },
            caption: formattedCaption
          };
        } catch {
          // Fall back to text if product image URL is not a valid public URL
        }
      }
      return { text: formattedCaption };
    }

    return { text: text || ' ' };
  }

  extractInboundPayload(msg: WAMessage): ExtractedInboundMediaPayload | null {
    const normalized = normalizeMessageContent(msg.message);
    if (!normalized) return null;

    const contentType = getContentType(normalized);
    if (!contentType) return null;

    if (contentType === 'conversation' && typeof normalized.conversation === 'string') {
      return { type: 'text', content: normalized.conversation };
    }

    if (contentType === 'extendedTextMessage') {
      return {
        type: 'text',
        content: normalized.extendedTextMessage?.text || ''
      };
    }

    if (contentType === 'imageMessage') {
      return {
        type: 'image',
        content: normalized.imageMessage?.caption || '[Imagem]',
        mimetype: normalized.imageMessage?.mimetype || 'image/jpeg'
      };
    }

    if (contentType === 'videoMessage') {
      return {
        type: 'video',
        content: normalized.videoMessage?.caption || '[Vídeo]',
        mimetype: normalized.videoMessage?.mimetype || 'video/mp4'
      };
    }

    if (contentType === 'audioMessage') {
      return {
        type: 'audio',
        content: '[Áudio]',
        mimetype: normalized.audioMessage?.mimetype || 'audio/ogg'
      };
    }

    if (contentType === 'documentMessage') {
      const doc = normalized.documentMessage;
      return {
        type: 'document',
        content: doc?.caption || doc?.fileName || '[Documento]',
        fileName: doc?.fileName || undefined,
        mimetype: doc?.mimetype || undefined
      };
    }

    if (contentType === 'stickerMessage') {
      return {
        type: 'image',
        content: '[Figurinha]',
        mimetype: normalized.stickerMessage?.mimetype || 'image/webp'
      };
    }

    if (contentType === 'locationMessage') {
      const loc = normalized.locationMessage;
      return {
        type: 'location',
        content: `Localização: ${loc?.degreesLatitude ?? 0}, ${loc?.degreesLongitude ?? 0}`
      };
    }

    if (contentType === 'buttonsResponseMessage') {
      return {
        type: 'text',
        content:
          normalized.buttonsResponseMessage?.selectedDisplayText ||
          normalized.buttonsResponseMessage?.selectedButtonId ||
          '[Resposta de botão]'
      };
    }

    if (contentType === 'templateButtonReplyMessage') {
      return {
        type: 'text',
        content:
          normalized.templateButtonReplyMessage?.selectedDisplayText ||
          normalized.templateButtonReplyMessage?.selectedId ||
          '[Resposta de botão]'
      };
    }

    if (contentType === 'listResponseMessage') {
      return {
        type: 'text',
        content:
          normalized.listResponseMessage?.title ||
          normalized.listResponseMessage?.singleSelectReply?.selectedRowId ||
          '[Seleção de lista]'
      };
    }

    if (contentType === 'interactiveResponseMessage') {
      return {
        type: 'text',
        content: normalized.interactiveResponseMessage?.body?.text || '[Resposta interativa]'
      };
    }

    return null;
  }

  async downloadInboundMedia(params: {
    msg: WAMessage;
    socket?: BaileysSocketAdapter;
    logger?: BaileysLogger;
    extracted: ExtractedInboundMediaPayload;
  }): Promise<{ buffer: Buffer; mimeType: string; fileName?: string; sizeBytes: number } | null> {
    const { msg, socket, logger, extracted } = params;
    if (!['image', 'video', 'audio', 'document'].includes(extracted.type)) {
      return null;
    }

    const normalized = normalizeMessageContent(msg.message);
    const advertisedMedia =
      extracted.type === 'image' ? normalized?.imageMessage :
      extracted.type === 'video' ? normalized?.videoMessage :
      extracted.type === 'audio' ? normalized?.audioMessage :
      extracted.type === 'document' ? normalized?.documentMessage :
      undefined;
    const advertisedBytes = Number(advertisedMedia?.fileLength ?? 0);
    if (Number.isFinite(advertisedBytes) && advertisedBytes > MAX_INBOUND_MEDIA_BYTES) {
      throw new Error(`Mídia recebida excede o limite de ${formatByteSize(MAX_INBOUND_MEDIA_BYTES)}`);
    }

    const buffer = (await downloadMediaMessage(
      msg,
      'buffer',
      {},
      {
        logger: logger as any,
        reuploadRequest: socket?.updateMediaMessage
          ? (m) => socket.updateMediaMessage!(m)
          : (async (m) => m)
      }
    )) as Buffer;

    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return null;
    }
    if (buffer.length > MAX_INBOUND_MEDIA_BYTES) {
      throw new Error(`Mídia recebida excede o limite de ${formatByteSize(MAX_INBOUND_MEDIA_BYTES)}`);
    }

    return {
      buffer,
      mimeType: extracted.mimetype || guessMimeType(extracted.fileName) || 'application/octet-stream',
      fileName: extracted.fileName,
      sizeBytes: buffer.length
    };
  }
}
