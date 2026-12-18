import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { pgRepo } from './src/db/repository.ts';
import {
  createInvitedUser,
  deleteUserById,
  getOrCreateUser,
  listSystemUsers,
  mapDbUserToSystemUser,
  updateUserById,
} from './src/db/users.ts';
import {
  requireAuth,
  requirePermission,
  verifyAndSyncFirebaseToken,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  CrmOrchestrator,
  createDbOutboundStore,
  createDbProviderMessagePersistence,
} from './src/server/crm-orchestrator.ts';
import { EventBus } from './src/server/whatsapp/observability.ts';
import { WhatsAppProvider } from './src/server/whatsapp/whatsapp-provider.ts';
import { createWhatsAppApiRouter } from './src/server/whatsapp/api-adapter.ts';
import { aiService } from './src/server/ai-service.ts';\nimport { pool } from './src/db/index.ts';
import { CampaignWorker } from './src/server/campaign-worker.ts';
import { pgAuthBackend } from './src/db/wa-auth-backend.ts';
import { validatePublicHttpUrl } from './src/server/webhook-security.ts';
import { canAccessAssignedRecord } from './src/server/auth-helpers.ts';
import type { SystemSettings, UserRole } from './src/types/index.ts';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const eventBus = new EventBus();
const whatsappProvider = new WhatsAppProvider({
  authBackend: pgAuthBackend,
  mediaStorage: pgRepo,
  outboundStore: createDbOutboundStore(pgRepo),
  providerMessageStore: createDbProviderMessagePersistence(pgRepo),
});
const crmOrchestrator = new CrmOrchestrator(whatsappProvider, eventBus, pgRepo);
const campaignWorker = new CampaignWorker(whatsappProvider, pgRepo, eventBus);

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Request logging middleware (without exposing credentials)
app.use((req, _res, next) => {
  if (req.path.startsWith('/api') && !req.path.includes('/events') && !req.path.includes('/auth')) {
    console.log(`[API] ${req.method} ${req.path}`);
  }
  next();
});

// ==========================================
// HEALTH CHECK (público - sem consultas eager ao banco)
// ==========================================
app.get(['/api/health', '/healthz'], (_req, res) => {
  res.status(200).json({
    status: 'healthy',
    revision: process.env.K_REVISION || null,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/health/ready', async (_req, res) => {
  try {
    await pgRepo.ping();
    res.status(200).json({
      status: 'ready',
      database: 'connected',
      revision: process.env.K_REVISION || null,
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({
      status: 'not_ready',
      database: 'unavailable',
      revision: process.env.K_REVISION || null,
      timestamp: new Date().toISOString(),
    });
  }
});

// ==========================================
// REAL-TIME SERVER-SENT EVENTS (SSE)
// ==========================================
app.get('/api/events', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Não autenticado', code: 'UNAUTHORIZED' });
  }

  let authenticatedUser: Awaited<ReturnType<typeof verifyAndSyncFirebaseToken>>['systemUser'];
  try {
    const verified = await verifyAndSyncFirebaseToken(token);
    authenticatedUser = verified.systemUser;
    if (authenticatedUser.status !== 'active') {
      return res.status(403).json({ error: 'Usuário inativo', code: 'FORBIDDEN' });
    }
  } catch (err) {
    console.error('[SSE] Token verification failed:', err);
    return res.status(401).json({ error: 'Token inválido ou expirado', code: 'UNAUTHORIZED' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  res.write(`data: ${JSON.stringify({ event: 'connected', timestamp: new Date().toISOString() })}\n\n`);

  const listener = (payload: unknown) => {
    const envelope = payload as { event?: string; data?: any };
    if (authenticatedUser.role === 'agent') {
      const eventName = envelope.event || '';
      const data = envelope.data;
      if (eventName === 'message.received' || eventName === 'conversation.updated') {
        const conversation = eventName === 'message.received' ? data?.conversation : data;
        if (!conversation || !canAccessAssignedRecord(authenticatedUser, conversation.assignedAgentId)) return;
      } else if (eventName.startsWith('lead.')) {
        if (!data || !canAccessAssignedRecord(authenticatedUser, data.assignedAgentId)) return;
      } else if (eventName === 'contact.created' || eventName === 'contact.updated') {
        if (!data || !canAccessAssignedRecord(authenticatedUser, data.assignedAgentId)) return;
      } else {
        return;
      }
    }
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  eventBus.on('event', listener);

  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    eventBus.off('event', listener);
  });
});

// ==========================================
// PROTECTED API MIDDLEWARE (Firebase Auth ID Token)
// ==========================================
app.use('/api', requireAuth());

// Inbound WhatsApp media is stored in PostgreSQL and served only to authenticated users.
app.get('/api/media/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '');
    if (!/^media-[a-z0-9-]+$/i.test(id)) {
      return res.status(400).json({ error: 'Identificador de mídia inválido' });
    }
    const media = await pgRepo.getMediaFile(id);
    if (!media) return res.status(404).json({ error: 'Mídia não encontrada' });

    const fileName = path.basename(media.fileName || 'whatsapp-media');
    res.setHeader('Content-Type', media.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', String(media.sizeBytes));
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(media.buffer);
  } catch (error: unknown) {
    return res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao carregar mídia' });
  }
});

// ==========================================
// AUTHENTICATED USER PROFILE & RBAC TEAM ROUTES
// ==========================================
app.get('/api/auth/me', async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const email = req.user!.email ?? '';
    const name = typeof req.user!.name === 'string' ? req.user!.name : undefined;
    const avatar = typeof req.user!.picture === 'string' ? req.user!.picture : undefined;
    const dbUser = await getOrCreateUser({ uid, email, name, avatar });
    res.json({ user: mapDbUserToSystemUser(dbUser) });
  } catch (error: unknown) {
    console.error('Failed to sync authenticated user:', error);
    const message = error instanceof Error ? error.message : 'Failed to load user profile';
    res.status(500).json({ error: message });
  }
});

app.get('/api/auth/users', requireAuth(['super_admin', 'admin']), async (_req, res) => {
  try {
    const users = await listSystemUsers();
    res.json(users);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load users';
    res.status(500).json({ error: message });
  }
});

app.post('/api/auth/users/invite', requireAuth(['super_admin', 'admin']), async (req: AuthRequest, res) => {
  try {
    const { name, email, role = 'agent' } = req.body as {
      name?: string;
      email?: string;
      role?: UserRole;
    };
    const normalizedRole = role || 'agent';
    if (!name?.trim() || !email?.trim()) {
      return res.status(400).json({ error: 'Nome e e-mail são obrigatórios' });
    }
    if (!['agent', 'supervisor', 'admin'].includes(normalizedRole)) {
      return res.status(400).json({ error: 'Função de usuário inválida' });
    }
    if (req.auth?.user.role === 'admin' && normalizedRole === 'admin') {
      return res.status(403).json({ error: 'Somente Super Admin pode cadastrar outro administrador' });
    }
    const invited = await createInvitedUser({
      name: name.trim(),
      email: email.trim(),
      role: normalizedRole,
    });
    await pgRepo.addLog('info', 'auth', `Acesso pré-cadastrado para ${invited.email} por ${req.auth!.user.email}`);
    res.status(201).json({ user: invited });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Falha ao pré-cadastrar usuário';
    const status = message.includes('Já existe um usuário') ? 409 : 500;
    res.status(status).json({ error: message });
  }
});

app.put('/api/auth/users/:id', requireAuth(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const numericId = Number(req.params.id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return res.status(400).json({ error: 'ID de usuário inválido' });
    }
    const { name, email, role, status, avatar } = req.body as {
      name?: string;
      email?: string;
      role?: UserRole;
      status?: 'active' | 'inactive';
      avatar?: string;
    };
    const updated = await updateUserById(numericId, { name, email, role, status, avatar });
    if (!updated) return res.status(404).json({ error: 'Usuário não encontrado' });
    await pgRepo.addLog('info', 'auth', `Usuário atualizado: ${updated.email} por ${req.auth!.user.email}`);
    res.json(updated);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to update user';
    res.status(500).json({ error: message });
  }
});

