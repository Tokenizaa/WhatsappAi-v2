import {
  areJidsSameUser,
  isHostedLidUser,
  isHostedPnUser,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  isLidUser,
  isPnUser,
  jidDecode,
  jidEncode,
  jidNormalizedUser,
  type WAMessageKey
} from '@whiskeysockets/baileys';

export type ParsedJidKind = 'pn' | 'lid' | 'group' | 'broadcast' | 'newsletter' | 'invalid';

export interface ParsedWhatsAppJid {
  kind: ParsedJidKind;
  raw: string;
  normalized?: string;
  user?: string;
  server?: string;
  phoneNumber?: string;
}

export interface ResolvedInboundIdentity {
  chatJid: string;
  senderJid: string;
  isGroup: boolean;
  senderPhone?: string;
  displayPhone: string;
  lidJid?: string;
  pnJid?: string;
}

export class InvalidRecipientError extends Error {
  public readonly code = 'INVALID_RECIPIENT';
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRecipientError';
  }
}

export function normalizeLegacyCUsJid(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.endsWith('@c.us')) {
    const decoded = jidDecode(trimmed);
    if (decoded?.user) {
      return jidEncode(decoded.user, 's.whatsapp.net', decoded.device);
    }
  }
  return trimmed;
}

export function parseWhatsAppJid(rawInput: string | undefined | null): ParsedWhatsAppJid {
  const raw = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!raw || !raw.includes('@')) {
    return { kind: 'invalid', raw };
  }

  const candidate = normalizeLegacyCUsJid(raw);
  const decoded = jidDecode(candidate);
  if (!decoded || !decoded.user || !decoded.server) {
    return { kind: 'invalid', raw };
  }

  const normalized = jidNormalizedUser(candidate);

  if (isJidStatusBroadcast(normalized) || isJidBroadcast(normalized)) {
    return { kind: 'broadcast', raw, normalized, user: decoded.user, server: decoded.server };
  }
  if (isJidNewsletter(normalized)) {
    return { kind: 'newsletter', raw, normalized, user: decoded.user, server: decoded.server };
  }
  if (isJidGroup(normalized)) {
    return { kind: 'group', raw, normalized, user: decoded.user, server: decoded.server };
  }
  if (isLidUser(normalized) || isHostedLidUser(normalized)) {
    return { kind: 'lid', raw, normalized, user: decoded.user, server: decoded.server };
  }
  if (isPnUser(normalized) || isHostedPnUser(normalized)) {
    return {
      kind: 'pn',
      raw,
      normalized,
      user: decoded.user,
      server: decoded.server,
      phoneNumber: decoded.user.replace(/\D/g, '') || undefined
    };
  }

  return { kind: 'invalid', raw };
}

export function extractOwnPhoneFromJid(jid: string | undefined | null): string | undefined {
  const parsed = parseWhatsAppJid(jid);
  if (parsed.kind === 'pn' && parsed.phoneNumber) {
    return parsed.phoneNumber;
  }
  return undefined;
}

export function normalizePhoneInputToPnJid(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 16) {
    throw new InvalidRecipientError('Número de telefone inválido para envio via WhatsApp.');
  }
  return jidEncode(digits, 's.whatsapp.net');
}

/**
 * Generates ordered PN JID candidates for `socket.onWhatsApp(...)`.
 * For Brazilian numbers (+55 + DDD + 8 or 9 digits), includes the alternate
 * 9th-digit form as fallback because many WhatsApp accounts are registered
 * without the 9th digit (or vice-versa).
 */
export function buildPhoneLookupCandidates(rawPhoneOrPnJid: string): string[] {
  const rawUser = rawPhoneOrPnJid.includes('@')
    ? rawPhoneOrPnJid.split('@')[0]?.split(':')[0] || ''
    : rawPhoneOrPnJid;
  const digits = rawUser.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 16) {
    throw new InvalidRecipientError('Número de telefone inválido para envio via WhatsApp.');
  }

  const candidates = [digits];

  const br13 = digits.match(/^55([1-9]\d)9(\d{8})$/);
  if (br13) {
    candidates.push(`55${br13[1]}${br13[2]}`);
  } else {
    const br12 = digits.match(/^55([1-9]\d)([6-9]\d{7})$/);
    if (br12) {
      candidates.push(`55${br12[1]}9${br12[2]}`);
    }
  }

  return Array.from(new Set(candidates)).map((num) => jidEncode(num, 's.whatsapp.net'));
}

