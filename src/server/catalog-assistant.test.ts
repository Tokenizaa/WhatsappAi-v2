import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalogAssistantReply } from './catalog-assistant.ts';
import type { ProductItem } from '../types/index.ts';

const products: ProductItem[] = [
  {
    id: 'prod-1',
    title: 'Plano Essencial',
    price: 49.9,
    currency: 'BRL',
    description: 'Automação básica de atendimento.',
    imageUrl: '',
    sku: 'ESS-01',
    inStock: true,
    category: 'Planos',
    retailerId: 'default'
  },
  {
    id: 'prod-2',
    title: 'Plano Profissional',
    price: 99,
    currency: 'BRL',
    description: 'Automação avançada.',
    imageUrl: '',
    sku: 'PRO-01',
    inStock: false,
    category: 'Planos',
    retailerId: 'default'
  }
];

test('answers a price question from the exact catalog item', () => {
  const reply = buildCatalogAssistantReply('Qual o preço do Plano Essencial?', products);
  assert.match(reply || '', /R\$\s*49,90/);
  assert.match(reply || '', /Disponível em estoque/);
});

test('does not invent a price when no product matches', () => {
  const reply = buildCatalogAssistantReply('Qual o preço do Plano Premium?', products);
  assert.match(reply || '', /Não encontrei esse item/);
  assert.doesNotMatch(reply || '', /R\$/);
});

test('lists only products currently available in the catalog', () => {
  const reply = buildCatalogAssistantReply('Quero ver o catálogo de produtos', products);
  assert.match(reply || '', /Plano Essencial/);
  assert.doesNotMatch(reply || '', /Plano Profissional/);
});

test('returns null for questions outside catalog and commercial intent', () => {
  assert.equal(buildCatalogAssistantReply('Olá, tudo bem?', products), null);
});