app.delete('/api/auth/users/:id', requireAuth(['super_admin']), async (req: AuthRequest, res) => {
  try {
    const numericId = Number(req.params.id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return res.status(400).json({ error: 'ID de usuário inválido' });
    }
    if (String(numericId) === req.auth!.user.id) {
      return res.status(400).json({ error: 'Não pode excluir a si mesmo' });
    }
    const success = await deleteUserById(numericId);
    if (!success) return res.status(404).json({ error: 'Usuário não encontrado' });
    await pgRepo.addLog('info', 'auth', `Usuário excluído: ${req.params.id} por ${req.auth!.user.email}`);
    res.json({ message: 'Usuário excluído com sucesso' });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete user';
    res.status(500).json({ error: message });
  }
});

// ==========================================
// REST API ENDPOINTS (Cloud SQL PostgreSQL + Drizzle)
// ==========================================

// --- WhatsApp Instances & Messaging (Baileys) ---
app.use(
  '/api',
  createWhatsAppApiRouter({
    provider: whatsappProvider,
    db: pgRepo,
    orchestrator: crmOrchestrator,
  }),
);

// --- Product Catalog ---
app.get('/api/catalog', async (_req, res) => {
  try {
    res.json(await pgRepo.getProducts());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load catalog' });
  }
});

app.post('/api/catalog', requirePermission('catalog', 'write'), async (req, res) => {
  try {
    const { title, price, description, imageUrl, sku, inStock, category } = req.body;
    if (!title || price === undefined) {
      return res.status(400).json({ error: 'Título e preço são obrigatórios' });
    }
    const prod = await pgRepo.createProduct({
      title,
      price: Number(price),
      currency: 'BRL',
      description: description || '',
      imageUrl:
        imageUrl ||
        'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=600&auto=format&fit=crop&q=80',
      sku: sku || `SKU-${Date.now().toString(36).toUpperCase()}`,
      inStock: inStock !== undefined ? inStock : true,
      category: category || 'Geral',
      retailerId: `ret_${Date.now().toString(36)}`,
    });
    eventBus.broadcast('catalog.updated', prod);
    res.status(201).json(prod);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create product' });
  }
});

