import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPhoneLookupCandidates,
  InvalidRecipientError,
  pickCanonicalWhatsAppJid,
  RecipientResolver,
  extractOwnPhoneFromJid,
  normalizePhoneInputToPnJid,
  parseWhatsAppJid
} from './recipient-resolver';

test('RecipientResolver: normalizes PN numbers and legacy @c.us JIDs accurately', () => {
  assert.equal(normalizePhoneInputToPnJid('+55 (11) 99887-7665'), '5511998877665@s.whatsapp.net');
  assert.equal(extractOwnPhoneFromJid('5511998877665:12@s.whatsapp.net'), '5511998877665');

  const legacy = parseWhatsAppJid('5511998877665@c.us');
  assert.equal(legacy.kind, 'pn');
  assert.equal(legacy.normalized, '5511998877665@s.whatsapp.net');
});

test('RecipientResolver: preserves @lid identities without fabricating PN digits', () => {
  const resolver = new RecipientResolver();

  const resolved = resolver.resolveInboundIdentity({
    id: 'm-1',
    remoteJid: '234567890123456:4@lid',
    fromMe: false
  });

  assert.ok(resolved);
  assert.equal(resolved.chatJid, '234567890123456@lid');
  assert.equal(resolved.isGroup, false);
  assert.equal(resolved.senderPhone, undefined);
  assert.equal(resolved.displayPhone, 'LID:234567890123456');
});

test('RecipientResolver: maps remoteJidAlt PN <-> LID bidirectionally and matches equivalence', () => {
  const resolver = new RecipientResolver();

  const resolved = resolver.resolveInboundIdentity({
    id: 'm-2',
    remoteJid: '123456789012345@lid',
    remoteJidAlt: '5511991122334@s.whatsapp.net',
    fromMe: false
  });

  assert.ok(resolved);
  assert.equal(resolved.chatJid, '123456789012345@lid');
  assert.equal(resolved.pnJid, '5511991122334@s.whatsapp.net');
  assert.equal(resolved.senderPhone, '5511991122334');
  assert.equal(resolved.displayPhone, '5511991122334');

  assert.equal(
    resolver.areEquivalent('123456789012345@lid', '5511991122334@s.whatsapp.net'),
    true
  );
  assert.equal(
    resolver.getMappedPnForLid('123456789012345@lid'),
    '5511991122334@s.whatsapp.net'
  );
});

test('RecipientResolver: classifies groups and ignores broadcast/newsletter JIDs', () => {
  const resolver = new RecipientResolver();

  const group = resolver.resolveInboundIdentity({
    id: 'm-grp',
    remoteJid: '120363025555123456@g.us',
    participant: '5511988776655@s.whatsapp.net',
    fromMe: false
  });

  assert.ok(group);
  assert.equal(group.isGroup, true);
  assert.equal(group.chatJid, '120363025555123456@g.us');
  assert.equal(group.senderJid, '5511988776655@s.whatsapp.net');
  assert.equal(group.senderPhone, '5511988776655');

  assert.equal(
    resolver.resolveInboundIdentity({ id: 'b-1', remoteJid: 'status@broadcast' }),
    null
  );
  assert.equal(
    resolver.resolveInboundIdentity({ id: 'n-1', remoteJid: '120363000000000000@newsletter' }),
    null
  );
});

test('RecipientResolver: rejects invalid outbound targets including bare LID: labels', () => {
  const resolver = new RecipientResolver();

  assert.throws(() => resolver.resolveOutboundTarget('LID:1234567890'), InvalidRecipientError);
  assert.throws(() => resolver.resolveOutboundTarget('status@broadcast'), InvalidRecipientError);
  assert.throws(() => resolver.resolveOutboundTarget('123'), InvalidRecipientError);
  assert.deepEqual(resolver.resolveOutboundTarget('998877665544@lid'), {
    jid: '998877665544@lid',
    kind: 'lid'
  });
});

test('RecipientResolver: builds Brazilian 9th-digit lookup candidates and picks canonical JID', () => {
  assert.deepEqual(buildPhoneLookupCandidates('5511987654321'), [
    '5511987654321@s.whatsapp.net',
    '551187654321@s.whatsapp.net'
  ]);
  assert.deepEqual(buildPhoneLookupCandidates('551187654321'), [
    '551187654321@s.whatsapp.net',
    '5511987654321@s.whatsapp.net'
  ]);
  assert.deepEqual(buildPhoneLookupCandidates('14155552671'), [
    '14155552671@s.whatsapp.net'
  ]);

  assert.equal(
    pickCanonicalWhatsAppJid(
      [{ jid: '551187654321@s.whatsapp.net', exists: true }],
      '5511987654321@s.whatsapp.net'
    ),
    '551187654321@s.whatsapp.net'
  );
  assert.equal(
    pickCanonicalWhatsAppJid([], '5511987654321@s.whatsapp.net'),
    null
  );
});