export function pickCanonicalWhatsAppJid(
  results: Array<{ jid: string; exists: boolean }> | undefined,
  preferredJid: string
): string | null {
  if (!Array.isArray(results) || results.length === 0) return null;
  const existing = results.filter((entry) => Boolean(entry?.exists && entry?.jid));
  if (existing.length === 0) return null;

  const preferredDigits = extractOwnPhoneFromJid(preferredJid);
  const exact = existing.find((entry) => {
    const parsed = parseWhatsAppJid(entry.jid);
    return parsed.kind === 'pn' && parsed.phoneNumber === preferredDigits;
  });
  const chosen = exact || existing[0];
  const parsedChosen = parseWhatsAppJid(chosen.jid);
  return parsedChosen.normalized || chosen.jid;
}

export class RecipientResolver {
  private readonly lidToPn = new Map<string, string>();
  private readonly pnToLid = new Map<string, string>();

  recordLidMapping(pnJidRaw: string, lidJidRaw: string): void {
    const pnParsed = parseWhatsAppJid(pnJidRaw);
    const lidParsed = parseWhatsAppJid(lidJidRaw);
    if (pnParsed.kind === 'pn' && pnParsed.normalized && lidParsed.kind === 'lid' && lidParsed.normalized) {
      this.lidToPn.set(lidParsed.normalized, pnParsed.normalized);
      this.pnToLid.set(pnParsed.normalized, lidParsed.normalized);
    }
  }

  getMappedPnForLid(lidJidRaw: string): string | undefined {
    const parsed = parseWhatsAppJid(lidJidRaw);
    if (parsed.kind !== 'lid' || !parsed.normalized) return undefined;
    return this.lidToPn.get(parsed.normalized);
  }

  getMappedLidForPn(pnJidRaw: string): string | undefined {
    const parsed = parseWhatsAppJid(pnJidRaw);
    if (parsed.kind !== 'pn' || !parsed.normalized) return undefined;
    return this.pnToLid.get(parsed.normalized);
  }

  getEquivalentJids(jidRaw: string | undefined): string[] {
    const parsed = parseWhatsAppJid(jidRaw);
    if (!parsed.normalized) return [];
    const results = new Set<string>([parsed.normalized]);
    if (parsed.kind === 'lid') {
      const pn = this.lidToPn.get(parsed.normalized);
      if (pn) results.add(pn);
    } else if (parsed.kind === 'pn') {
      const lid = this.pnToLid.get(parsed.normalized);
      if (lid) results.add(lid);
    }
    return Array.from(results);
  }

  areEquivalent(jidA: string | undefined, jidB: string | undefined): boolean {
    if (!jidA || !jidB) return false;
    const normA = normalizeLegacyCUsJid(jidA);
    const normB = normalizeLegacyCUsJid(jidB);
    if (areJidsSameUser(normA, normB)) return true;
    const eqA = this.getEquivalentJids(normA);
    return eqA.some((candidate) => areJidsSameUser(candidate, normB));
  }

  resolveOutboundTarget(to: string): { jid: string; kind: 'pn' | 'lid' | 'group' } {
    const trimmed = (to || '').trim();
    if (!trimmed) {
      throw new InvalidRecipientError('Destinatário é obrigatório.');
    }

    if (trimmed.startsWith('LID:')) {
      throw new InvalidRecipientError(
        'Contato identificado apenas por rótulo LID sem JID completo (@lid). Use o JID original da conversa.'
      );
    }

    if (trimmed.includes('@')) {
      const parsed = parseWhatsAppJid(trimmed);
      if (
        (parsed.kind === 'pn' || parsed.kind === 'lid' || parsed.kind === 'group') &&
        parsed.normalized
      ) {
        return { jid: parsed.normalized, kind: parsed.kind };
      }
      throw new InvalidRecipientError(`JID de destino não suportado para envio: ${trimmed}`);
    }

    return {
      jid: normalizePhoneInputToPnJid(trimmed),
      kind: 'pn'
    };
  }