app.put('/api/catalog/:id', requirePermission('catalog', 'write'), async (req, res) => {
  try {
    const updated = await pgRepo.updateProduct(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Produto não encontrado' });
    eventBus.broadcast('catalog.updated', updated);
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update product' });
  }
});

app.delete('/api/catalog/:id', requirePermission('catalog', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteProduct(req.params.id);
    if (!success) return res.status(404).json({ error: 'Produto não encontrado' });
    res.json({ message: 'Produto excluído do catálogo' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete product' });
  }
});

// --- Campaigns (Baileys) ---
app.get('/api/campaigns', async (_req, res) => {
  try {
    res.json(await pgRepo.getCampaigns());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load campaigns' });
  }
});

app.post('/api/campaigns', requirePermission('campaigns', 'write'), async (req, res) => {
  try {
    const { name, message, instanceId, targetTags } = req.body;
    if (!name || !message || !instanceId) {
      return res.status(400).json({ error: 'Nome, mensagem e instanceId são obrigatórios' });
    }
    const inst = await pgRepo.getInstance(instanceId);
    if (!inst) return res.status(404).json({ error: 'Instância não encontrada' });

    const tags = Array.isArray(targetTags) ? targetTags : [];
    const allContacts = await pgRepo.getContacts();
    const eligibleContacts = allContacts.filter(
      (c) =>
        c.optInStatus === 'OPT_IN' &&
        (tags.length === 0 || tags.some((tag: string) => c.tags.includes(tag))),
    );

    const camp = await pgRepo.createCampaign({
      name,
      message,
      instanceId,
      status: 'scheduled',
      audienceCount: eligibleContacts.length,
      targetTags: tags,
    });
    res.status(201).json(camp);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create campaign' });
  }
});

app.post('/api/campaigns/:id/start', requirePermission('campaigns', 'write'), async (req, res) => {
  try {
    const campaign = await campaignWorker.enqueue(req.params.id);
    return res.status(202).json({
      message: 'Campanha aceita e processada em segundo plano.',
      campaign
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Falha ao iniciar campanha';
    const status = message === 'Campanha não encontrada' ? 404 : 409;
    return res.status(status).json({ error: message });
  }
});

app.post('/api/campaigns/:id/cancel', requirePermission('campaigns', 'write'), async (req, res) => {
  try {
    const campaign = await campaignWorker.cancel(req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campanha não encontrada' });
    return res.json({ message: 'Cancelamento solicitado.', campaign });
  } catch (error: unknown) {
    return res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao cancelar campanha' });
  }
});

// --- Conversations ---
app.get('/api/conversations', async (req: AuthRequest, res) => {
  try {
    const conversations = await pgRepo.getConversations();
    const visible = req.auth?.user
      ? conversations.filter((conversation) => canAccessAssignedRecord(req.auth!.user, conversation.assignedAgentId))
      : [];
    res.json(visible);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load conversations' });
  }
});

app.get('/api/conversations/:id', async (req: AuthRequest, res) => {
  try {
    const conv = await pgRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversa não encontrada' });
    if (!canAccessAssignedRecord(req.auth!.user, conv.assignedAgentId)) {
      return res.status(403).json({ error: 'Esta conversa está atribuída a outro atendente.' });
    }
    res.json(conv);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load conversation' });
  }
});

app.post('/api/conversations/:id/assign', requirePermission('contacts', 'write'), async (req, res) => {
  try {
    const { agentId, agentName } = req.body;
    const existing = await pgRepo.getConversation(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Conversa não encontrada' });
    const currentUser = req.auth!.user;
    if (!canAccessAssignedRecord(currentUser, existing.assignedAgentId)) {
      return res.status(403).json({ error: 'Esta conversa está atribuída a outro atendente.' });
    }
    if (currentUser.role === 'agent' && String(agentId) !== currentUser.id) {
      return res.status(403).json({ error: 'Atendentes só podem assumir conversas para si mesmos.' });
    }
    const updated = await pgRepo.updateConversation(req.params.id, {
      assignedAgentId: agentId,
      assignedAgentName: agentName,
    });
    if (!updated) return res.status(404).json({ error: 'Conversa não encontrada' });
    eventBus.broadcast('conversation.updated', updated);
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to assign conversation' });
  }
});

app.post('/api/conversations/:id/status', requirePermission('contacts', 'write'), async (req, res) => {
  try {
    const { status } = req.body;
    const existing = await pgRepo.getConversation(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Conversa não encontrada' });
    if (!canAccessAssignedRecord(req.auth!.user, existing.assignedAgentId)) {
      return res.status(403).json({ error: 'Esta conversa está atribuída a outro atendente.' });
    }
    const updated = await pgRepo.updateConversation(req.params.id, { status });
    if (!updated) return res.status(404).json({ error: 'Conversa não encontrada' });
    eventBus.broadcast('conversation.updated', updated);
    if (status === 'closed') {
      void crmOrchestrator.dispatchWebhooks('conversation.closed', updated);
    }
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update conversation status' });
  }
});

app.post('/api/conversations/:id/read', requirePermission('contacts', 'write'), async (req: AuthRequest, res) => {
  try {
    const existing = await pgRepo.getConversation(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Conversa não encontrada' });
    if (!canAccessAssignedRecord(req.auth!.user, existing.assignedAgentId)) {
      return res.status(403).json({ error: 'Esta conversa está atribuída a outro atendente.' });
    }
    const updated = await pgRepo.updateConversation(req.params.id, { unreadCount: 0 });
    if (!updated) return res.status(404).json({ error: 'Conversa não encontrada' });
    eventBus.broadcast('conversation.updated', updated);
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to mark conversation read' });
  }
});

app.post('/api/conversations/:id/favorite', requirePermission('contacts', 'write'), async (req, res) => {
  try {
    const conv = await pgRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversa não encontrada' });
    if (!canAccessAssignedRecord(req.auth!.user, conv.assignedAgentId)) {
      return res.status(403).json({ error: 'Esta conversa está atribuída a outro atendente.' });
    }
    const updated = await pgRepo.updateConversation(req.params.id, { isFavorite: !conv.isFavorite });
    eventBus.broadcast('conversation.updated', updated);
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update favorite' });
  }
});

app.post('/api/conversations/:id/archive', requirePermission('contacts', 'write'), async (req, res) => {
  try {
    const conv = await pgRepo.getConversation(req.params.id);
    if (!conv) return res.status(404).json({ error: 'Conversa não encontrada' });
    if (!canAccessAssignedRecord(req.auth!.user, conv.assignedAgentId)) {
      return res.status(403).json({ error: 'Esta conversa está atribuída a outro atendente.' });
    }
    const updated = await pgRepo.updateConversation(req.params.id, { isArchived: !conv.isArchived });
    eventBus.broadcast('conversation.updated', updated);
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to archive conversation' });
  }
});

// --- Contacts ---
app.get('/api/contacts', async (_req, res) => {
  try {
    res.json(await pgRepo.getContacts());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load contacts' });
  }
});

app.post('/api/contacts', requirePermission('contacts', 'write'), async (req, res) => {
  try {
    const { name, phone, email, company, tags, notes, source, optInStatus } = req.body;
    if (!name || !phone) {
      return res.status(400).json({ error: 'Nome e telefone são obrigatórios' });
    }
    const contact = await pgRepo.createContact({
      name,
      phone,
      email,
      company,
      tags,
      notes,
      source,
      optInStatus,
    });
    eventBus.broadcast('contact.created', contact);
    void crmOrchestrator.dispatchWebhooks('contact.created', contact);
    res.status(201).json(contact);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create contact' });
  }
});

app.put('/api/contacts/:id', requirePermission('contacts', 'write'), async (req, res) => {
  try {
    const updated = await pgRepo.updateContact(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Contato não encontrado' });
    eventBus.broadcast('contact.updated', updated);
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update contact' });
  }
});

app.delete('/api/contacts/:id', requirePermission('contacts', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteContact(req.params.id);
    if (!success) return res.status(404).json({ error: 'Contato não encontrado' });
    res.json({ message: 'Contato excluído com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete contact' });
  }
});

app.post('/api/contacts/import', requirePermission('contacts', 'write'), async (req, res) => {
  try {
    const { contacts } = req.body;
    if (!Array.isArray(contacts)) {
      return res.status(400).json({ error: 'Lista de contatos inválida' });
    }
    const created: any[] = [];
    for (const item of contacts) {
      if (item.name && item.phone) {
        created.push(await pgRepo.createContact(item));
      }
    }
    await pgRepo.addLog('info', 'crm', `${created.length} contatos importados via CSV.`);
    for (const contact of created) {
      void crmOrchestrator.dispatchWebhooks('contact.created', contact);
    }
    res.json({ importedCount: created.length, contacts: created });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to import contacts' });
  }
});

// --- CRM Leads ---
app.get('/api/leads', async (req: AuthRequest, res) => {
  try {
    const leads = await pgRepo.getLeads();
    const visible = req.auth?.user
      ? leads.filter((lead) => canAccessAssignedRecord(req.auth!.user, lead.assignedAgentId))
      : [];
    res.json(visible);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load leads' });
  }
});

app.post('/api/leads', requirePermission('leads', 'write'), async (req: AuthRequest, res) => {
  try {
    const {
      title,
      stageId,
      value,
      contactName,
      contactPhone,
      company,
      priority,
      notes,
      tags,
      productId,
      productName,
      assignedAgentId,
      assignedAgentName,
    } = req.body;
    if (!title || !stageId) {
      return res.status(400).json({ error: 'Título e etapa do funil são obrigatórios' });
    }
    const actor = req.auth!.user;
    const effectiveAssignedAgentId = actor.role === 'agent' ? actor.id : assignedAgentId;
    const effectiveAssignedAgentName = actor.role === 'agent' ? actor.name : assignedAgentName;
    const lead = await pgRepo.createLead({
      title,
      stageId,
      value,
      contactName,
      contactPhone,
      company,
      priority,
      notes,
      tags,
      productId,
      productName,
      assignedAgentId: effectiveAssignedAgentId,
      assignedAgentName: effectiveAssignedAgentName,
    });
    eventBus.broadcast('lead.created', lead);
    void crmOrchestrator.dispatchWebhooks('lead.created', lead);
    res.status(201).json(lead);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create lead' });
  }
});

app.put('/api/leads/:id', requirePermission('leads', 'write'), async (req: AuthRequest, res) => {
  try {
    const existing = (await pgRepo.getLeads()).find((lead) => lead.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Lead não encontrado' });
    if (!canAccessAssignedRecord(req.auth!.user, existing.assignedAgentId)) {
      return res.status(403).json({ error: 'Este lead está atribuído a outro atendente.' });
    }
    if (req.auth!.user.role === 'agent' && req.body.assignedAgentId !== undefined && String(req.body.assignedAgentId) !== req.auth!.user.id) {
      return res.status(403).json({ error: 'Atendentes não podem transferir leads para outros usuários.' });
    }
    const updated = await pgRepo.updateLead(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Lead não encontrado' });
    eventBus.broadcast('lead.updated', updated);
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update lead' });
  }
});

app.post('/api/leads/:id/move', requirePermission('leads', 'write'), async (req: AuthRequest, res) => {
  try {
    const existing = (await pgRepo.getLeads()).find((lead) => lead.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Lead não encontrado' });
    if (!canAccessAssignedRecord(req.auth!.user, existing.assignedAgentId)) {
      return res.status(403).json({ error: 'Este lead está atribuído a outro atendente.' });
    }
    const { stageId } = req.body;
    if (!stageId) return res.status(400).json({ error: 'stageId é obrigatório' });
    const lead = await pgRepo.moveLeadStage(req.params.id, stageId);
    if (!lead) return res.status(404).json({ error: 'Lead não encontrado' });
    eventBus.broadcast('lead.moved', lead);
    void crmOrchestrator.dispatchWebhooks('lead.moved', lead);
    res.json(lead);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to move lead' });
  }
});

app.delete('/api/leads/:id', requirePermission('leads', 'write'), async (req: AuthRequest, res) => {
  try {
    const existing = (await pgRepo.getLeads()).find((lead) => lead.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Lead não encontrado' });
    if (!canAccessAssignedRecord(req.auth!.user, existing.assignedAgentId)) {
      return res.status(403).json({ error: 'Este lead está atribuído a outro atendente.' });
    }
    const success = await pgRepo.deleteLead(req.params.id);
    if (!success) return res.status(404).json({ error: 'Lead não encontrado' });
    res.json({ message: 'Lead excluído com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete lead' });
  }
});

// --- Pipelines ---
app.get('/api/pipelines', async (_req, res) => {
  try {
    res.json(await pgRepo.getPipelines());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load pipelines' });
  }
});

// --- Automations ---
app.get('/api/automations', async (_req, res) => {
  try {
    res.json(await pgRepo.getAutomations());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load automations' });
  }
});

app.post('/api/automations', requirePermission('automations', 'write'), async (req, res) => {
  try {
    const { title, description, trigger, triggerConfig, actions, isActive } = req.body;
    const supportedTriggers = new Set(['message_received', 'keyword_matched']);
    const supportedActions = new Set(['send_message', 'add_tag', 'trigger_webhook']);
    if (!title || !String(title).trim() || !supportedTriggers.has(trigger)) {
      return res.status(400).json({ error: 'Informe um título e um gatilho atualmente suportado.' });
    }
    if (trigger === 'keyword_matched' && !String(triggerConfig?.keyword || '').trim()) {
      return res.status(400).json({ error: 'Informe a palavra-chave que será monitorada.' });
    }
    if (!Array.isArray(actions) || actions.length === 0 || actions.some((action: any) =>
      !supportedActions.has(action?.type) || !action?.config || typeof action.config !== 'object'
    )) {
      return res.status(400).json({ error: 'As ações devem ser válidas: enviar mensagem, adicionar tag ou disparar webhook.' });
    }
    const rule = await pgRepo.createAutomation({
      title,
      description: description || '',
      trigger,
      triggerConfig: triggerConfig || {},
      actions: actions || [],
      isActive: isActive !== undefined ? isActive : true,
    });
    res.status(201).json(rule);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create automation' });
  }
});

app.put('/api/automations/:id', requirePermission('automations', 'write'), async (req, res) => {
  try {
    const updated = await pgRepo.updateAutomation(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Regra de automação não encontrada' });
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update automation' });
  }
});

app.delete('/api/automations/:id', requirePermission('automations', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteAutomation(req.params.id);
    if (!success) return res.status(404).json({ error: 'Regra de automação não encontrada' });
    res.json({ message: 'Automação excluída com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete automation' });
  }
});

// --- Chatbot ---
app.get('/api/chatbot', async (_req, res) => {
  try {
    res.json(await pgRepo.getChatbotConfig());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load chatbot config' });
  }
});

app.put('/api/chatbot', requirePermission('chatbot', 'write'), async (req, res) => {
  try {
    const updated = await pgRepo.updateChatbotConfig(req.body);
    res.json(updated);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to update chatbot config' });
  }
});

// --- AI Copilot Suggestion ---
app.post('/api/ai/suggest', async (req, res) => {
  try {
    const { message, context, prompt } = req.body;
    const reply = await aiService.generateChatbotReply(message || '', context || [], prompt);
    res.json({ suggestion: reply });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- Webhooks ---
app.get('/api/webhooks', async (_req, res) => {
  try {
    res.json(await pgRepo.getWebhooks());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load webhooks' });
  }
});

app.post('/api/webhooks', requirePermission('webhooks', 'write'), async (req, res) => {
  try {
    const { url, description, events, secret } = req.body;
    if (!url) return res.status(400).json({ error: 'URL é obrigatória' });
    try {
      await validatePublicHttpUrl(url);
    } catch (err: any) {
      return res.status(400).json({ error: err.message || 'URL de webhook inválida' });
    }
    const wh = await pgRepo.createWebhook({
      url,
      description: description || '',
      events: events || ['*'],
      secret: secret || `whsec_${crypto.randomBytes(32).toString('hex')}`,
      isActive: true,
    });
    res.status(201).json(wh);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create webhook' });
  }
});

app.delete('/api/webhooks/:id', requirePermission('webhooks', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteWebhook(req.params.id);
    if (!success) return res.status(404).json({ error: 'Webhook não encontrado' });
    res.json({ message: 'Webhook excluído com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete webhook' });
  }
});

app.post('/api/webhooks/:id/test', requirePermission('webhooks', 'write'), async (req, res) => {
  try {
    const wh = (await pgRepo.getWebhooks()).find((w) => w.id === req.params.id);
    if (!wh) return res.status(404).json({ error: 'Webhook não encontrado' });
    if (!wh.isActive) return res.status(409).json({ error: 'Ative o webhook antes de testar' });

    const results = await crmOrchestrator.dispatchWebhooks(
      'ping.test',
      {
        test: true,
        webhookId: wh.id,
        timestamp: new Date().toISOString(),
        message: 'Disparo de teste da plataforma WhatsBot',
      },
      wh.id,
    );
    const delivery = results[0];

    if (!delivery?.ok) {
      return res.status(502).json({
        error: 'O endpoint não confirmou o recebimento do teste',
        delivery: delivery || null,
      });
    }

    res.json({ message: 'Webhook respondeu com sucesso', webhook: wh, delivery });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to test webhook' });
  }
});

app.get('/api/webhooks/logs', async (_req, res) => {
  try {
    res.json(await pgRepo.getWebhookLogs());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load webhook logs' });
  }
});


/* Project-scoped AI agent organization */
app.get('/api/agents',async(_req,res)=>{try{const q=await pool.query("SELECT * FROM public.whatsbot_agents WHERE project_id='whatsbot' ORDER BY CASE role WHEN 'executive' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END,department,title");res.json(q.rows);}catch(e){res.status(500).json({error:e instanceof Error?e.message:'Falha ao carregar agentes. Aplique a migração 0012.'});}});
app.post('/api/agents',requirePermission('users','write'),async(req,res)=>{try{const b=req.body||{};if(!b.name||!b.title||!['manager','specialist'].includes(b.role))return res.status(400).json({error:'Nome, cargo e papel válido são obrigatórios.'});const id='agent-'+crypto.randomUUID();const q=await pool.query("INSERT INTO public.whatsbot_agents(id,project_id,name,title,role,department,reports_to,instructions,soul,model) VALUES($1,'whatsbot',$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",[id,b.name,b.title,b.role,b.department||'Geral',b.reports_to||null,b.instructions||'',b.soul||'',b.model||'gemini-2.5-flash']);res.status(201).json(q.rows[0]);}catch(e){res.status(400).json({error:e instanceof Error?e.message:'Falha ao criar agente.'});}});
app.put('/api/agents/:id',requirePermission('users','write'),async(req,res)=>{try{const b=req.body||{};const cur=await pool.query("SELECT * FROM public.whatsbot_agents WHERE id=$1 AND project_id='whatsbot'",[req.params.id]);if(!cur.rowCount)return res.status(404).json({error:'Agente não encontrado.'});const parent=b.reports_to===undefined?cur.rows[0].reports_to:b.reports_to;if(req.params.id==='wb-ceo'&&parent)return res.status(400).json({error:'CEO é a raiz.'});if(parent===req.params.id)return res.status(400).json({error:'Hierarquia cíclica.'});if(parent){const p=await pool.query("SELECT id FROM public.whatsbot_agents WHERE id=$1 AND project_id='whatsbot'",[parent]);if(!p.rowCount)return res.status(400).json({error:'Gestor não encontrado.'});const cyc=await pool.query("WITH RECURSIVE c AS (SELECT id,reports_to FROM public.whatsbot_agents WHERE id=$1 UNION ALL SELECT a.id,a.reports_to FROM public.whatsbot_agents a JOIN c ON a.id=c.reports_to WHERE a.project_id='whatsbot') SELECT 1 FROM c WHERE id=$2",[parent,req.params.id]);if(cyc.rowCount)return res.status(400).json({error:'Essa alteração criaria um ciclo.'});}const fields=['name','title','department','status','model','instructions','soul','heartbeat_enabled'];const v:any[]=[];const s:string[]=[];for(const k of fields)if(b[k]!==undefined){v.push(b[k]);s.push(k+'=
app.get('/api/analytics', async (_req, res) => {
  try {
    res.json(await pgRepo.getAnalyticsSummary());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load analytics' });
  }
});

// --- Users & Team ---
app.get('/api/users', requirePermission('users', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getUsers());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load users' });
  }
});

// --- System Settings ---
app.get('/api/settings', requirePermission('settings', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getSettings());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao carregar configurações' });
  }
});

app.put('/api/settings', requirePermission('settings', 'write'), async (req, res) => {
  try {
    const body = req.body as Partial<SystemSettings>;
    const updates: Partial<SystemSettings> = {};
    if (body.orgName !== undefined) {
      if (typeof body.orgName !== 'string' || !body.orgName.trim() || body.orgName.trim().length > 120) {
        return res.status(400).json({ error: 'Nome da organização inválido.' });
      }
      updates.orgName = body.orgName.trim();
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !body.timezone.trim()) {
        return res.status(400).json({ error: 'Fuso horário inválido.' });
      }
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: body.timezone.trim() });
      } catch {
        return res.status(400).json({ error: 'Fuso horário não reconhecido.' });
      }
      updates.timezone = body.timezone.trim();
    }
    if (body.campaignDelayMs !== undefined) {
      const delay = Number(body.campaignDelayMs);
      if (!Number.isInteger(delay) || delay < 1000 || delay > 60000) {
        return res.status(400).json({ error: 'O intervalo de campanha deve estar entre 1.000 e 60.000 ms.' });
      }
      updates.campaignDelayMs = delay;
    }
    const settings = await pgRepo.updateSettings(updates);
    await pgRepo.addLog('info', 'auth', `Configurações do sistema atualizadas por ${(req as AuthRequest).auth?.user.email || 'usuário'}`);
    res.json(settings);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao salvar configurações' });
  }
});

// --- API Keys ---
app.get('/api/apikeys', requirePermission('apikeys', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getApiKeys());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load API keys' });
  }
});

app.post('/api/apikeys', requirePermission('apikeys', 'write'), async (req: AuthRequest, res) => {
  try {
    if (req.auth?.user.id.startsWith('apikey:')) {
      return res.status(403).json({ error: 'Uma API key não pode criar outra chave.' });
    }
    const { name } = req.body as { name?: string };
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Informe um nome para a chave de API.' });
    }
    const created = await pgRepo.createApiKey({
      name: name.trim(),
      // Until per-route scopes are enforced consistently, issue only explicit
      // full-access integration keys rather than implying narrower permissions.
      permissions: ['*'],
      createdByUserId: req.auth?.dbUser?.id,
    });
    await pgRepo.addLog('info', 'auth', `Chave de API criada: ${name.trim()} por ${req.auth!.user.email}`);
    res.status(201).json(created);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao criar chave de API.' });
  }
});

app.delete('/api/apikeys/:id', requirePermission('apikeys', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteApiKey(req.params.id);
    if (!success) return res.status(404).json({ error: 'Chave não encontrada' });
    res.json({ message: 'Chave removida com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete API key' });
  }
});

// --- Logs ---
app.get('/api/logs', async (_req, res) => {
  try {
    res.json(await pgRepo.getLogs());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load logs' });
  }
});

// ==========================================
// VITE DEV SERVER OR STATIC ASSETS
// ==========================================
async function startServer() {
  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        let template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[WhatsBot] Server running on http://0.0.0.0:${PORT} in ${
        isProduction ? 'production' : 'development'
      } mode`,
    );
    void campaignWorker.recoverStaleRunningCampaigns().then((count) => {
      if (count > 0) console.warn(`[CampaignWorker] ${count} campanha(s) interrompida(s) foram marcadas como canceladas para evitar reenvio automático.`);
    }).catch((err) => {
      console.error('[CampaignWorker] Failed to recover interrupted campaigns:', err);
    });
    void whatsappProvider.start().catch((err) => {
      console.error('[WhatsBot] Failed to recover persisted WhatsApp sessions:', err);
    });
  });

  const handleShutdown = async (signal: string) => {
    console.log(`[WhatsBot] Received ${signal}; closing sockets without logging out...`);
    await whatsappProvider.stop().catch(() => undefined);
    server.close(() => process.exit(0));
  };

  process.once('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
}

startServer().catch((err) => {
  console.error('[WhatsBot] Startup failed:', err);
});
+v.length);}v.push(parent);s.push('reports_to=
app.get('/api/analytics', async (_req, res) => {
  try {
    res.json(await pgRepo.getAnalyticsSummary());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load analytics' });
  }
});

// --- Users & Team ---
app.get('/api/users', requirePermission('users', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getUsers());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load users' });
  }
});

// --- System Settings ---
app.get('/api/settings', requirePermission('settings', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getSettings());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao carregar configurações' });
  }
});

app.put('/api/settings', requirePermission('settings', 'write'), async (req, res) => {
  try {
    const body = req.body as Partial<SystemSettings>;
    const updates: Partial<SystemSettings> = {};
    if (body.orgName !== undefined) {
      if (typeof body.orgName !== 'string' || !body.orgName.trim() || body.orgName.trim().length > 120) {
        return res.status(400).json({ error: 'Nome da organização inválido.' });
      }
      updates.orgName = body.orgName.trim();
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !body.timezone.trim()) {
        return res.status(400).json({ error: 'Fuso horário inválido.' });
      }
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: body.timezone.trim() });
      } catch {
        return res.status(400).json({ error: 'Fuso horário não reconhecido.' });
      }
      updates.timezone = body.timezone.trim();
    }
    if (body.campaignDelayMs !== undefined) {
      const delay = Number(body.campaignDelayMs);
      if (!Number.isInteger(delay) || delay < 1000 || delay > 60000) {
        return res.status(400).json({ error: 'O intervalo de campanha deve estar entre 1.000 e 60.000 ms.' });
      }
      updates.campaignDelayMs = delay;
    }
    const settings = await pgRepo.updateSettings(updates);
    await pgRepo.addLog('info', 'auth', `Configurações do sistema atualizadas por ${(req as AuthRequest).auth?.user.email || 'usuário'}`);
    res.json(settings);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao salvar configurações' });
  }
});

// --- API Keys ---
app.get('/api/apikeys', requirePermission('apikeys', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getApiKeys());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load API keys' });
  }
});

app.post('/api/apikeys', requirePermission('apikeys', 'write'), async (req: AuthRequest, res) => {
  try {
    if (req.auth?.user.id.startsWith('apikey:')) {
      return res.status(403).json({ error: 'Uma API key não pode criar outra chave.' });
    }
    const { name } = req.body as { name?: string };
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Informe um nome para a chave de API.' });
    }
    const created = await pgRepo.createApiKey({
      name: name.trim(),
      // Until per-route scopes are enforced consistently, issue only explicit
      // full-access integration keys rather than implying narrower permissions.
      permissions: ['*'],
      createdByUserId: req.auth?.dbUser?.id,
    });
    await pgRepo.addLog('info', 'auth', `Chave de API criada: ${name.trim()} por ${req.auth!.user.email}`);
    res.status(201).json(created);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao criar chave de API.' });
  }
});

app.delete('/api/apikeys/:id', requirePermission('apikeys', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteApiKey(req.params.id);
    if (!success) return res.status(404).json({ error: 'Chave não encontrada' });
    res.json({ message: 'Chave removida com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete API key' });
  }
});

// --- Logs ---
app.get('/api/logs', async (_req, res) => {
  try {
    res.json(await pgRepo.getLogs());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load logs' });
  }
});

// ==========================================
// VITE DEV SERVER OR STATIC ASSETS
// ==========================================
async function startServer() {
  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        let template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[WhatsBot] Server running on http://0.0.0.0:${PORT} in ${
        isProduction ? 'production' : 'development'
      } mode`,
    );
    void campaignWorker.recoverStaleRunningCampaigns().then((count) => {
      if (count > 0) console.warn(`[CampaignWorker] ${count} campanha(s) interrompida(s) foram marcadas como canceladas para evitar reenvio automático.`);
    }).catch((err) => {
      console.error('[CampaignWorker] Failed to recover interrupted campaigns:', err);
    });
    void whatsappProvider.start().catch((err) => {
      console.error('[WhatsBot] Failed to recover persisted WhatsApp sessions:', err);
    });
  });

  const handleShutdown = async (signal: string) => {
    console.log(`[WhatsBot] Received ${signal}; closing sockets without logging out...`);
    await whatsappProvider.stop().catch(() => undefined);
    server.close(() => process.exit(0));
  };

  process.once('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
}

startServer().catch((err) => {
  console.error('[WhatsBot] Startup failed:', err);
});
+v.length,'updated_at=NOW()');v.push(req.params.id);s.push('id=
app.get('/api/analytics', async (_req, res) => {
  try {
    res.json(await pgRepo.getAnalyticsSummary());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load analytics' });
  }
});

// --- Users & Team ---
app.get('/api/users', requirePermission('users', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getUsers());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load users' });
  }
});

// --- System Settings ---
app.get('/api/settings', requirePermission('settings', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getSettings());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao carregar configurações' });
  }
});

