import test from 'node:test';
import assert from 'node:assert/strict';
import { filterEligibleCampaignContacts, personalizeCampaignMessage } from './campaign-worker.ts';
import type { Contact } from '../types/index.ts';

const contacts: Contact[] = [
  {
    id: 'c1', name: 'Ana Souza', phone: '5511999990001', company: 'Acme',
    tags: ['vip'], source: 'import', optInStatus: 'OPT_IN', optInDate: '2026-01-01T00:00:00.000Z', optInSource: 'Formulário de consentimento',
    createdAt: '2026-01-01T00:00:00.000Z', lastInteractionAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'c2', name: 'Bruno Lima', phone: '5511999990002', company: 'Beta',
    tags: ['lead'], source: 'import', optInStatus: 'OPT_OUT',
    createdAt: '2026-01-01T00:00:00.000Z', lastInteractionAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'c3', name: 'Carla Reis', phone: '5511999990003',
    tags: ['vip', 'lead'], source: 'manual', optInStatus: 'PENDING',
    createdAt: '2026-01-01T00:00:00.000Z', lastInteractionAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'c4', name: 'Diego Alves', phone: '5511999990004',
    tags: ['vip'], source: 'WhatsApp Baileys', optInStatus: 'OPT_IN',
    optInDate: '2026-01-01T00:00:00.000Z', optInSource: 'WhatsApp Inbound',
    createdAt: '2026-01-01T00:00:00.000Z', lastInteractionAt: '2026-01-01T00:00:00.000Z'
  }
];

test('campaign audience includes only explicit opt-in contacts and matching tags', () => {
  assert.deepEqual(filterEligibleCampaignContacts(contacts, ['vip']).map((contact) => contact.id), ['c1']);
});

test('campaign audience without tags still excludes opt-out and pending contacts', () => {
  assert.deepEqual(filterEligibleCampaignContacts(contacts, []).map((contact) => contact.id), ['c1']);
});

test('campaign templates personalize name and company placeholders', () => {
  assert.equal(
    personalizeCampaignMessage('Olá {{primeiro_nome}} {{nome}} da {{empresa}}', contacts[0]),
    'Olá Ana Ana Souza da Acme'
  );
});