  resolveInboundIdentity(key: WAMessageKey): ResolvedInboundIdentity | null {
    const remoteParsed = parseWhatsAppJid(key.remoteJid || undefined);
    if (
      remoteParsed.kind === 'invalid' ||
      remoteParsed.kind === 'broadcast' ||
      remoteParsed.kind === 'newsletter' ||
      !remoteParsed.normalized
    ) {
      return null;
    }

    const isGroup = remoteParsed.kind === 'group';
    const participantParsed = parseWhatsAppJid(key.participant || undefined);
    const remoteAltParsed = parseWhatsAppJid(key.remoteJidAlt || undefined);
    const participantAltParsed = parseWhatsAppJid(key.participantAlt || undefined);

    if (remoteParsed.kind === 'lid' && remoteAltParsed.kind === 'pn' && remoteAltParsed.normalized) {
      this.recordLidMapping(remoteAltParsed.normalized, remoteParsed.normalized);
    } else if (remoteParsed.kind === 'pn' && remoteAltParsed.kind === 'lid' && remoteAltParsed.normalized) {
      this.recordLidMapping(remoteParsed.normalized, remoteAltParsed.normalized);
    }

    if (
      participantParsed.kind === 'lid' &&
      participantAltParsed.kind === 'pn' &&
      participantAltParsed.normalized &&
      participantParsed.normalized
    ) {
      this.recordLidMapping(participantAltParsed.normalized, participantParsed.normalized);
    }

    if (isGroup) {
      const senderJid = participantParsed.normalized || remoteParsed.normalized;
      let senderPhone: string | undefined;
      if (participantParsed.kind === 'pn') {
        senderPhone = participantParsed.phoneNumber;
      } else if (participantAltParsed.kind === 'pn') {
        senderPhone = participantAltParsed.phoneNumber;
      } else if (participantParsed.kind === 'lid' && participantParsed.normalized) {
        const mappedPn = this.lidToPn.get(participantParsed.normalized);
        senderPhone = mappedPn ? extractOwnPhoneFromJid(mappedPn) : undefined;
      }

      return {
        chatJid: remoteParsed.normalized,
        senderJid,
        isGroup: true,
        senderPhone,
        displayPhone: senderPhone || `GRP:${remoteParsed.user || remoteParsed.normalized}`,
        pnJid: participantParsed.kind === 'pn' ? participantParsed.normalized : participantAltParsed.normalized,
        lidJid: participantParsed.kind === 'lid' ? participantParsed.normalized : undefined
      };
    }

    // 1:1 Direct chat: preserve original primary chatJid for replies!
    let pnJid: string | undefined;
    let lidJid: string | undefined;
    let senderPhone: string | undefined;

    if (remoteParsed.kind === 'pn') {
      pnJid = remoteParsed.normalized;
      senderPhone = remoteParsed.phoneNumber;
      lidJid = remoteAltParsed.kind === 'lid' ? remoteAltParsed.normalized : this.getMappedLidForPn(remoteParsed.normalized);
    } else if (remoteParsed.kind === 'lid') {
      lidJid = remoteParsed.normalized;
      if (remoteAltParsed.kind === 'pn' && remoteAltParsed.normalized) {
        pnJid = remoteAltParsed.normalized;
        senderPhone = remoteAltParsed.phoneNumber;
      } else {
        const mappedPn = this.lidToPn.get(remoteParsed.normalized);
        if (mappedPn) {
          pnJid = mappedPn;
          senderPhone = extractOwnPhoneFromJid(mappedPn);
        }
      }
    }

    return {
      chatJid: remoteParsed.normalized,
      senderJid: remoteParsed.normalized,
      isGroup: false,
      senderPhone,
      displayPhone: senderPhone || `LID:${remoteParsed.user || remoteParsed.normalized}`,
      lidJid,
      pnJid
    };
  }
}