app.put('/api/settings', requirePermission('settings', 'write'), async (req, res) => {
  try {
    const body = req.body as Partial<SystemSettings>;
    const updates: Partial<SystemSettings> = {};
    if (body.orgName !== undefined) {
      if (typeof body.orgName !== 'string' || !body.orgName.trim() || body.orgName.trim().length > 120) {
        return res.status(400).json({ error: 'Nome da organização inválido.' });
      }
      updates.orgName = body.orgName.trim();
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !body.timezone.trim()) {
        return res.status(400).json({ error: 'Fuso horário inválido.' });
      }
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: body.timezone.trim() });
      } catch {
        return res.status(400).json({ error: 'Fuso horário não reconhecido.' });
      }
      updates.timezone = body.timezone.trim();
    }
    if (body.campaignDelayMs !== undefined) {
      const delay = Number(body.campaignDelayMs);
      if (!Number.isInteger(delay) || delay < 1000 || delay > 60000) {
        return res.status(400).json({ error: 'O intervalo de campanha deve estar entre 1.000 e 60.000 ms.' });
      }
      updates.campaignDelayMs = delay;
    }
    const settings = await pgRepo.updateSettings(updates);
    await pgRepo.addLog('info', 'auth', `Configurações do sistema atualizadas por ${(req as AuthRequest).auth?.user.email || 'usuário'}`);
    res.json(settings);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao salvar configurações' });
  }
});

