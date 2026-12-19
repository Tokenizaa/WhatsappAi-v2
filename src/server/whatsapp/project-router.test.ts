import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProjectSelectionMessage, resolveCustomerFacingAgent, resolveInboundProject } from './project-router.ts';
import type { Project } from '../../types/index.ts';
const projects: Project[] = [
  { id: 'beleza-digital', name: 'Beleza Digital', description: '', status: 'active', createdAt: '', updatedAt: '' },
  { id: 'saude-defesai', name: 'Saúde DefesAi', description: '', status: 'active', createdAt: '', updatedAt: '' },
  { id: 'arquivado', name: 'Projeto Antigo', description: '', status: 'archived', createdAt: '', updatedAt: '' }
];
test('routes an explicit project mention', () => {
  const result = resolveInboundProject({ message: 'Olá, quero informações sobre Beleza Digital', projects });
  assert.equal(result.project?.id, 'beleza-digital');
});
test('routes a distinctive project-name token', () => {
  const result = resolveInboundProject({ message: 'Quero saber sobre beleza', projects });
  assert.equal(result.project?.id, 'beleza-digital');
});
test('normalizes accents', () => {
  const result = resolveInboundProject({ message: 'Quero falar sobre saude defesai', projects });
  assert.equal(result.project?.id, 'saude-defesai');
});
test('continues a unique existing project context', () => {
  const result = resolveInboundProject({ message: 'Quero mais detalhes', projects, activeProjectId: 'beleza-digital' });
  assert.equal(result.project?.id, 'beleza-digital');
  assert.equal(result.reason, 'existing_context');
});
test('does not guess when project intent is unresolved', () => {
  const result = resolveInboundProject({ message: 'Oi, tudo bem?', projects });
  assert.equal(result.project, null);
  assert.equal(result.reason, 'unresolved');
  assert.equal(result.candidates.length, 2);
});
test('clarification excludes archived projects', () => {
  const message = buildProjectSelectionMessage(projects);
  assert.match(message, /Beleza Digital/);
  assert.match(message, /Saúde DefesAi/);
  assert.doesNotMatch(message, /Projeto Antigo/);
});
const customerAgents = [
  { id: 'frontdesk', name: 'Recepção', title: 'Triagem', instructions: '', soul: '', channelRole: 'frontdesk' as const, intentKeywords: [], priority: 10 },
  { id: 'sales', name: 'Vendas', title: 'Comercial', instructions: '', soul: '', channelRole: 'sales' as const, intentKeywords: ['preço', 'comprar'], priority: 20 },
  { id: 'support', name: 'Suporte', title: 'Suporte', instructions: '', soul: '', channelRole: 'support' as const, intentKeywords: ['erro', 'não funciona'], priority: 20 }
];
test('routes commercial intent to the project sales agent', () => {
  assert.equal(resolveCustomerFacingAgent('Quero saber o preço', customerAgents)?.id, 'sales');
});
test('routes support intent to the project support agent', () => {
  assert.equal(resolveCustomerFacingAgent('O aplicativo está com erro', customerAgents)?.id, 'support');
});
test('keeps the active agent when the new message has no new intent', () => {
  assert.equal(resolveCustomerFacingAgent('Obrigado, entendi', customerAgents, 'sales')?.id, 'sales');
});
test('uses front desk for a new conversation without a clear intent', () => {
  assert.equal(resolveCustomerFacingAgent('Olá', customerAgents)?.id, 'frontdesk');
});