// --- API Keys ---
app.get('/api/apikeys', requirePermission('apikeys', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getApiKeys());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load API keys' });
  }
});

app.post('/api/apikeys', requirePermission('apikeys', 'write'), async (req: AuthRequest, res) => {
  try {
    if (req.auth?.user.id.startsWith('apikey:')) {
      return res.status(403).json({ error: 'Uma API key não pode criar outra chave.' });
    }
    const { name } = req.body as { name?: string };
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Informe um nome para a chave de API.' });
    }
    const created = await pgRepo.createApiKey({
      name: name.trim(),
      // Until per-route scopes are enforced consistently, issue only explicit
      // full-access integration keys rather than implying narrower permissions.
      permissions: ['*'],
      createdByUserId: req.auth?.dbUser?.id,
    });
    await pgRepo.addLog('info', 'auth', `Chave de API criada: ${name.trim()} por ${req.auth!.user.email}`);
    res.status(201).json(created);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao criar chave de API.' });
  }
});

app.delete('/api/apikeys/:id', requirePermission('apikeys', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteApiKey(req.params.id);
    if (!success) return res.status(404).json({ error: 'Chave não encontrada' });
    res.json({ message: 'Chave removida com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete API key' });
  }
});

// --- Logs ---
app.get('/api/logs', async (_req, res) => {
  try {
    res.json(await pgRepo.getLogs());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load logs' });
  }
});

// ==========================================
// VITE DEV SERVER OR STATIC ASSETS
// ==========================================
async function startServer() {
  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        let template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[WhatsBot] Server running on http://0.0.0.0:${PORT} in ${
        isProduction ? 'production' : 'development'
      } mode`,
    );
    void campaignWorker.recoverStaleRunningCampaigns().then((count) => {
      if (count > 0) console.warn(`[CampaignWorker] ${count} campanha(s) interrompida(s) foram marcadas como canceladas para evitar reenvio automático.`);
    }).catch((err) => {
      console.error('[CampaignWorker] Failed to recover interrupted campaigns:', err);
    });
    void whatsappProvider.start().catch((err) => {
      console.error('[WhatsBot] Failed to recover persisted WhatsApp sessions:', err);
    });
  });

  const handleShutdown = async (signal: string) => {
    console.log(`[WhatsBot] Received ${signal}; closing sockets without logging out...`);
    await whatsappProvider.stop().catch(() => undefined);
    server.close(() => process.exit(0));
  };

  process.once('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
}

startServer().catch((err) => {
  console.error('[WhatsBot] Startup failed:', err);
});
+v.length);v.push('whatsbot');s.push('project_id=
app.get('/api/analytics', async (_req, res) => {
  try {
    res.json(await pgRepo.getAnalyticsSummary());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load analytics' });
  }
});

// --- Users & Team ---
app.get('/api/users', requirePermission('users', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getUsers());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load users' });
  }
});

// --- System Settings ---
app.get('/api/settings', requirePermission('settings', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getSettings());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao carregar configurações' });
  }
});

app.put('/api/settings', requirePermission('settings', 'write'), async (req, res) => {
  try {
    const body = req.body as Partial<SystemSettings>;
    const updates: Partial<SystemSettings> = {};
    if (body.orgName !== undefined) {
      if (typeof body.orgName !== 'string' || !body.orgName.trim() || body.orgName.trim().length > 120) {
        return res.status(400).json({ error: 'Nome da organização inválido.' });
      }
      updates.orgName = body.orgName.trim();
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !body.timezone.trim()) {
        return res.status(400).json({ error: 'Fuso horário inválido.' });
      }
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: body.timezone.trim() });
      } catch {
        return res.status(400).json({ error: 'Fuso horário não reconhecido.' });
      }
      updates.timezone = body.timezone.trim();
    }
    if (body.campaignDelayMs !== undefined) {
      const delay = Number(body.campaignDelayMs);
      if (!Number.isInteger(delay) || delay < 1000 || delay > 60000) {
        return res.status(400).json({ error: 'O intervalo de campanha deve estar entre 1.000 e 60.000 ms.' });
      }
      updates.campaignDelayMs = delay;
    }
    const settings = await pgRepo.updateSettings(updates);
    await pgRepo.addLog('info', 'auth', `Configurações do sistema atualizadas por ${(req as AuthRequest).auth?.user.email || 'usuário'}`);
    res.json(settings);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao salvar configurações' });
  }
});

// --- API Keys ---
app.get('/api/apikeys', requirePermission('apikeys', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getApiKeys());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load API keys' });
  }
});

app.post('/api/apikeys', requirePermission('apikeys', 'write'), async (req: AuthRequest, res) => {
  try {
    if (req.auth?.user.id.startsWith('apikey:')) {
      return res.status(403).json({ error: 'Uma API key não pode criar outra chave.' });
    }
    const { name } = req.body as { name?: string };
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Informe um nome para a chave de API.' });
    }
    const created = await pgRepo.createApiKey({
      name: name.trim(),
      // Until per-route scopes are enforced consistently, issue only explicit
      // full-access integration keys rather than implying narrower permissions.
      permissions: ['*'],
      createdByUserId: req.auth?.dbUser?.id,
    });
    await pgRepo.addLog('info', 'auth', `Chave de API criada: ${name.trim()} por ${req.auth!.user.email}`);
    res.status(201).json(created);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao criar chave de API.' });
  }
});

app.delete('/api/apikeys/:id', requirePermission('apikeys', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteApiKey(req.params.id);
    if (!success) return res.status(404).json({ error: 'Chave não encontrada' });
    res.json({ message: 'Chave removida com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete API key' });
  }
});

// --- Logs ---
app.get('/api/logs', async (_req, res) => {
  try {
    res.json(await pgRepo.getLogs());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load logs' });
  }
});

// ==========================================
// VITE DEV SERVER OR STATIC ASSETS
// ==========================================
async function startServer() {
  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        let template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[WhatsBot] Server running on http://0.0.0.0:${PORT} in ${
        isProduction ? 'production' : 'development'
      } mode`,
    );
    void campaignWorker.recoverStaleRunningCampaigns().then((count) => {
      if (count > 0) console.warn(`[CampaignWorker] ${count} campanha(s) interrompida(s) foram marcadas como canceladas para evitar reenvio automático.`);
    }).catch((err) => {
      console.error('[CampaignWorker] Failed to recover interrupted campaigns:', err);
    });
    void whatsappProvider.start().catch((err) => {
      console.error('[WhatsBot] Failed to recover persisted WhatsApp sessions:', err);
    });
  });

  const handleShutdown = async (signal: string) => {
    console.log(`[WhatsBot] Received ${signal}; closing sockets without logging out...`);
    await whatsappProvider.stop().catch(() => undefined);
    server.close(() => process.exit(0));
  };

  process.once('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
}

startServer().catch((err) => {
  console.error('[WhatsBot] Startup failed:', err);
});
+v.length);const q=await pool.query('UPDATE public.whatsbot_agents SET '+s.join(',')+' RETURNING *',v);res.json(q.rows[0]);}catch(e){res.status(400).json({error:e instanceof Error?e.message:'Falha ao atualizar.'});}});
app.get('/api/agent-tasks',async(_req,res)=>{try{const q=await pool.query("SELECT t.*,a.title AS agent_title FROM public.whatsbot_agent_tasks t LEFT JOIN public.whatsbot_agents a ON a.id=t.agent_id WHERE t.project_id='whatsbot' ORDER BY t.created_at DESC");res.json(q.rows);}catch(e){res.status(500).json({error:e instanceof Error?e.message:'Falha ao carregar tarefas.'});}});
app.post('/api/agent-tasks',requirePermission('users','write'),async(req,res)=>{try{const b=req.body||{};if(!String(b.title||'').trim())return res.status(400).json({error:'Título obrigatório.'});const id='task-'+crypto.randomUUID();const q=await pool.query("INSERT INTO public.whatsbot_agent_tasks(id,project_id,title,description,priority,agent_id) SELECT $1,'whatsbot',$2,$3,$4,a.id FROM public.whatsbot_agents a WHERE a.id=$5 AND a.project_id='whatsbot' AND a.status='active' RETURNING *",[id,b.title,b.description||'', ['low','medium','high','urgent'].includes(b.priority)?b.priority:'medium',b.agentId]);if(!q.rowCount)return res.status(400).json({error:'Agente responsável inválido ou pausado.'});res.status(201).json(q.rows[0]);}catch(e){res.status(400).json({error:e instanceof Error?e.message:'Falha ao criar tarefa.'});}});
app.post('/api/agent-tasks/:id/execute',requirePermission('users','write'),async(req,res)=>{const runId='run-'+crypto.randomUUID();try{const q=await pool.query("SELECT t.*,a.name,a.title AS agent_title,a.instructions,a.soul,a.model,a.status AS agent_status FROM public.whatsbot_agent_tasks t JOIN public.whatsbot_agents a ON a.id=t.agent_id WHERE t.id=$1 AND t.project_id='whatsbot'",[req.params.id]);if(!q.rowCount)return res.status(404).json({error:'Tarefa/agente não encontrado.'});const t=q.rows[0];if(t.agent_status!=='active')return res.status(409).json({error:'Agente pausado.'});const active=await pool.query("SELECT id FROM public.whatsbot_agent_runs WHERE task_id=$1 AND status='running'",[t.id]);if(active.rowCount)return res.status(409).json({error:'Execução já ativa.'});await pool.query("INSERT INTO public.whatsbot_agent_runs(id,project_id,task_id,agent_id,status,model) VALUES($1,'whatsbot',$2,$3,'running',$4)",[runId,t.id,t.agent_id,t.model]);await pool.query("UPDATE public.whatsbot_agent_tasks SET status='in_progress',updated_at=NOW() WHERE id=$1",[t.id]);const prompt=['Você é um agente especialista da organização WhatsBot.','Cargo: '+t.agent_title+'; nome: '+t.name+'.','Instruções: '+t.instructions,'Identidade: '+t.soul,'Não alegue executar ações externas sem ferramentas e evidências. Entregue análise, decisões, riscos e próximos passos em português brasileiro.','Tarefa: '+t.title,'Descrição: '+t.description].join('\n\n');const output=await aiService.generateAgentWork(prompt,t.model);await pool.query("UPDATE public.whatsbot_agent_runs SET status='succeeded',output=$1,finished_at=NOW() WHERE id=$2",[output,runId]);await pool.query("UPDATE public.whatsbot_agent_tasks SET status='review',result=$1,updated_at=NOW() WHERE id=$2",[output,t.id]);res.json({runId,status:'succeeded',output});}catch(e){const msg=e instanceof Error?e.message:'Falha na execução.';await pool.query("UPDATE public.whatsbot_agent_runs SET status='failed',error=$1,finished_at=NOW() WHERE id=$2",[msg,runId]).catch(()=>{});res.status(502).json({error:msg});}});
app.get('/api/agent-runs',async(_req,res)=>{try{const q=await pool.query("SELECT r.*,a.title AS agent_title,t.title AS task_title FROM public.whatsbot_agent_runs r JOIN public.whatsbot_agents a ON a.id=r.agent_id JOIN public.whatsbot_agent_tasks t ON t.id=r.task_id WHERE r.project_id='whatsbot' ORDER BY r.started_at DESC LIMIT 100");res.json(q.rows);}catch(e){res.status(500).json({error:e instanceof Error?e.message:'Falha ao carregar execuções.'});}});
\n// --- Analytics ---
app.get('/api/analytics', async (_req, res) => {
  try {
    res.json(await pgRepo.getAnalyticsSummary());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load analytics' });
  }
});

// --- Users & Team ---
app.get('/api/users', requirePermission('users', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getUsers());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load users' });
  }
});

// --- System Settings ---
app.get('/api/settings', requirePermission('settings', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getSettings());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao carregar configurações' });
  }
});

app.put('/api/settings', requirePermission('settings', 'write'), async (req, res) => {
  try {
    const body = req.body as Partial<SystemSettings>;
    const updates: Partial<SystemSettings> = {};
    if (body.orgName !== undefined) {
      if (typeof body.orgName !== 'string' || !body.orgName.trim() || body.orgName.trim().length > 120) {
        return res.status(400).json({ error: 'Nome da organização inválido.' });
      }
      updates.orgName = body.orgName.trim();
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !body.timezone.trim()) {
        return res.status(400).json({ error: 'Fuso horário inválido.' });
      }
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: body.timezone.trim() });
      } catch {
        return res.status(400).json({ error: 'Fuso horário não reconhecido.' });
      }
      updates.timezone = body.timezone.trim();
    }
    if (body.campaignDelayMs !== undefined) {
      const delay = Number(body.campaignDelayMs);
      if (!Number.isInteger(delay) || delay < 1000 || delay > 60000) {
        return res.status(400).json({ error: 'O intervalo de campanha deve estar entre 1.000 e 60.000 ms.' });
      }
      updates.campaignDelayMs = delay;
    }
    const settings = await pgRepo.updateSettings(updates);
    await pgRepo.addLog('info', 'auth', `Configurações do sistema atualizadas por ${(req as AuthRequest).auth?.user.email || 'usuário'}`);
    res.json(settings);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao salvar configurações' });
  }
});

// --- API Keys ---
app.get('/api/apikeys', requirePermission('apikeys', 'read'), async (_req, res) => {
  try {
    res.json(await pgRepo.getApiKeys());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load API keys' });
  }
});

app.post('/api/apikeys', requirePermission('apikeys', 'write'), async (req: AuthRequest, res) => {
  try {
    if (req.auth?.user.id.startsWith('apikey:')) {
      return res.status(403).json({ error: 'Uma API key não pode criar outra chave.' });
    }
    const { name } = req.body as { name?: string };
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Informe um nome para a chave de API.' });
    }
    const created = await pgRepo.createApiKey({
      name: name.trim(),
      // Until per-route scopes are enforced consistently, issue only explicit
      // full-access integration keys rather than implying narrower permissions.
      permissions: ['*'],
      createdByUserId: req.auth?.dbUser?.id,
    });
    await pgRepo.addLog('info', 'auth', `Chave de API criada: ${name.trim()} por ${req.auth!.user.email}`);
    res.status(201).json(created);
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao criar chave de API.' });
  }
});

app.delete('/api/apikeys/:id', requirePermission('apikeys', 'write'), async (req, res) => {
  try {
    const success = await pgRepo.deleteApiKey(req.params.id);
    if (!success) return res.status(404).json({ error: 'Chave não encontrada' });
    res.json({ message: 'Chave removida com sucesso' });
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to delete API key' });
  }
});

// --- Logs ---
app.get('/api/logs', async (_req, res) => {
  try {
    res.json(await pgRepo.getLogs());
  } catch (error: unknown) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load logs' });
  }
});

// ==========================================
// VITE DEV SERVER OR STATIC ASSETS
// ==========================================
async function startServer() {
  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(vite.middlewares);

    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        let template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[WhatsBot] Server running on http://0.0.0.0:${PORT} in ${
        isProduction ? 'production' : 'development'
      } mode`,
    );
    void campaignWorker.recoverStaleRunningCampaigns().then((count) => {
      if (count > 0) console.warn(`[CampaignWorker] ${count} campanha(s) interrompida(s) foram marcadas como canceladas para evitar reenvio automático.`);
    }).catch((err) => {
      console.error('[CampaignWorker] Failed to recover interrupted campaigns:', err);
    });
    void whatsappProvider.start().catch((err) => {
      console.error('[WhatsBot] Failed to recover persisted WhatsApp sessions:', err);
    });
  });

  const handleShutdown = async (signal: string) => {
    console.log(`[WhatsBot] Received ${signal}; closing sockets without logging out...`);
    await whatsappProvider.stop().catch(() => undefined);
    server.close(() => process.exit(0));
  };

  process.once('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
}

startServer().catch((err) => {
  console.error('[WhatsBot] Startup failed:', err);
});
