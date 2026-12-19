import crypto from 'crypto';
import {
  and,
  desc,
  eq,
  inArray,
  or,
  sql,
} from 'drizzle-orm';
import { BufferJSON, type WAMessageKey, type proto } from '@whiskeysockets/baileys';
import { db } from './index.ts';
import {
  apiKeys,
  appSettings,
  automations,
  campaigns,
  chatbotConfigs,
  contacts,
  conversations,
  instances,
  leads,
  messages,
  pipelines,
  products,
  projects,
  systemLogs,
  waMediaFiles,
  waProviderMessages,
  webhookLogs,
  webhooks,
  whatsappProjectChannels,
  whatsappProjectSessions,
  whatsbotAgents,
  whatsappProjectAgents,
  whatsappAgentAssignments,
} from './schema.ts';
import { listSystemUsers } from './users.ts';
import { generateApiKeyPair } from '../server/auth-helpers.ts';
import type {
  AnalyticsSummary,
  ApiKey,
  AutomationRule,
  Campaign,
  ChatMessage,
  ChatbotConfig,
  Contact,
  Conversation,
  Lead,
  LeadPriority,
  MessageStatus,
  MessageType,
  Pipeline,
  ProductItem,
  Project,
  SystemLogEntry,
  SystemSettings,
  SystemUser,
  WebhookEndpoint,
  WebhookLog,
  WhatsAppInstance,
  InstanceStatus,
} from '../types/index.ts';

const INITIAL_PIPELINE: Pipeline = {
  id: 'pipeline-default',
  name: 'Funil Comercial Padrão',
  isDefault: true,
  stages: [
    { id: 'stage-novo', title: 'Novo Lead', color: '#6366F1', order: 0 },
    { id: 'stage-primeiro-contato', title: 'Primeiro Contato', color: '#3B82F6', order: 1 },
    { id: 'stage-negociacao', title: 'Em Negociação', color: '#F59E0B', order: 2 },
    { id: 'stage-aguardando', title: 'Aguardando Resposta', color: '#EC4899', order: 3 },
    { id: 'stage-proposta', title: 'Proposta Enviada', color: '#8B5CF6', order: 4 },
    { id: 'stage-fechado', title: 'Fechado Ganho', color: '#10B981', order: 5 },
    { id: 'stage-perdido', title: 'Perdido', color: '#EF4444', order: 6 },
  ],
};

const DEFAULT_CHATBOT_CONFIG: ChatbotConfig = {
  enabled: false,
  aiEnabled: false,
  aiModel: 'gemini-2.5-flash',
  aiPrompt:
    'Você é a Sofia, consultora virtual especialista da WhatsBot. Seja cordial, profissional, ágil e responda em português brasileiro de forma concisa.',
  welcomeMessage:
    'Olá! Bem-vindo ao nosso atendimento. Como podemos te ajudar hoje?',
  outOfOfficeMessage:
    'Nosso horário de atendimento comercial é de segunda a sexta, das 09h às 18h. Deixe sua mensagem e retornaremos em breve!',
  businessHours: {
    enabled: true,
    start: '09:00',
    end: '18:00',
    workDays: [1, 2, 3, 4, 5],
    timezone: 'America/Sao_Paulo',
  },
  menuOptions: [
    {
      id: 'opt-1',
      key: '1',
      title: 'Planos e Catálogo',
      response: 'Deseja que eu envie nosso catálogo de produtos e serviços?',
    },
    {
      id: 'opt-2',
      key: '2',
      title: 'Falar com Atendente',
      response: 'Com certeza! Estou transferindo seu atendimento para nossa equipe agora mesmo.',
      action: 'human_transfer',
    },
  ],
};

class DomainValidationError extends Error {}

function wrapDbError(context: string, error: unknown): never {
  if (error instanceof DomainValidationError) {
    throw error;
  }
  console.error(`[CloudSQL] ${context}:`, error);
  throw new Error('Database query failed. Please try again later.', { cause: error });
}

function mapInstanceRow(row: typeof instances.$inferSelect): WhatsAppInstance {
  return {
    id: row.id,
    name: row.name,
    provider: 'baileys',
    phone: row.phone ?? undefined,
    whatsappJid: row.whatsappJid ?? undefined,
    status: row.status as InstanceStatus,
    qrCode: row.qrCode ?? undefined,
    qrExpiresAt: row.qrExpiresAt ?? undefined,
    pairingCode: row.pairingCode ?? undefined,
    pairingMethod:
      row.pairingMethod === 'qr' || row.pairingMethod === 'pairing_code'
        ? row.pairingMethod
        : undefined,
    profileName: row.profileName ?? undefined,
    profilePicUrl: row.profilePicUrl ?? undefined,
    batteryLevel: row.batteryLevel ?? undefined,
    uptimeSeconds: row.uptimeSeconds,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    messagesSent: row.messagesSent,
    messagesReceived: row.messagesReceived,
    lastConnectedAt: row.lastConnectedAt ?? undefined,
    failureReason: row.failureReason ?? undefined,
    errorCode: row.errorCode ?? undefined,
    reconnectAttempt: row.reconnectAttempt,
  };
}

function mapContactRow(row: typeof contacts.$inferSelect): Contact {
  return {
    projectId: row.projectId,
    id: row.id,
    name: row.name,
    phone: row.phone,
    whatsappJid: row.whatsappJid ?? undefined,
    email: row.email ?? undefined,
    company: row.company ?? undefined,
    avatar: row.avatar ?? undefined,
    tags: Array.isArray(row.tags) ? row.tags : [],
    notes: row.notes ?? undefined,
    source: row.source,
    assignedAgentId: row.assignedAgentId ?? undefined,
    optInStatus:
      row.optInStatus === 'OPT_IN' || row.optInStatus === 'OPT_OUT'
        ? row.optInStatus
        : 'PENDING',
    optInDate: row.optInDate ?? undefined,
    optInSource: row.optInSource ?? undefined,
    createdAt: row.createdAt,
    lastInteractionAt: row.lastInteractionAt,
  };
}

function mapConversationRow(row: typeof conversations.$inferSelect): Conversation {
  let isWindowOpen = row.isWindowOpen;
  if (row.lastCustomerMessageAt) {
    const lastMsgTime = new Date(row.lastCustomerMessageAt).getTime();
    if (!Number.isNaN(lastMsgTime)) {
      isWindowOpen = (Date.now() - lastMsgTime) / (1000 * 60 * 60) < 24;
    }
  }
  return {
    id: row.id,
    projectId: row.projectId,
    instanceId: row.instanceId,
    contactId: row.contactId,
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    whatsappJid: row.whatsappJid ?? undefined,
    lastOutOfOfficeAt: row.lastOutOfOfficeAt ?? undefined,
    contactAvatar: row.contactAvatar ?? undefined,
    lastMessage: row.lastMessage ?? undefined,
    lastMessageTimestamp: row.lastMessageTimestamp ?? undefined,
    unreadCount: row.unreadCount,
    status:
      row.status === 'pending' || row.status === 'closed' ? row.status : 'open',
    assignedAgentId: row.assignedAgentId ?? undefined,
    assignedAgentName: row.assignedAgentName ?? undefined,
    isFavorite: row.isFavorite,
    isArchived: row.isArchived,
    tags: Array.isArray(row.tags) ? row.tags : [],
    lastCustomerMessageAt: row.lastCustomerMessageAt ?? undefined,
    windowExpiresAt: row.windowExpiresAt ?? undefined,
    isWindowOpen,
  };
}

function mapMessageRow(row: typeof messages.$inferSelect): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    instanceId: row.instanceId,
    fromMe: row.fromMe,
    senderName: row.senderName ?? undefined,
    senderPhone: row.senderPhone,
    type: row.type as MessageType,
    content: row.content,
    mediaUrl: row.mediaUrl ?? undefined,
    fileName: row.fileName ?? undefined,
    fileSize: row.fileSize ?? undefined,
    status: row.status as MessageStatus,
    providerMessageId: row.providerMessageId ?? undefined,
    providerJid: row.providerJid ?? undefined,
    deliveryError: row.deliveryError ?? undefined,
    campaignId: row.campaignId ?? undefined,
    deliveredAt: row.deliveredAt ?? undefined,
    readAt: row.readAt ?? undefined,
    timestamp: row.timestamp,
    quotedMessageId: row.quotedMessageId ?? undefined,
    interactiveData: row.interactiveData ?? undefined,
    productData: row.productData ?? undefined,
  };
}

function mapLeadRow(row: typeof leads.$inferSelect): Lead {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    contactId: row.contactId,
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    contactEmail: row.contactEmail ?? undefined,
    company: row.company ?? undefined,
    stageId: row.stageId,
    pipelineId: row.pipelineId,
    value: row.value,
    priority:
      row.priority === 'low' || row.priority === 'high' ? row.priority : ('medium' as LeadPriority),
    assignedAgentId: row.assignedAgentId,
    assignedAgentName: row.assignedAgentName,
    returnDate: row.returnDate ?? undefined,
    tags: Array.isArray(row.tags) ? row.tags : [],
    notes: row.notes ?? undefined,
    productId: row.productId ?? undefined,
    productName: row.productName ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastInteractionAt: row.lastInteractionAt,
  };
}

function mapAutomationRow(row: typeof automations.$inferSelect): AutomationRule {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    description: row.description,
    isActive: row.isActive,
    trigger: row.trigger as AutomationRule['trigger'],
    triggerConfig: row.triggerConfig || {},
    condition: row.condition ?? undefined,
    actions: Array.isArray(row.actions) ? row.actions : [],
    executionCount: row.executionCount,
    lastExecutedAt: row.lastExecutedAt ?? undefined,
  };
}

function maskWebhookSecret(secret: string): string {
  if (!secret) return 'whsec_••••••••';
  if (secret.length <= 10) return `${secret.slice(0, 4)}••••`;
  return `${secret.slice(0, 6)}••••${secret.slice(-4)}`;
}

function mapWebhookRow(row: typeof webhooks.$inferSelect, maskSecret = true): WebhookEndpoint {
  return {
    id: row.id,
    projectId: row.projectId,
    url: row.url,
    description: row.description,
    events: Array.isArray(row.events) ? row.events : ['*'],
    secret: maskSecret ? maskWebhookSecret(row.secret) : row.secret,
    isActive: row.isActive,
    createdAt: row.createdAt,
    lastDeliveryStatus: row.lastDeliveryStatus ?? undefined,
    lastDeliveryAt: row.lastDeliveryAt ?? undefined,
    failureCount: row.failureCount,
  };
}

function mapWebhookLogRow(row: typeof webhookLogs.$inferSelect): WebhookLog {
  return {
    id: row.id,
    projectId: row.projectId,
    webhookId: row.webhookId,
    url: row.url,
    event: row.event,
    statusCode: row.statusCode,
    latencyMs: row.latencyMs,
    payload: row.payload,
    response: row.response,
    timestamp: row.timestamp,
  };
}

function mapProductRow(row: typeof products.$inferSelect): ProductItem {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    price: row.price,
    currency: row.currency,
    description: row.description,
    imageUrl: row.imageUrl,
    sku: row.sku,
    inStock: row.inStock,
    category: row.category,
    retailerId: row.retailerId,
  };
}

function mapCampaignRow(row: typeof campaigns.$inferSelect): Campaign {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    message: row.message,
    instanceId: row.instanceId,
    status: row.status as Campaign['status'],
    audienceCount: row.audienceCount,
    sentCount: row.sentCount,
    deliveredCount: row.deliveredCount,
    readCount: row.readCount,
    failedCount: row.failedCount,
    targetTags: Array.isArray(row.targetTags) ? row.targetTags : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt ?? undefined,
  };
}

function mapApiKeyRow(row: typeof apiKeys.$inferSelect): ApiKey {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    keyMasked: row.keyMasked,
    permissions: Array.isArray(row.permissions) ? row.permissions : [],
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt ?? undefined,
  };
}

function mapSystemLogRow(row: typeof systemLogs.$inferSelect): SystemLogEntry {
  return {
    id: row.id,
    level: row.level as SystemLogEntry['level'],
    module: row.module as SystemLogEntry['module'],
    message: row.message,
    details: row.details ?? undefined,
    timestamp: row.timestamp,
  };
}

export class PostgresRepository {
  async getProjects(): Promise<Project[]> {
    const rows = await db.select().from(projects).where(eq(projects.status, 'active')).orderBy(projects.name);
    return rows.map((row) => ({ id: row.id, name: row.name, description: row.description, status: row.status as Project['status'], createdAt: row.createdAt, updatedAt: row.updatedAt }));
  }

  async createProject(data: { name: string; description?: string }): Promise<Project> {
    const now = new Date().toISOString();
    const id = `prj-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const rows = await db.insert(projects).values({ id, name: data.name.trim(), description: data.description || '', status: 'active', createdAt: now, updatedAt: now }).returning();
    const row = rows[0];
    await this.provisionWhatsAppCustomerAgents(id);
    return { id: row.id, name: row.name, description: row.description, status: row.status as Project['status'], createdAt: row.createdAt, updatedAt: row.updatedAt };
  }


  async getWhatsAppProjectChannels(instanceId: string): Promise<Array<{ projectId: string; enabled: boolean; isDefault: boolean; routingAliases: string[]; routingKeywords: string[]; routingPriority: number }>> {
    try {
      const rows = await db.select().from(whatsappProjectChannels).where(eq(whatsappProjectChannels.instanceId, instanceId)).orderBy(whatsappProjectChannels.routingPriority);
      return rows.map((row) => ({ projectId: row.projectId, enabled: row.enabled, isDefault: row.isDefault, routingAliases: row.routingAliases || [], routingKeywords: row.routingKeywords || [], routingPriority: row.routingPriority }));
    } catch (error) {
      wrapDbError('getWhatsAppProjectChannels failed', error);
    }
  }

  async getProjectsForWhatsAppInstance(instanceId: string): Promise<Array<Project & { routingAliases: string[]; routingKeywords: string[]; routingPriority: number }>> {
    const [allProjects, channels] = await Promise.all([this.getProjects(), this.getWhatsAppProjectChannels(instanceId)]);
    const byId = new Map(allProjects.map((project) => [project.id, project]));
    return channels.filter((channel) => channel.enabled).flatMap((channel) => {
      const project = byId.get(channel.projectId);
      return project ? [{ ...project, routingAliases: channel.routingAliases, routingKeywords: channel.routingKeywords, routingPriority: channel.routingPriority }] : [];
    });
  }


  async getWhatsAppProjectSession(instanceId: string, senderJid: string): Promise<string | null> {
    try {
      const rows = await db.select({ projectId: whatsappProjectSessions.projectId, state: whatsappProjectSessions.state })
        .from(whatsappProjectSessions)
        .where(and(eq(whatsappProjectSessions.instanceId, instanceId), eq(whatsappProjectSessions.senderJid, senderJid))).limit(1);
      return rows[0]?.state === 'active' ? rows[0].projectId : null;
    } catch (error) {
      wrapDbError('getWhatsAppProjectSession failed', error);
    }
  }

  async setWhatsAppProjectSession(data: { instanceId: string; senderJid: string; projectId: string | null; state: 'needs_project' | 'active' | 'switch_pending'; lastIntent?: string }): Promise<void> {
    try {
      await db.insert(whatsappProjectSessions).values({
        instanceId: data.instanceId, senderJid: data.senderJid, projectId: data.projectId,
        state: data.state, lastIntent: data.lastIntent || '', updatedAt: new Date(),
      }).onConflictDoUpdate({
        target: [whatsappProjectSessions.instanceId, whatsappProjectSessions.senderJid],
        set: { projectId: data.projectId, state: data.state, lastIntent: data.lastIntent || '', updatedAt: new Date() },
      });
    } catch (error) {
      wrapDbError('setWhatsAppProjectSession failed', error);
    }
  }
  async upsertWhatsAppProjectChannel(data: { instanceId: string; projectId: string; enabled?: boolean; isDefault?: boolean; routingAliases?: string[]; routingKeywords?: string[]; routingPriority?: number }): Promise<void> {
    try {
      await db.insert(whatsappProjectChannels).values({
        id: 'wpc-' + crypto.randomBytes(10).toString('hex'),
        instanceId: data.instanceId, projectId: data.projectId,
        enabled: data.enabled ?? true, isDefault: data.isDefault ?? false,
        routingAliases: data.routingAliases ?? [], routingKeywords: data.routingKeywords ?? [],
        routingPriority: data.routingPriority ?? 100,
      }).onConflictDoUpdate({
        target: [whatsappProjectChannels.instanceId, whatsappProjectChannels.projectId],
        set: { enabled: data.enabled ?? true, isDefault: data.isDefault ?? false, routingAliases: data.routingAliases ?? [], routingKeywords: data.routingKeywords ?? [], routingPriority: data.routingPriority ?? 100, updatedAt: new Date() },
      });
    } catch (error) {
      wrapDbError('upsertWhatsAppProjectChannel failed', error);
    }
  }

  async deleteWhatsAppProjectChannel(instanceId: string, projectId: string): Promise<void> {
    try {
      await db.delete(whatsappProjectChannels).where(and(eq(whatsappProjectChannels.instanceId, instanceId), eq(whatsappProjectChannels.projectId, projectId)));
    } catch (error) {
      wrapDbError('deleteWhatsAppProjectChannel failed', error);
    }
  }

  async getWhatsAppCustomerAgents(projectId: string): Promise<Array<{ id: string; name: string; title: string; instructions: string; soul: string; channelRole: 'frontdesk' | 'sales' | 'support' | 'specialist'; intentKeywords: string[]; priority: number }>> {
    try {
      const rows = await db.select({
        id: whatsbotAgents.id, name: whatsbotAgents.name, title: whatsbotAgents.title,
        instructions: whatsbotAgents.instructions, soul: whatsbotAgents.soul,
        channelRole: whatsappProjectAgents.channelRole, intentKeywords: whatsappProjectAgents.intentKeywords,
        priority: whatsappProjectAgents.priority,
      }).from(whatsappProjectAgents)
        .innerJoin(whatsbotAgents, eq(whatsbotAgents.id, whatsappProjectAgents.agentId))
        .where(and(eq(whatsappProjectAgents.projectId, projectId), eq(whatsappProjectAgents.enabled, true), eq(whatsbotAgents.projectId, projectId), eq(whatsbotAgents.status, 'active')))
        .orderBy(whatsappProjectAgents.priority);
      return rows.map((row) => ({ ...row, channelRole: row.channelRole as 'frontdesk' | 'sales' | 'support' | 'specialist', intentKeywords: row.intentKeywords || [] }));
    } catch (error) {
      wrapDbError('getWhatsAppCustomerAgents failed', error);
    }
  }

  async getActiveWhatsAppAgentAssignment(projectId: string, conversationId: string): Promise<{ agentId: string; channelRole: string } | null> {
    try {
      const rows = await db.select({ agentId: whatsappAgentAssignments.agentId, channelRole: whatsappAgentAssignments.channelRole })
        .from(whatsappAgentAssignments)
        .where(and(eq(whatsappAgentAssignments.projectId, projectId), eq(whatsappAgentAssignments.conversationId, conversationId), eq(whatsappAgentAssignments.status, 'active')))
        .limit(1);
      return rows[0] || null;
    } catch (error) {
      wrapDbError('getActiveWhatsAppAgentAssignment failed', error);
    }
  }

  async assignWhatsAppAgent(data: { projectId: string; conversationId: string; agentId: string; agentName: string; channelRole: string }): Promise<void> {
    try {
      const active = await this.getActiveWhatsAppAgentAssignment(data.projectId, data.conversationId);
      if (active?.agentId === data.agentId) return;
      await db.update(whatsappAgentAssignments).set({ status: 'transferred', endedAt: new Date() })
        .where(and(eq(whatsappAgentAssignments.projectId, data.projectId), eq(whatsappAgentAssignments.conversationId, data.conversationId), eq(whatsappAgentAssignments.status, 'active')));
      await db.insert(whatsappAgentAssignments).values({
        id: 'waa-' + crypto.randomBytes(10).toString('hex'), projectId: data.projectId,
        conversationId: data.conversationId, agentId: data.agentId, channelRole: data.channelRole,
        status: 'active', assignedBy: 'intent-router',
      });
      await this.updateConversation(data.conversationId, { assignedAgentId: data.agentId, assignedAgentName: data.agentName }, data.projectId);
    } catch (error) {
      wrapDbError('assignWhatsAppAgent failed', error);
    }
  }

  async provisionWhatsAppCustomerAgents(projectId: string): Promise<void> {
    const templates = await db.select().from(whatsbotAgents).where(and(eq(whatsbotAgents.projectId, 'whatsbot'), inArray(whatsbotAgents.id, ['wb-coo', 'wb-cro', 'wb-sales', 'wb-support'])));
    const byId = new Map(templates.map((agent) => [agent.id, agent]));
    const slug = projectId.replace(/[^a-zA-Z0-9_-]/g, '-');
    const definitions = [
      { suffix: 'coo', template: 'wb-coo', name: undefined, title: undefined, reportsTo: null as string | null },
      { suffix: 'cro', template: 'wb-cro', name: undefined, title: undefined, reportsTo: null as string | null },
      { suffix: 'frontdesk', template: 'wb-support', name: 'Atendimento', title: 'Recepção e Triagem', reportsTo: 'coo' },
      { suffix: 'sales', template: 'wb-sales', name: undefined, title: undefined, reportsTo: 'cro' },
      { suffix: 'support', template: 'wb-support', name: undefined, title: undefined, reportsTo: 'coo' },
    ];
    const agentRows = definitions.flatMap((definition) => {
      const template = byId.get(definition.template);
      if (!template) return [];
      const id = 'wa-' + slug + '-' + definition.suffix;
      return [{
        id, projectId, name: definition.name || template.name, title: definition.title || template.title,
        role: template.role, department: template.department,
        reportsTo: definition.reportsTo ? 'wa-' + slug + '-' + definition.reportsTo : null,
        status: 'active', adapter: template.adapter, model: template.model,
        instructions: definition.suffix === 'frontdesk' ? 'Receba o cliente, identifique a necessidade e encaminhe para vendas ou suporte dentro deste projeto. Nunca use dados de outro projeto.' : template.instructions,
        soul: definition.suffix === 'frontdesk' ? 'Atendimento inicial cordial, objetivo e seguro. Confirme o projeto antes de responder.' : template.soul,
        capabilities: template.capabilities,
      }];
    });
    if (!agentRows.length) return;
    await db.insert(whatsbotAgents).values(agentRows).onConflictDoNothing();
    const roles = [
      { suffix: 'frontdesk', role: 'frontdesk', keywords: [], priority: 10 },
      { suffix: 'sales', role: 'sales', keywords: ['preço', 'preco', 'valor', 'comprar', 'contratar', 'orçamento', 'orcamento', 'plano', 'serviço', 'servico', 'agendar'], priority: 20 },
      { suffix: 'support', role: 'support', keywords: ['problema', 'erro', 'não funciona', 'nao funciona', 'suporte', 'ajuda', 'reclamação', 'reclamacao', 'cancelar'], priority: 20 },
    ];
    await db.insert(whatsappProjectAgents).values(roles.map((role) => ({
      id: 'wpa-' + slug + '-' + role.suffix, projectId, agentId: 'wa-' + slug + '-' + role.suffix,
      channelRole: role.role, enabled: true, intentKeywords: role.keywords, priority: role.priority,
    }))).onConflictDoNothing();
  }

  async getWhatsAppProjectAgentConfigs(projectId: string): Promise<Array<{ id: string; agentId: string; name: string; title: string; channelRole: string; enabled: boolean; intentKeywords: string[]; priority: number }>> {
    try {
      const rows = await db.select({ id: whatsappProjectAgents.id, agentId: whatsbotAgents.id, name: whatsbotAgents.name, title: whatsbotAgents.title, channelRole: whatsappProjectAgents.channelRole, enabled: whatsappProjectAgents.enabled, intentKeywords: whatsappProjectAgents.intentKeywords, priority: whatsappProjectAgents.priority })
        .from(whatsappProjectAgents).innerJoin(whatsbotAgents, eq(whatsbotAgents.id, whatsappProjectAgents.agentId))
        .where(and(eq(whatsappProjectAgents.projectId, projectId), eq(whatsbotAgents.projectId, projectId)))
        .orderBy(whatsappProjectAgents.priority);
      return rows.map((row) => ({ ...row, intentKeywords: row.intentKeywords || [] }));
    } catch (error) {
      wrapDbError('getWhatsAppProjectAgentConfigs failed', error);
    }
  }

  async updateWhatsAppProjectAgent(projectId: string, agentId: string, data: { enabled?: boolean; channelRole?: string; intentKeywords?: string[]; priority?: number }): Promise<void> {
    try {
      const rows = await db.update(whatsappProjectAgents).set({
        ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
        ...(data.channelRole ? { channelRole: data.channelRole } : {}),
        ...(data.intentKeywords ? { intentKeywords: data.intentKeywords } : {}),
        ...(data.priority !== undefined ? { priority: data.priority } : {}),
      }).where(and(eq(whatsappProjectAgents.projectId, projectId), eq(whatsappProjectAgents.agentId, agentId))).returning({ id: whatsappProjectAgents.id });
      if (!rows.length) throw new DomainValidationError('Agente não está configurado neste projeto.');
    } catch (error) {
      if (error instanceof DomainValidationError) throw error;
      wrapDbError('updateWhatsAppProjectAgent failed', error);
    }
  }
  async ping(): Promise<void> {
    try {
      await db.execute(sql`SELECT 1`);
    } catch (error) {
      wrapDbError('database health check failed', error);
    }
  }

  // --- Instances ---

  async getAllInstances(): Promise<WhatsAppInstance[]> {
    try {
      const rows = await db.select().from(instances).orderBy(desc(instances.createdAt));
      return rows.map(mapInstanceRow);
    } catch (error) {
      wrapDbError('getAllInstances failed', error);
    }
  }
  async getInstances(projectId = 'whatsbot'): Promise<WhatsAppInstance[]> {
    try {
      const rows = await db.select({ instance: instances }).from(instances)
        .leftJoin(whatsappProjectChannels, and(eq(whatsappProjectChannels.instanceId, instances.id), eq(whatsappProjectChannels.projectId, projectId), eq(whatsappProjectChannels.enabled, true)))
        .where(or(eq(instances.projectId, projectId), eq(whatsappProjectChannels.projectId, projectId)))
        .orderBy(desc(instances.createdAt));
      return rows.map((row) => mapInstanceRow(row.instance));
    } catch (error) {
      wrapDbError('getInstances failed', error);
    }
  }

  async getInstance(id: string, projectId?: string): Promise<WhatsAppInstance | undefined> {
    try {
      if (!projectId) {
        const rows = await db.select().from(instances).where(eq(instances.id, id)).limit(1);
        return rows[0] ? mapInstanceRow(rows[0]) : undefined;
      }
      const rows = await db.select({ instance: instances }).from(instances)
        .leftJoin(whatsappProjectChannels, and(eq(whatsappProjectChannels.instanceId, instances.id), eq(whatsappProjectChannels.projectId, projectId), eq(whatsappProjectChannels.enabled, true)))
        .where(and(eq(instances.id, id), or(eq(instances.projectId, projectId), eq(whatsappProjectChannels.projectId, projectId))))
        .limit(1);
      return rows[0]?.instance ? mapInstanceRow(rows[0].instance) : undefined;
    } catch (error) {
      wrapDbError('getInstance failed', error);
    }
  }

  async createInstance(params: {
    name: string;
    projectId?: string;
    provider?: 'baileys';
    id?: string;
    phone?: string;
    userId?: number;
  }): Promise<WhatsAppInstance> {
    try {
      const trimmedName = params.name.trim();
      if (!trimmedName || trimmedName.length < 2) {
        throw new DomainValidationError('Nome da instância deve ter pelo menos 2 caracteres.');
      }

      const existingRows = await db.select().from(instances).where(eq(instances.projectId, params.projectId || 'whatsbot'));
      const duplicate = existingRows.find(
        (i) => i.name.toLowerCase() === trimmedName.toLowerCase(),
      );
      if (duplicate) {
        throw new DomainValidationError(`Já existe uma instância chamada "${duplicate.name}".`);
      }

      const now = new Date().toISOString();
      const id = params.id || `inst-baileys-${Date.now().toString(36)}`;
      const inserted = await db
        .insert(instances)
        .values({
          id,
          projectId: params.projectId || 'whatsbot',
          userId: params.userId ?? null,
          name: trimmedName,
          provider: 'baileys',
          phone: params.phone ?? null,
          status: 'disconnected',
          uptimeSeconds: 0,
          messagesSent: 0,
          messagesReceived: 0,
          reconnectAttempt: 0,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await this.upsertWhatsAppProjectChannel({ instanceId: id, projectId: params.projectId || 'whatsbot', enabled: true, isDefault: true });
      await this.addLog('info', 'baileys', `Nova instância criada: ${trimmedName} (${id})`);
      return mapInstanceRow(inserted[0]);
    } catch (error) {
      wrapDbError('createInstance failed', error);
    }
  }

  async updateInstance(
    id: string,
    updates: Partial<WhatsAppInstance>,
    projectId?: string,
  ): Promise<WhatsAppInstance | null> {
    try {
      const rows = await db
        .update(instances)
        .set({
          ...(updates.name !== undefined ? { name: updates.name } : {}),
          ...(updates.phone !== undefined ? { phone: updates.phone } : {}),
          ...(updates.whatsappJid !== undefined ? { whatsappJid: updates.whatsappJid } : {}),
          ...(updates.status !== undefined ? { status: updates.status } : {}),
          ...(updates.qrCode !== undefined
            ? { qrCode: updates.qrCode }
            : 'qrCode' in updates || (updates.status && updates.status !== 'qrcode')
            ? { qrCode: null }
            : {}),
          ...('qrExpiresAt' in updates ? { qrExpiresAt: updates.qrExpiresAt ?? null } : {}),
          ...('pairingCode' in updates ? { pairingCode: updates.pairingCode ?? null } : {}),
          ...('pairingMethod' in updates ? { pairingMethod: updates.pairingMethod ?? null } : {}),
          ...(updates.profileName !== undefined ? { profileName: updates.profileName } : {}),
          ...(updates.profilePicUrl !== undefined ? { profilePicUrl: updates.profilePicUrl } : {}),
          ...(updates.batteryLevel !== undefined ? { batteryLevel: updates.batteryLevel } : {}),
          ...(updates.uptimeSeconds !== undefined ? { uptimeSeconds: updates.uptimeSeconds } : {}),
          ...(updates.messagesSent !== undefined ? { messagesSent: updates.messagesSent } : {}),
          ...(updates.messagesReceived !== undefined ? { messagesReceived: updates.messagesReceived } : {}),
          ...(updates.lastConnectedAt !== undefined ? { lastConnectedAt: updates.lastConnectedAt } : {}),
          ...('failureReason' in updates ? { failureReason: updates.failureReason ?? null } : {}),
          ...('errorCode' in updates ? { errorCode: updates.errorCode ?? null } : {}),
          ...(updates.reconnectAttempt !== undefined ? { reconnectAttempt: updates.reconnectAttempt } : {}),
          updatedAt: new Date().toISOString(),
        })
        .where(projectId ? and(eq(instances.id, id), eq(instances.projectId, projectId)) : eq(instances.id, id))
        .returning();
      return rows[0] ? mapInstanceRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('updateInstance failed', error);
    }
  }

  async deleteInstance(id: string, projectId?: string): Promise<boolean> {
    try {
      const deleted = await db
        .delete(instances)
        .where(projectId ? and(eq(instances.id, id), eq(instances.projectId, projectId)) : eq(instances.id, id))
        .returning({ id: instances.id });
      if (deleted.length > 0) {
        await this.addLog('info', 'baileys', `Instância removida: ${id}`);
        return true;
      }
      return false;
    } catch (error) {
      wrapDbError('deleteInstance failed', error);
    }
  }

  // --- Contacts ---
  async getContacts(projectId = 'whatsbot'): Promise<Contact[]> {
    try {
      const rows = await db.select().from(contacts).where(eq(contacts.projectId, projectId)).orderBy(desc(contacts.createdAt));
      return rows.map(mapContactRow);
    } catch (error) {
      wrapDbError('getContacts failed', error);
    }
  }

  async getContact(id: string, projectId?: string): Promise<Contact | undefined> {
    try {
      const rows = await db.select().from(contacts).where(projectId ? and(eq(contacts.id, id), eq(contacts.projectId, projectId)) : eq(contacts.id, id)).limit(1);
      return rows[0] ? mapContactRow(rows[0]) : undefined;
    } catch (error) {
      wrapDbError('getContact failed', error);
    }
  }

  async createContact(
    data: Partial<Contact> & { name: string; phone: string },
  ): Promise<Contact> {
    try {
      const now = new Date().toISOString();
      const id = `cont-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const cleanPhone =
        data.phone.startsWith('LID:') || data.phone.includes('@')
          ? data.phone
          : data.phone.replace(/\D/g, '');
      const optInStatus = data.optInStatus || 'PENDING';

      const inserted = await db
        .insert(contacts)
        .values({
          id,
          projectId: data.projectId || 'whatsbot',
          name: data.name,
          phone: cleanPhone,
          whatsappJid: data.whatsappJid || (data.phone.includes('@') ? data.phone : null),
          email: data.email ?? null,
          company: data.company ?? null,
          avatar:
            data.avatar ||
            `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(data.name)}`,
          tags: data.tags || ['Novo'],
          notes: data.notes || '',
          source: data.source || 'Manual',
          assignedAgentId: data.assignedAgentId ?? null,
          optInStatus,
          optInDate: optInStatus === 'OPT_IN' ? data.optInDate || now : null,
          optInSource: optInStatus === 'OPT_IN' ? data.optInSource || 'Explicit consent' : null,
          createdAt: now,
          lastInteractionAt: now,
        })
        .returning();

      return mapContactRow(inserted[0]);
    } catch (error) {
      wrapDbError('createContact failed', error);
    }
  }

  async updateContact(id: string, updates: Partial<Contact>, projectId?: string): Promise<Contact | null> {
    try {
      const rows = await db
        .update(contacts)
        .set({
          ...(updates.name !== undefined ? { name: updates.name } : {}),
          ...(updates.phone !== undefined ? { phone: updates.phone } : {}),
          ...(updates.whatsappJid !== undefined ? { whatsappJid: updates.whatsappJid } : {}),
          ...(updates.email !== undefined ? { email: updates.email } : {}),
          ...(updates.company !== undefined ? { company: updates.company } : {}),
          ...(updates.avatar !== undefined ? { avatar: updates.avatar } : {}),
          ...(updates.tags !== undefined ? { tags: updates.tags } : {}),
          ...(updates.notes !== undefined ? { notes: updates.notes } : {}),
          ...(updates.source !== undefined ? { source: updates.source } : {}),
          ...(updates.assignedAgentId !== undefined ? { assignedAgentId: updates.assignedAgentId } : {}),
          ...(updates.optInStatus !== undefined ? { optInStatus: updates.optInStatus } : {}),
          ...(updates.optInDate !== undefined ? { optInDate: updates.optInDate } : {}),
          ...(updates.optInSource !== undefined ? { optInSource: updates.optInSource } : {}),
          ...(updates.lastInteractionAt !== undefined ? { lastInteractionAt: updates.lastInteractionAt } : {}),
        })
        .where(projectId ? and(eq(contacts.id, id), eq(contacts.projectId, projectId)) : eq(contacts.id, id))
        .returning();
      return rows[0] ? mapContactRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('updateContact failed', error);
    }
  }

  async deleteContact(id: string, projectId?: string): Promise<boolean> {
    try {
      const deleted = await db
        .delete(contacts)
        .where(projectId ? and(eq(contacts.id, id), eq(contacts.projectId, projectId)) : eq(contacts.id, id))
        .returning({ id: contacts.id });
      return deleted.length > 0;
    } catch (error) {
      wrapDbError('deleteContact failed', error);
    }
  }

  async findOrCreateContactByIdentity(params: {
    projectId?: string;
    instanceId?: string;
    chatJid: string;
    senderPhone?: string;
    displayPhone: string;
    pushName?: string;
  }): Promise<Contact> {
    try {
      const { chatJid, senderPhone, displayPhone, pushName } = params;
      const projectId = params.projectId || (params.instanceId ? await this.resolveInstanceProjectId(params.instanceId) : 'whatsbot');
      const candidatePhones = Array.from(
        new Set([senderPhone, displayPhone].filter((p): p is string => Boolean(p && p.trim()))),
      );
      const matchClauses = [eq(contacts.whatsappJid, chatJid)];
      if (candidatePhones.length > 0) {
        matchClauses.push(inArray(contacts.phone, candidatePhones));
      }

      const matched = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.projectId, projectId), matchClauses.length === 1 ? matchClauses[0] : or(...matchClauses)))
        .limit(1);

      const existing = matched[0] ? mapContactRow(matched[0]) : undefined;

      if (existing) {
        const updates: Partial<Contact> = {
          lastInteractionAt: new Date().toISOString(),
        };
        if (!existing.whatsappJid || existing.whatsappJid !== chatJid) {
          updates.whatsappJid = chatJid;
        }
        if (senderPhone && existing.phone !== senderPhone) {
          updates.phone = senderPhone;
        }
        if (pushName && (existing.name === existing.phone || existing.name.startsWith('Contato '))) {
          updates.name = pushName;
        }
        return (await this.updateContact(existing.id, updates, projectId)) || existing;
      }

      return await this.createContact({
        projectId,
        name: pushName || `Contato ${displayPhone}`,
        phone: senderPhone || displayPhone,
        whatsappJid: chatJid,
        source: 'WhatsApp Baileys',
        // A customer-initiated message is not, by itself, marketing consent.
        // Keep consent pending until an operator records an explicit opt-in.
        optInStatus: 'PENDING',
      });
    } catch (error) {
      wrapDbError('findOrCreateContactByIdentity failed', error);
    }
  }

  // --- Conversations ---
  async getConversations(projectId = 'whatsbot'): Promise<Conversation[]> {
    try {
      const rows = await db
        .select()
        .from(conversations)
        .where(eq(conversations.projectId, projectId))
        .orderBy(desc(conversations.lastMessageTimestamp));
      return rows.map(mapConversationRow);
    } catch (error) {
      wrapDbError('getConversations failed', error);
    }
  }

  async getConversation(id: string, projectId?: string): Promise<Conversation | undefined> {
    try {
      const rows = await db
        .select()
        .from(conversations)
        .where(projectId ? and(eq(conversations.id, id), eq(conversations.projectId, projectId)) : eq(conversations.id, id))
        .limit(1);
      return rows[0] ? mapConversationRow(rows[0]) : undefined;
    } catch (error) {
      wrapDbError('getConversation failed', error);
    }
  }

  async createOrGetConversation(instanceId: string, contact: Contact): Promise<Conversation> {
    try {
      const rows = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.instanceId, instanceId), eq(conversations.projectId, contact.projectId || 'whatsbot')));

      const found = rows.find(
        (c) =>
          c.contactId === contact.id ||
          (contact.whatsappJid && c.whatsappJid === contact.whatsappJid) ||
          c.contactPhone === contact.phone,
      );

      if (found) {
        if (contact.whatsappJid && found.whatsappJid !== contact.whatsappJid) {
          const updated = await this.updateConversation(found.id, {
            whatsappJid: contact.whatsappJid,
            contactPhone: contact.phone,
          });
          if (updated) return updated;
        }
        return mapConversationRow(found);
      }

      const now = new Date();
      const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const inserted = await db
        .insert(conversations)
        .values({
          id: `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          projectId: contact.projectId || 'whatsbot',
          instanceId,
          contactId: contact.id,
          contactName: contact.name,
          contactPhone: contact.phone,
          whatsappJid: contact.whatsappJid ?? null,
          contactAvatar: contact.avatar ?? null,
          unreadCount: 1,
          status: 'open',
          assignedAgentId: contact.assignedAgentId ?? null,
          assignedAgentName: null,
          isFavorite: false,
          isArchived: false,
          tags: contact.tags || [],
          lastMessage: '',
          lastMessageTimestamp: now.toISOString(),
          lastCustomerMessageAt: now.toISOString(),
          windowExpiresAt: expires.toISOString(),
          isWindowOpen: true,
        })
        .returning();

      return mapConversationRow(inserted[0]);
    } catch (error) {
      wrapDbError('createOrGetConversation failed', error);
    }
  }

  async updateConversation(
    id: string,
    updates: Partial<Conversation>,
    projectId?: string,
  ): Promise<Conversation | null> {
    try {
      const rows = await db
        .update(conversations)
        .set({
          ...(updates.contactName !== undefined ? { contactName: updates.contactName } : {}),
          ...(updates.contactPhone !== undefined ? { contactPhone: updates.contactPhone } : {}),
          ...(updates.whatsappJid !== undefined ? { whatsappJid: updates.whatsappJid } : {}),
          ...(updates.lastOutOfOfficeAt !== undefined ? { lastOutOfOfficeAt: updates.lastOutOfOfficeAt } : {}),
          ...(updates.contactAvatar !== undefined ? { contactAvatar: updates.contactAvatar } : {}),
          ...(updates.lastMessage !== undefined ? { lastMessage: updates.lastMessage } : {}),
          ...(updates.lastMessageTimestamp !== undefined ? { lastMessageTimestamp: updates.lastMessageTimestamp } : {}),
          ...(updates.unreadCount !== undefined ? { unreadCount: updates.unreadCount } : {}),
          ...(updates.status !== undefined ? { status: updates.status } : {}),
          ...(updates.assignedAgentId !== undefined ? { assignedAgentId: updates.assignedAgentId } : {}),
          ...(updates.assignedAgentName !== undefined ? { assignedAgentName: updates.assignedAgentName } : {}),
          ...(updates.isFavorite !== undefined ? { isFavorite: updates.isFavorite } : {}),
          ...(updates.isArchived !== undefined ? { isArchived: updates.isArchived } : {}),
          ...(updates.tags !== undefined ? { tags: updates.tags } : {}),
          ...(updates.lastCustomerMessageAt !== undefined ? { lastCustomerMessageAt: updates.lastCustomerMessageAt } : {}),
          ...(updates.windowExpiresAt !== undefined ? { windowExpiresAt: updates.windowExpiresAt } : {}),
          ...(updates.isWindowOpen !== undefined ? { isWindowOpen: updates.isWindowOpen } : {}),
        })
        .where(projectId ? and(eq(conversations.id, id), eq(conversations.projectId, projectId)) : eq(conversations.id, id))
        .returning();
      return rows[0] ? mapConversationRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('updateConversation failed', error);
    }
  }

  async findConversationByTarget(
    instanceId: string,
    target: string,
    projectId?: string,
  ): Promise<Conversation | undefined> {
    try {
      const normalizedDigits = target.replace(/\D/g, '');
      const rows = await db
        .select()
        .from(conversations)
        .where(projectId ? and(eq(conversations.instanceId, instanceId), eq(conversations.projectId, projectId)) : eq(conversations.instanceId, instanceId));
      const found = rows.find(
        (c) =>
          c.whatsappJid === target ||
          c.contactPhone === target ||
          (normalizedDigits && c.contactPhone === normalizedDigits),
      );
      return found ? mapConversationRow(found) : undefined;
    } catch (error) {
      wrapDbError('findConversationByTarget failed', error);
    }
  }

  /** Return a context only when exactly one active project conversation exists for this sender. */
  async findConversationProjectByTarget(instanceId: string, target: string): Promise<string | null> {
    try {
      const normalizedDigits = target.replace(/\D/g, '');
      const rows = await db.select({ projectId: conversations.projectId, status: conversations.status })
        .from(conversations)
        .where(and(
          eq(conversations.instanceId, instanceId),
          eq(conversations.isArchived, false),
          or(
            eq(conversations.whatsappJid, target),
            eq(conversations.contactPhone, target),
            ...(normalizedDigits ? [eq(conversations.contactPhone, normalizedDigits)] : [])
          )
        ));
      const activeProjectIds = Array.from(new Set(rows.filter((row) => row.status === 'open').map((row) => row.projectId)));
      return activeProjectIds.length === 1 ? activeProjectIds[0] : null;
    } catch (error) {
      wrapDbError('findConversationProjectByTarget failed', error);
    }
  }
  // --- Messages ---
  async getMessages(conversationId: string, projectId = 'whatsbot'): Promise<ChatMessage[]> {
    try {
      const rows = await db
        .select()
        .from(messages)
        .where(and(eq(messages.conversationId, conversationId), eq(messages.projectId, projectId)))
        .orderBy(messages.timestamp);
      return rows.map(mapMessageRow);
    } catch (error) {
      wrapDbError('getMessages failed', error);
    }
  }

  async getMessageById(id: string): Promise<ChatMessage | undefined> {
    try {
      const rows = await db.select().from(messages).where(eq(messages.id, id)).limit(1);
      return rows[0] ? mapMessageRow(rows[0]) : undefined;
    } catch (error) {
      wrapDbError('getMessageById failed', error);
    }
  }

  async addMessage(
    message: Omit<ChatMessage, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
  ): Promise<ChatMessage> {
    try {
      const id =
        message.id ||
        `msg-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
      const timestamp = message.timestamp || new Date().toISOString();
      const conversationRows = await db.select({ projectId: conversations.projectId })
        .from(conversations).where(eq(conversations.id, message.conversationId)).limit(1);
      if (!conversationRows[0]) throw new DomainValidationError('Conversa não encontrada para registrar a mensagem.');
      const projectId = conversationRows[0].projectId;

      const inserted = await db
        .insert(messages)
        .values({
          id,
          projectId,
          conversationId: message.conversationId,
          instanceId: message.instanceId,
          fromMe: message.fromMe,
          senderName: message.senderName ?? null,
          senderPhone: message.senderPhone,
          type: message.type,
          content: message.content,
          mediaUrl: message.mediaUrl ?? null,
          fileName: message.fileName ?? null,
          fileSize: message.fileSize ?? null,
          status: message.status,
          providerMessageId: message.providerMessageId ?? null,
          providerJid: message.providerJid ?? null,
          deliveryError: message.deliveryError ?? null,
          campaignId: message.campaignId ?? null,
          deliveredAt: message.deliveredAt ?? null,
          readAt: message.readAt ?? null,
          timestamp,
          quotedMessageId: message.quotedMessageId ?? null,
          interactiveData: message.interactiveData ?? null,
          productData: message.productData ?? null,
        })
        .returning();

      const convRows = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, message.conversationId))
        .limit(1);

      if (convRows[0]) {
        const convPatch: Partial<typeof conversations.$inferInsert> = {
          lastMessage: message.content || `[${message.type}]`,
          lastMessageTimestamp: timestamp,
        };
        if (!message.fromMe) {
          convPatch.unreadCount = (convRows[0].unreadCount || 0) + 1;
          convPatch.lastCustomerMessageAt = timestamp;
          convPatch.windowExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
          convPatch.isWindowOpen = true;
        }
        await db
          .update(conversations)
          .set(convPatch)
          .where(eq(conversations.id, message.conversationId));
      }

      if (
        message.fromMe &&
        (message.status === 'sent' || message.status === 'delivered' || message.status === 'read')
      ) {
        await db
          .update(instances)
          .set({ messagesSent: sql`${instances.messagesSent} + 1` })
          .where(eq(instances.id, message.instanceId));
      } else if (!message.fromMe) {
        await db
          .update(instances)
          .set({ messagesReceived: sql`${instances.messagesReceived} + 1` })
          .where(eq(instances.id, message.instanceId));
      }

      return mapMessageRow(inserted[0]);
    } catch (error) {
      wrapDbError('addMessage failed', error);
    }
  }

  async updateMessageById(
    id: string,
    updates: Partial<ChatMessage>,
  ): Promise<ChatMessage | null> {
    try {
      const existingRows = await db.select().from(messages).where(eq(messages.id, id)).limit(1);
      if (!existingRows[0]) return null;
      const prev = existingRows[0];

      const updated = await db
        .update(messages)
        .set({
          ...(updates.status !== undefined ? { status: updates.status } : {}),
          ...(updates.providerMessageId !== undefined ? { providerMessageId: updates.providerMessageId } : {}),
          ...(updates.providerJid !== undefined ? { providerJid: updates.providerJid } : {}),
          ...(updates.deliveryError !== undefined ? { deliveryError: updates.deliveryError } : {}),
          ...(updates.deliveredAt !== undefined ? { deliveredAt: updates.deliveredAt } : {}),
          ...(updates.readAt !== undefined ? { readAt: updates.readAt } : {}),
          ...(updates.content !== undefined ? { content: updates.content } : {}),
          ...(updates.mediaUrl !== undefined ? { mediaUrl: updates.mediaUrl } : {}),
        })
        .where(eq(messages.id, id))
        .returning();

      const next = updated[0];
      const wasConfirmedSent =
        prev.status === 'sent' || prev.status === 'delivered' || prev.status === 'read';
      const isNowConfirmedSent =
        next.status === 'sent' || next.status === 'delivered' || next.status === 'read';

      if (next.fromMe && !wasConfirmedSent && isNowConfirmedSent) {
        await db
          .update(instances)
          .set({ messagesSent: sql`${instances.messagesSent} + 1` })
          .where(eq(instances.id, next.instanceId));
      }

      return mapMessageRow(next);
    } catch (error) {
      wrapDbError('updateMessageById failed', error);
    }
  }

  async findMessageByProviderKey(params: {
    instanceId: string;
    providerMessageId: string;
    equivalentJids?: string[];
  }): Promise<ChatMessage | null> {
    try {
      const { instanceId, providerMessageId, equivalentJids } = params;
      if (equivalentJids && equivalentJids.length > 0) {
        const rows = await db
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.instanceId, instanceId),
              eq(messages.providerMessageId, providerMessageId),
              inArray(messages.providerJid, equivalentJids),
            ),
          )
          .limit(1);
        if (rows[0]) return mapMessageRow(rows[0]);
      }

      const fallback = await db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.instanceId, instanceId),
            eq(messages.providerMessageId, providerMessageId),
          ),
        )
        .limit(1);
      return fallback[0] ? mapMessageRow(fallback[0]) : null;
    } catch (error) {
      wrapDbError('findMessageByProviderKey failed', error);
    }
  }

  async updateMessageByProviderKey(params: {
    instanceId: string;
    providerMessageId: string;
    equivalentJids?: string[];
    updates: Partial<ChatMessage>;
  }): Promise<ChatMessage | null> {
    const existing = await this.findMessageByProviderKey(params);
    if (!existing) return null;
    return this.updateMessageById(existing.id, params.updates);
  }

  async updateMessageStatusByProviderId(
    instanceId: string,
    providerMessageId: string,
    status: ChatMessage['status'],
  ): Promise<ChatMessage | null> {
    return this.updateMessageByProviderKey({
      instanceId,
      providerMessageId,
      updates: { status },
    });
  }

  // --- Provider Messages (for Baileys getMessage retries) ---
  private async resolveInstanceProjectId(instanceId: string): Promise<string> {
    const rows = await db.select({ projectId: instances.projectId })
      .from(instances).where(eq(instances.id, instanceId)).limit(1);
    return rows[0]?.projectId || 'whatsbot';
  }

  async saveProviderMessage(params: {
    instanceId: string;
    providerMessageId: string;
    remoteJid: string;
    fromMe: boolean;
    rawMessage: proto.IMessage;
  }): Promise<void> {
    try {
      const rawJson = JSON.stringify(params.rawMessage, BufferJSON.replacer);
      const projectId = await this.resolveInstanceProjectId(params.instanceId);
      const now = new Date().toISOString();
      await db
        .insert(waProviderMessages)
        .values({
          projectId,
          instanceId: params.instanceId,
          providerMessageId: params.providerMessageId,
          remoteJid: params.remoteJid,
          fromMe: params.fromMe,
          rawMessageJson: rawJson,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            waProviderMessages.instanceId,
            waProviderMessages.providerMessageId,
            waProviderMessages.remoteJid,
          ],
          set: {
            projectId,
            fromMe: params.fromMe,
            rawMessageJson: rawJson,
            updatedAt: now,
          },
        });
    } catch (error) {
      wrapDbError('saveProviderMessage failed', error);
    }
  }

  async getProviderMessage(
    instanceId: string,
    key: WAMessageKey,
  ): Promise<proto.IMessage | undefined> {
    if (!key.id) return undefined;
    try {
      const fromMeBool = Boolean(key.fromMe);
      if (key.remoteJid) {
        const rows = await db
          .select({ rawMessageJson: waProviderMessages.rawMessageJson })
          .from(waProviderMessages)
          .where(
            and(
              eq(waProviderMessages.instanceId, instanceId),
              eq(waProviderMessages.providerMessageId, key.id),
              eq(waProviderMessages.remoteJid, key.remoteJid),
              eq(waProviderMessages.fromMe, fromMeBool),
            ),
          )
          .limit(1);
        if (rows[0]?.rawMessageJson) {
          return JSON.parse(rows[0].rawMessageJson, BufferJSON.reviver) as proto.IMessage;
        }
      }

      const fallback = await db
        .select({ rawMessageJson: waProviderMessages.rawMessageJson })
        .from(waProviderMessages)
        .where(
          and(
            eq(waProviderMessages.instanceId, instanceId),
            eq(waProviderMessages.providerMessageId, key.id),
            eq(waProviderMessages.fromMe, fromMeBool),
          ),
        )
        .limit(1);
      if (!fallback[0]?.rawMessageJson) return undefined;
      return JSON.parse(fallback[0].rawMessageJson, BufferJSON.reviver) as proto.IMessage;
    } catch (error) {
      console.error('[CloudSQL] getProviderMessage failed:', error);
      return undefined;
    }
  }

  async deleteProviderMessagesByInstance(instanceId: string): Promise<void> {
    try {
      await db
        .delete(waProviderMessages)
        .where(eq(waProviderMessages.instanceId, instanceId));
    } catch (error) {
      wrapDbError('deleteProviderMessagesByInstance failed', error);
    }
  }

  // --- Media Files (Inbound persistence across ephemeral restarts) ---
  async saveInboundMedia(params: {
    instanceId: string;
    messageId: string;
    mimeType: string;
    fileName?: string;
    buffer: Buffer;
  }): Promise<{ id: string; url: string; sizeBytes: number }> {
    try {
      const id = `media-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
      const projectId = await this.resolveInstanceProjectId(params.instanceId);
      const sizeBytes = params.buffer.length;
      await db.insert(waMediaFiles).values({
        id,
        projectId,
        instanceId: params.instanceId,
        messageId: params.messageId,
        mimeType: params.mimeType,
        fileName: params.fileName ?? null,
        sizeBytes,
        dataBase64: params.buffer.toString('base64'),
        createdAt: new Date().toISOString(),
      });
      return { id, url: `/api/media/${id}`, sizeBytes };
    } catch (error) {
      wrapDbError('saveInboundMedia failed', error);
    }
  }

  async getMediaFile(id: string): Promise<{
    id: string;
    instanceId: string;
    mimeType: string;
    fileName?: string;
    sizeBytes: number;
    buffer: Buffer;
  } | null> {
    try {
      const rows = await db
        .select()
        .from(waMediaFiles)
        .where(eq(waMediaFiles.id, id))
        .limit(1);
      if (!rows[0]) return null;
      return {
        id: rows[0].id,
        instanceId: rows[0].instanceId,
        mimeType: rows[0].mimeType,
        fileName: rows[0].fileName ?? undefined,
        sizeBytes: rows[0].sizeBytes,
        buffer: Buffer.from(rows[0].dataBase64, 'base64'),
      };
    } catch (error) {
      wrapDbError('getMediaFile failed', error);
    }
  }

  // --- Products Catalog ---
  async getProducts(projectId = 'whatsbot'): Promise<ProductItem[]> {
    try {
      const rows = await db.select().from(products).where(eq(products.projectId, projectId));
      return rows.map(mapProductRow);
    } catch (error) {
      wrapDbError('getProducts failed', error);
    }
  }

  async getProduct(id: string): Promise<ProductItem | undefined> {
    try {
      const rows = await db.select().from(products).where(eq(products.id, id)).limit(1);
      return rows[0] ? mapProductRow(rows[0]) : undefined;
    } catch (error) {
      wrapDbError('getProduct failed', error);
    }
  }

  async createProduct(data: Omit<ProductItem, 'id'>): Promise<ProductItem> {
    try {
      const id = `prod-${Date.now().toString(36)}`;
      const inserted = await db
        .insert(products)
        .values({
          id,
          projectId: data.projectId || 'whatsbot',
          title: data.title,
          price: data.price,
          currency: data.currency || 'BRL',
          description: data.description || '',
          imageUrl: data.imageUrl || '',
          sku: data.sku,
          inStock: data.inStock,
          category: data.category || 'Geral',
          retailerId: data.retailerId,
        })
        .returning();
      await this.addLog(
        'info',
        'crm',
        `Novo produto cadastrado no catálogo: ${inserted[0].title} (R$ ${inserted[0].price})`,
      );
      return mapProductRow(inserted[0]);
    } catch (error) {
      wrapDbError('createProduct failed', error);
    }
  }

  async updateProduct(id: string, updates: Partial<ProductItem>, projectId?: string): Promise<ProductItem | null> {
    try {
      const rows = await db
        .update(products)
        .set({
          ...(updates.title !== undefined ? { title: updates.title } : {}),
          ...(updates.price !== undefined ? { price: Number(updates.price) } : {}),
          ...(updates.currency !== undefined ? { currency: updates.currency } : {}),
          ...(updates.description !== undefined ? { description: updates.description } : {}),
          ...(updates.imageUrl !== undefined ? { imageUrl: updates.imageUrl } : {}),
          ...(updates.sku !== undefined ? { sku: updates.sku } : {}),
          ...(updates.inStock !== undefined ? { inStock: updates.inStock } : {}),
          ...(updates.category !== undefined ? { category: updates.category } : {}),
          ...(updates.retailerId !== undefined ? { retailerId: updates.retailerId } : {}),
        })
        .where(projectId ? and(eq(products.id, id), eq(products.projectId, projectId)) : eq(products.id, id))
        .returning();
      return rows[0] ? mapProductRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('updateProduct failed', error);
    }
  }

  async deleteProduct(id: string, projectId?: string): Promise<boolean> {
    try {
      const deleted = await db
        .delete(products)
        .where(projectId ? and(eq(products.id, id), eq(products.projectId, projectId)) : eq(products.id, id))
        .returning({ id: products.id });
      return deleted.length > 0;
    } catch (error) {
      wrapDbError('deleteProduct failed', error);
    }
  }

  // --- Campaigns ---
  async getCampaigns(projectId = 'whatsbot'): Promise<Campaign[]> {
    try {
      const rows = await db.select().from(campaigns).where(eq(campaigns.projectId, projectId)).orderBy(desc(campaigns.createdAt));
      return rows.map(mapCampaignRow);
    } catch (error) {
      wrapDbError('getCampaigns failed', error);
    }
  }

  async getCampaign(id: string, projectId?: string): Promise<Campaign | null> {
    try {
      const rows = await db.select().from(campaigns).where(projectId ? and(eq(campaigns.id, id), eq(campaigns.projectId, projectId)) : eq(campaigns.id, id)).limit(1);
      return rows[0] ? mapCampaignRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('getCampaign failed', error);
    }
  }

  async claimCampaign(id: string, projectId?: string): Promise<Campaign | null> {
    try {
      const rows = await db
        .update(campaigns)
        .set({ status: 'running', updatedAt: new Date().toISOString() })
        .where(and(
          eq(campaigns.id, id),
          sql`${campaigns.status} NOT IN ('running', 'completed', 'cancelled')`
        ))
        .returning();
      return rows[0] ? mapCampaignRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('claimCampaign failed', error);
    }
  }

  async cancelStaleCampaign(id: string, cutoffIso: string, projectId?: string): Promise<Campaign | null> {
    try {
      const rows = await db
        .update(campaigns)
        .set({ status: 'cancelled', updatedAt: new Date().toISOString() })
        .where(and(
          eq(campaigns.id, id),
          eq(campaigns.status, 'running'),
          sql`COALESCE(${campaigns.updatedAt}, ${campaigns.createdAt}) < ${cutoffIso}`
        ))
        .returning();
      return rows[0] ? mapCampaignRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('cancelStaleCampaign failed', error);
    }
  }

  async createCampaign(
    campaign: Omit<Campaign, 'id' | 'sentCount' | 'deliveredCount' | 'readCount' | 'failedCount' | 'createdAt'>,
  ): Promise<Campaign> {
    try {
      const id = `camp-${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      const inserted = await db
        .insert(campaigns)
        .values({
          id,
          projectId: campaign.projectId || 'whatsbot',
          name: campaign.name,
          message: campaign.message,
          instanceId: campaign.instanceId,
          status: campaign.status,
          audienceCount: campaign.audienceCount,
          sentCount: 0,
          deliveredCount: 0,
          readCount: 0,
          failedCount: 0,
          targetTags: campaign.targetTags || [],
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await this.addLog(
        'info',
        'campaign',
        `Nova campanha criada: "${inserted[0].name}" para ${inserted[0].audienceCount} contatos`,
      );
      return mapCampaignRow(inserted[0]);
    } catch (error) {
      wrapDbError('createCampaign failed', error);
    }
  }

  async updateCampaign(id: string, updates: Partial<Campaign>): Promise<Campaign | null> {
    try {
      const rows = await db
        .update(campaigns)
        .set({
          ...(updates.name !== undefined ? { name: updates.name } : {}),
          ...(updates.message !== undefined ? { message: updates.message } : {}),
          ...(updates.instanceId !== undefined ? { instanceId: updates.instanceId } : {}),
          ...(updates.status !== undefined ? { status: updates.status } : {}),
          ...(updates.audienceCount !== undefined ? { audienceCount: updates.audienceCount } : {}),
          ...(updates.sentCount !== undefined ? { sentCount: updates.sentCount } : {}),
          ...(updates.deliveredCount !== undefined ? { deliveredCount: updates.deliveredCount } : {}),
          ...(updates.readCount !== undefined ? { readCount: updates.readCount } : {}),
          ...(updates.failedCount !== undefined ? { failedCount: updates.failedCount } : {}),
          ...(updates.targetTags !== undefined ? { targetTags: updates.targetTags } : {}),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(campaigns.id, id))
        .returning();
      return rows[0] ? mapCampaignRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('updateCampaign failed', error);
    }
  }

  async recalculateCampaignStats(campaignId: string): Promise<Campaign | null> {
    try {
      const campRows = await db
        .select()
        .from(campaigns)
        .where(eq(campaigns.id, campaignId))
        .limit(1);
      if (!campRows[0]) return null;

      const campMsgs = await db
        .select()
        .from(messages)
        .where(and(eq(messages.campaignId, campaignId), eq(messages.fromMe, true)));

      if (campMsgs.length === 0) return mapCampaignRow(campRows[0]);

      const sentCount = campMsgs.filter(
        (m) => m.status === 'sent' || m.status === 'delivered' || m.status === 'read',
      ).length;
      const deliveredCount = campMsgs.filter(
        (m) => m.status === 'delivered' || m.status === 'read',
      ).length;
      const readCount = campMsgs.filter((m) => m.status === 'read').length;
      const failedCount = campMsgs.filter((m) => m.status === 'failed').length;

      return this.updateCampaign(campaignId, {
        sentCount,
        deliveredCount,
        readCount,
        failedCount,
      });
    } catch (error) {
      wrapDbError('recalculateCampaignStats failed', error);
    }
  }

  // --- Leads / CRM ---
  async getLeads(projectId = 'whatsbot'): Promise<Lead[]> {
    try {
      const rows = await db.select().from(leads).where(eq(leads.projectId, projectId)).orderBy(desc(leads.createdAt));
      return rows.map(mapLeadRow);
    } catch (error) {
      wrapDbError('getLeads failed', error);
    }
  }

  async getLead(id: string, projectId?: string): Promise<Lead | undefined> {
    try {
      const rows = await db.select().from(leads).where(projectId ? and(eq(leads.id, id), eq(leads.projectId, projectId)) : eq(leads.id, id)).limit(1);
      return rows[0] ? mapLeadRow(rows[0]) : undefined;
    } catch (error) {
      wrapDbError('getLead failed', error);
    }
  }

  async createLead(
    leadData: Partial<Lead> & { title: string; stageId: string },
  ): Promise<Lead> {
    try {
      const now = new Date().toISOString();
      const id = `lead-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const cleanPhone = (leadData.contactPhone || '').replace(/\D/g, '');
      let resolvedContactId = leadData.contactId || '';
      if (!resolvedContactId && cleanPhone) {
        const existingContact = await db
          .select({ id: contacts.id })
          .from(contacts)
          .where(and(eq(contacts.phone, cleanPhone), eq(contacts.projectId, leadData.projectId || 'whatsbot')))
          .limit(1);
        resolvedContactId = existingContact[0]?.id || `lead-contact-${id}`;
      }

      const inserted = await db
        .insert(leads)
        .values({
          id,
          projectId: leadData.projectId || 'whatsbot',
          title: leadData.title,
          contactId: resolvedContactId,
          contactName: leadData.contactName || 'Contato sem nome',
          contactPhone: cleanPhone || leadData.contactPhone || '',
          contactEmail: leadData.contactEmail ?? null,
          company: leadData.company ?? null,
          stageId: leadData.stageId,
          pipelineId: leadData.pipelineId || 'pipeline-default',
          value: Number(leadData.value) || 0,
          priority: leadData.priority || 'medium',
          assignedAgentId: leadData.assignedAgentId || '',
          assignedAgentName: leadData.assignedAgentName || '',
          returnDate: leadData.returnDate ?? null,
          tags: leadData.tags || ['Lead'],
          notes: leadData.notes || '',
          productId: leadData.productId ?? null,
          productName: leadData.productName ?? null,
          createdAt: now,
          updatedAt: now,
          lastInteractionAt: now,
        })
        .returning();
      await this.addLog(
        'info',
        'crm',
        `Novo lead criado: ${inserted[0].title} (R$ ${inserted[0].value})`,
      );
      return mapLeadRow(inserted[0]);
    } catch (error) {
      wrapDbError('createLead failed', error);
    }
  }

  async updateLead(id: string, updates: Partial<Lead>, projectId?: string): Promise<Lead | null> {
    try {
      const rows = await db
        .update(leads)
        .set({
          ...(updates.title !== undefined ? { title: updates.title } : {}),
          ...(updates.contactId !== undefined ? { contactId: updates.contactId } : {}),
          ...(updates.contactName !== undefined ? { contactName: updates.contactName } : {}),
          ...(updates.contactPhone !== undefined ? { contactPhone: updates.contactPhone } : {}),
          ...(updates.contactEmail !== undefined ? { contactEmail: updates.contactEmail } : {}),
          ...(updates.company !== undefined ? { company: updates.company } : {}),
          ...(updates.stageId !== undefined ? { stageId: updates.stageId } : {}),
          ...(updates.pipelineId !== undefined ? { pipelineId: updates.pipelineId } : {}),
          ...(updates.value !== undefined ? { value: Number(updates.value) } : {}),
          ...(updates.priority !== undefined ? { priority: updates.priority } : {}),
          ...(updates.assignedAgentId !== undefined ? { assignedAgentId: updates.assignedAgentId } : {}),
          ...(updates.assignedAgentName !== undefined ? { assignedAgentName: updates.assignedAgentName } : {}),
          ...(updates.returnDate !== undefined ? { returnDate: updates.returnDate } : {}),
          ...(updates.tags !== undefined ? { tags: updates.tags } : {}),
          ...(updates.notes !== undefined ? { notes: updates.notes } : {}),
          ...(updates.productId !== undefined ? { productId: updates.productId } : {}),
          ...(updates.productName !== undefined ? { productName: updates.productName } : {}),
          updatedAt: new Date().toISOString(),
        })
        .where(projectId ? and(eq(leads.id, id), eq(leads.projectId, projectId)) : eq(leads.id, id))
        .returning();
      return rows[0] ? mapLeadRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('updateLead failed', error);
    }
  }

  async moveLeadStage(leadId: string, targetStageId: string, projectId?: string): Promise<Lead | null> {
    try {
      const existing = await this.getLead(leadId, projectId);
      if (!existing) return null;
      const now = new Date().toISOString();
      const rows = await db
        .update(leads)
        .set({
          stageId: targetStageId,
          updatedAt: now,
          lastInteractionAt: now,
        })
        .where(projectId ? and(eq(leads.id, leadId), eq(leads.projectId, projectId)) : eq(leads.id, leadId))
        .returning();
      await this.addLog(
        'info',
        'crm',
        `Lead "${existing.title}" movido da etapa ${existing.stageId} para ${targetStageId}`,
      );
      return rows[0] ? mapLeadRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('moveLeadStage failed', error);
    }
  }

  async deleteLead(id: string, projectId?: string): Promise<boolean> {
    try {
      const deleted = await db
        .delete(leads)
        .where(projectId ? and(eq(leads.id, id), eq(leads.projectId, projectId)) : eq(leads.id, id))
        .returning({ id: leads.id });
      return deleted.length > 0;
    } catch (error) {
      wrapDbError('deleteLead failed', error);
    }
  }

  // --- Pipelines ---
  async getPipelines(projectId = 'whatsbot'): Promise<Pipeline[]> {
    try {
      const projectPipelineId = projectId === 'whatsbot' ? INITIAL_PIPELINE.id : `pipeline-${projectId}-default`;
      let rows = await db.select().from(pipelines).where(eq(pipelines.projectId, projectId));
      if (rows.length === 0) {
        await db
          .insert(pipelines)
          .values({
            id: projectPipelineId,
            projectId,
            name: INITIAL_PIPELINE.name,
            isDefault: INITIAL_PIPELINE.isDefault,
            stages: INITIAL_PIPELINE.stages,
          })
          .onConflictDoNothing();
        rows = await db.select().from(pipelines).where(eq(pipelines.projectId, projectId));
      }
      return rows.map((row) => ({
        id: row.id,
        projectId: row.projectId,
        name: row.name,
        isDefault: row.isDefault,
        stages: Array.isArray(row.stages) ? row.stages : [],
      }));
    } catch (error) {
      wrapDbError('getPipelines failed', error);
    }
  }

  // --- Automations ---
  async getAutomations(projectId = 'whatsbot'): Promise<AutomationRule[]> {
    try {
      const rows = await db.select().from(automations).where(eq(automations.projectId, projectId));
      return rows.map(mapAutomationRow);
    } catch (error) {
      wrapDbError('getAutomations failed', error);
    }
  }

  async createAutomation(rule: Omit<AutomationRule, 'id' | 'executionCount'>): Promise<AutomationRule> {
    try {
      const inserted = await db
        .insert(automations)
        .values({
          id: `auto-${Date.now().toString(36)}`,
          projectId: rule.projectId || 'whatsbot',
          title: rule.title,
          description: rule.description || '',
          isActive: rule.isActive,
          trigger: rule.trigger,
          triggerConfig: rule.triggerConfig || {},
          condition: rule.condition ?? null,
          actions: rule.actions || [],
          executionCount: 0,
          lastExecutedAt: rule.lastExecutedAt ?? null,
        })
        .returning();
      return mapAutomationRow(inserted[0]);
    } catch (error) {
      wrapDbError('createAutomation failed', error);
    }
  }

  async updateAutomation(
    id: string,
    updates: Partial<AutomationRule>,
    projectId?: string,
  ): Promise<AutomationRule | null> {
    try {
      const rows = await db
        .update(automations)
        .set({
          ...(updates.title !== undefined ? { title: updates.title } : {}),
          ...(updates.description !== undefined ? { description: updates.description } : {}),
          ...(updates.isActive !== undefined ? { isActive: updates.isActive } : {}),
          ...(updates.trigger !== undefined ? { trigger: updates.trigger } : {}),
          ...(updates.triggerConfig !== undefined ? { triggerConfig: updates.triggerConfig } : {}),
          ...(updates.condition !== undefined ? { condition: updates.condition } : {}),
          ...(updates.actions !== undefined ? { actions: updates.actions } : {}),
          ...(updates.executionCount !== undefined ? { executionCount: updates.executionCount } : {}),
          ...(updates.lastExecutedAt !== undefined ? { lastExecutedAt: updates.lastExecutedAt } : {}),
        })
        .where(projectId ? and(eq(automations.id, id), eq(automations.projectId, projectId)) : eq(automations.id, id))
        .returning();
      return rows[0] ? mapAutomationRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('updateAutomation failed', error);
    }
  }

  async deleteAutomation(id: string, projectId?: string): Promise<boolean> {
    try {
      const deleted = await db
        .delete(automations)
        .where(projectId ? and(eq(automations.id, id), eq(automations.projectId, projectId)) : eq(automations.id, id))
        .returning({ id: automations.id });
      return deleted.length > 0;
    } catch (error) {
      wrapDbError('deleteAutomation failed', error);
    }
  }

  // --- Chatbot ---
  async getChatbotConfig(projectId = 'whatsbot'): Promise<ChatbotConfig> {
    try {
      const rows = await db
        .select()
        .from(chatbotConfigs)
        .where(eq(chatbotConfigs.id, projectId === 'whatsbot' ? 'default' : `${projectId}:default`))
        .limit(1);
      return rows[0]?.config || DEFAULT_CHATBOT_CONFIG;
    } catch (error) {
      wrapDbError('getChatbotConfig failed', error);
    }
  }

  async updateChatbotConfig(updates: Partial<ChatbotConfig>, projectId = 'whatsbot'): Promise<ChatbotConfig> {
    try {
      const current = await this.getChatbotConfig(projectId);
      const merged: ChatbotConfig = { ...current, ...updates };
      const now = new Date().toISOString();
      await db
        .insert(chatbotConfigs)
        .values({
          id: projectId === 'whatsbot' ? 'default' : `${projectId}:default`,
          projectId,
          config: merged,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: chatbotConfigs.id,
          set: {
            projectId,
            config: merged,
            updatedAt: now,
          },
        });
      return merged;
    } catch (error) {
      wrapDbError('updateChatbotConfig failed', error);
    }
  }

  // --- Webhooks ---
  async getWebhooks(projectId = 'whatsbot'): Promise<WebhookEndpoint[]> {
    try {
      const rows = await db.select().from(webhooks).where(eq(webhooks.projectId, projectId));
      return rows.map((row) => mapWebhookRow(row, true));
    } catch (error) {
      wrapDbError('getWebhooks failed', error);
    }
  }

  async getWebhooksInternal(): Promise<WebhookEndpoint[]> {
    try {
      const rows = await db.select().from(webhooks);
      return rows.map((row) => mapWebhookRow(row, false));
    } catch (error) {
      wrapDbError('getWebhooksInternal failed', error);
    }
  }

  async createWebhook(
    endpoint: Omit<WebhookEndpoint, 'id' | 'createdAt' | 'failureCount'>,
  ): Promise<WebhookEndpoint> {
    try {
      const rawSecret = endpoint.secret || `whsec_${crypto.randomBytes(32).toString('hex')}`;
      const inserted = await db
        .insert(webhooks)
        .values({
          id: `wh-${Date.now().toString(36)}`,
          url: endpoint.url,
          description: endpoint.description || '',
          events: endpoint.events || ['*'],
          secret: rawSecret,
          isActive: endpoint.isActive,
          createdAt: new Date().toISOString(),
          failureCount: 0,
        })
        .returning();
      // Return raw secret once at creation time
      return mapWebhookRow(inserted[0], false);
    } catch (error) {
      wrapDbError('createWebhook failed', error);
    }
  }

  async updateWebhook(
    id: string,
    updates: Partial<WebhookEndpoint>,
    projectId?: string,
  ): Promise<WebhookEndpoint | null> {
    try {
      const rows = await db
        .update(webhooks)
        .set({
          ...(updates.url !== undefined ? { url: updates.url } : {}),
          ...(updates.description !== undefined ? { description: updates.description } : {}),
          ...(updates.events !== undefined ? { events: updates.events } : {}),
          ...(updates.secret !== undefined ? { secret: updates.secret } : {}),
          ...(updates.isActive !== undefined ? { isActive: updates.isActive } : {}),
          ...(updates.lastDeliveryStatus !== undefined ? { lastDeliveryStatus: updates.lastDeliveryStatus } : {}),
          ...(updates.lastDeliveryAt !== undefined ? { lastDeliveryAt: updates.lastDeliveryAt } : {}),
          ...(updates.failureCount !== undefined ? { failureCount: updates.failureCount } : {}),
        })
        .where(projectId ? and(eq(webhooks.id, id), eq(webhooks.projectId, projectId)) : eq(webhooks.id, id))
        .returning();
      return rows[0] ? mapWebhookRow(rows[0]) : null;
    } catch (error) {
      wrapDbError('updateWebhook failed', error);
    }
  }

  async deleteWebhook(id: string, projectId?: string): Promise<boolean> {
    try {
      const deleted = await db
        .delete(webhooks)
        .where(projectId ? and(eq(webhooks.id, id), eq(webhooks.projectId, projectId)) : eq(webhooks.id, id))
        .returning({ id: webhooks.id });
      return deleted.length > 0;
    } catch (error) {
      wrapDbError('deleteWebhook failed', error);
    }
  }

  async addWebhookLog(log: Omit<WebhookLog, 'id' | 'timestamp'>): Promise<WebhookLog> {
    try {
      const inserted = await db
        .insert(webhookLogs)
        .values({
          id: `whl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          projectId: log.projectId || 'whatsbot',
          webhookId: log.webhookId,
          url: log.url,
          event: log.event,
          statusCode: log.statusCode,
          latencyMs: log.latencyMs,
          payload: log.payload ?? null,
          response: log.response || '',
          timestamp: new Date().toISOString(),
        })
        .returning();
      return mapWebhookLogRow(inserted[0]);
    } catch (error) {
      wrapDbError('addWebhookLog failed', error);
    }
  }

  async getWebhookLogs(projectId = 'whatsbot'): Promise<WebhookLog[]> {
    try {
      const rows = await db
        .select()
        .from(webhookLogs)
        .orderBy(desc(webhookLogs.timestamp))
        .limit(100);
      return rows.map(mapWebhookLogRow);
    } catch (error) {
      wrapDbError('getWebhookLogs failed', error);
    }
  }

  // --- Users ---
  async getUsers(): Promise<SystemUser[]> {
    return listSystemUsers();
  }

  // --- System Settings ---
  async getSettings(): Promise<SystemSettings> {
    try {
      const rows = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.id, 'default'))
        .limit(1);
      if (rows[0]) {
        return {
          orgName: rows[0].orgName,
          timezone: rows[0].timezone,
          autoArchiveDays: rows[0].autoArchiveDays,
          keepAliveSeconds: rows[0].keepAliveSeconds,
          maxConcurrency: rows[0].maxConcurrency,
          campaignDelayMs: rows[0].campaignDelayMs,
          updatedAt: rows[0].updatedAt,
        };
      }
      const now = new Date().toISOString();
      const defaults: SystemSettings = {
        orgName: 'Matriz Corporativa - WhatsBot',
        timezone: 'America/Sao_Paulo',
        autoArchiveDays: 30,
        keepAliveSeconds: 45,
        maxConcurrency: 10,
        campaignDelayMs: 3500,
        updatedAt: now,
      };
      await db
        .insert(appSettings)
        .values({ id: 'default', ...defaults, updatedAt: now })
        .onConflictDoNothing();
      return defaults;
    } catch (error) {
      wrapDbError('getSettings failed', error);
    }
  }

  async updateSettings(updates: Partial<SystemSettings>): Promise<SystemSettings> {
    try {
      const current = await this.getSettings();
      const next: SystemSettings = {
        orgName: updates.orgName !== undefined ? updates.orgName : current.orgName,
        timezone: updates.timezone !== undefined ? updates.timezone : current.timezone,
        autoArchiveDays:
          updates.autoArchiveDays !== undefined ? Number(updates.autoArchiveDays) : current.autoArchiveDays,
        keepAliveSeconds:
          updates.keepAliveSeconds !== undefined ? Number(updates.keepAliveSeconds) : current.keepAliveSeconds,
        maxConcurrency:
          updates.maxConcurrency !== undefined ? Number(updates.maxConcurrency) : current.maxConcurrency,
        campaignDelayMs:
          updates.campaignDelayMs !== undefined ? Number(updates.campaignDelayMs) : current.campaignDelayMs,
        updatedAt: new Date().toISOString(),
      };
      await db
        .insert(appSettings)
        .values({ id: 'default', ...next, updatedAt: next.updatedAt! })
        .onConflictDoUpdate({
          target: appSettings.id,
          set: { ...next, updatedAt: next.updatedAt! },
        });
      return next;
    } catch (error) {
      wrapDbError('updateSettings failed', error);
    }
  }

  // --- API Keys ---
  async getApiKeys(): Promise<ApiKey[]> {
    try {
      const rows = await db.select().from(apiKeys).orderBy(desc(apiKeys.createdAt));
      return rows.map(mapApiKeyRow);
    } catch (error) {
      wrapDbError('getApiKeys failed', error);
    }
  }

  async createApiKey(params: {
    name: string;
    permissions: string[];
    createdByUserId?: number;
  }): Promise<{ key: string; apiKeyRecord: ApiKey }> {
    try {
      const pair = generateApiKeyPair();
      const inserted = await db
        .insert(apiKeys)
        .values({
          id: `key-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
          name: params.name,
          prefix: pair.prefix,
          keyMasked: pair.keyMasked,
          keyHash: pair.keyHash,
          createdByUserId: params.createdByUserId ?? null,
          permissions: params.permissions.length > 0 ? params.permissions : ['*'],
          createdAt: new Date().toISOString(),
        })
        .returning();
      return {
        key: pair.rawKey,
        apiKeyRecord: mapApiKeyRow(inserted[0]),
      };
    } catch (error) {
      wrapDbError('createApiKey failed', error);
    }
  }

  async verifyAndTouchApiKey(keyHash: string): Promise<ApiKey | null> {
    try {
      const rows = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.keyHash, keyHash))
        .limit(1);
      if (!rows[0]) return null;
      const now = new Date().toISOString();
      await db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, rows[0].id));
      return mapApiKeyRow({ ...rows[0], lastUsedAt: now });
    } catch (error) {
      wrapDbError('verifyAndTouchApiKey failed', error);
    }
  }

  async deleteApiKey(id: string): Promise<boolean> {
    try {
      const deleted = await db
        .delete(apiKeys)
        .where(eq(apiKeys.id, id))
        .returning({ id: apiKeys.id });
      return deleted.length > 0;
    } catch (error) {
      wrapDbError('deleteApiKey failed', error);
    }
  }

  // --- System Logs ---
  async getLogs(): Promise<SystemLogEntry[]> {
    try {
      const rows = await db
        .select()
        .from(systemLogs)
        .orderBy(desc(systemLogs.timestamp))
        .limit(200);
      return rows.map(mapSystemLogRow);
    } catch (error) {
      wrapDbError('getLogs failed', error);
    }
  }

  async addLog(
    level: 'info' | 'warn' | 'error',
    module: SystemLogEntry['module'],
    message: string,
    details?: unknown,
  ): Promise<SystemLogEntry> {
    try {
      const inserted = await db
        .insert(systemLogs)
        .values({
          id: `log-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 5)}`,
          level,
          module,
          message,
          details: details ?? null,
          timestamp: new Date().toISOString(),
        })
        .returning();
      return mapSystemLogRow(inserted[0]);
    } catch (error) {
      console.error('[CloudSQL] addLog failed:', error);
      return {
        id: `log-${Date.now().toString(36)}`,
        level,
        module,
        message,
        details,
        timestamp: new Date().toISOString(),
      };
    }
  }

  // --- Analytics ---
  async getAnalyticsSummary(projectId = 'whatsbot'): Promise<AnalyticsSummary> {
    try {
      const [allMessages, allConversations, allLeads, allContacts, allInstances, allPipelines, allUsers] =
        await Promise.all([
          db.select().from(messages).where(eq(messages.projectId, projectId)),
          this.getConversations(projectId),
          this.getLeads(projectId),
          this.getContacts(projectId),
          this.getInstances(projectId),
          this.getPipelines(projectId),
          this.getUsers(),
        ]);

      const now = new Date();
      const analyticsTimezone = 'America/Sao_Paulo';
      const dateKey = (date: Date) => {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: analyticsTimezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(date);
        const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
        return `${part('year')}-${part('month')}-${part('day')}`;
      };
      const todayKey = dateKey(now);

      const validMessages = allMessages.filter((message) => {
        const timestamp = new Date(message.timestamp);
        return !Number.isNaN(timestamp.getTime());
      });
      const totalSent = validMessages.filter(
        (message) => message.fromMe && message.status !== 'failed',
      ).length;
      const totalReceived = validMessages.filter((message) => !message.fromMe).length;
      const todaySent = validMessages.filter(
        (message) =>
          message.fromMe &&
          message.status !== 'failed' &&
          dateKey(new Date(message.timestamp)) === todayKey,
      ).length;
      const todayReceived = validMessages.filter(
        (message) => !message.fromMe && dateKey(new Date(message.timestamp)) === todayKey,
      ).length;

      const openConversations = allConversations.filter((c) => c.status === 'open').length;
      const closedConversations = allConversations.filter((c) => c.status === 'closed').length;
      const totalLeads = allLeads.length;
      const totalContacts = allContacts.length;
      const connectedInstances = allInstances.filter((i) => i.status === 'connected').length;

      const stages = allPipelines.flatMap((pipeline) => pipeline.stages);
      const convertedStageIds = stages
        .filter((stage) => /ganh|fechad|conclu/i.test(stage.title))
        .map((stage) => stage.id);
      const lostStageIds = stages
        .filter((stage) => /perdid|lost|cancelad/i.test(stage.title))
        .map((stage) => stage.id);
      const closedLeadStageIds = new Set([...convertedStageIds, ...lostStageIds]);
      const activeLeads = allLeads.filter((lead) => !closedLeadStageIds.has(lead.stageId));
      const totalPipelineValue = activeLeads.reduce((acc, lead) => acc + (lead.value || 0), 0);
      const convertedLeads = allLeads.filter((lead) =>
        convertedStageIds.includes(lead.stageId),
      ).length;

      const stageMap: Record<string, { count: number; value: number }> = {};
      stages.forEach((stage) => {
        stageMap[stage.id] = { count: 0, value: 0 };
      });
      allLeads.forEach((lead) => {
        if (stageMap[lead.stageId]) {
          stageMap[lead.stageId].count++;
          stageMap[lead.stageId].value += lead.value || 0;
        }
      });

      const leadsByStage = stages.map((stage) => ({
        stageId: stage.id,
        stageName: stage.title,
        count: stageMap[stage.id]?.count || 0,
        value: stageMap[stage.id]?.value || 0,
      }));
      const conversionRate = totalLeads > 0 ? Math.round((convertedLeads / totalLeads) * 100) : 0;

      const convById = new Map(allConversations.map((c) => [c.id, c]));
      const messagesByConv = new Map<string, typeof validMessages>();
      for (const msg of validMessages) {
        const list = messagesByConv.get(msg.conversationId) || [];
        list.push(msg);
        messagesByConv.set(msg.conversationId, list);
      }

      const agentResponseDurations = new Map<string, number[]>();
      for (const [convId, convMsgs] of messagesByConv.entries()) {
        const conv = convById.get(convId);
        if (!conv?.assignedAgentId) continue;
        const sorted = [...convMsgs].sort(
          (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
        );
        let pendingInboundAt: number | null = null;
        for (const msg of sorted) {
          const ts = new Date(msg.timestamp).getTime();
          if (!msg.fromMe) {
            if (pendingInboundAt === null) pendingInboundAt = ts;
          } else if (pendingInboundAt !== null && msg.status !== 'failed') {
            const diffMin = (ts - pendingInboundAt) / (1000 * 60);
            if (diffMin >= 0 && diffMin <= 24 * 60) {
              const arr = agentResponseDurations.get(conv.assignedAgentId) || [];
              arr.push(diffMin);
              agentResponseDurations.set(conv.assignedAgentId, arr);
            }
            pendingInboundAt = null;
          }
        }
      }

      const agentPerformance = allUsers
        .filter((user) => user.role !== 'super_admin')
        .map((user) => {
          const durations = agentResponseDurations.get(user.id) || [];
          const avgResponseMin =
            durations.length > 0
              ? Math.round((durations.reduce((s, v) => s + v, 0) / durations.length) * 10) / 10
              : null;
          return {
            agentName: user.name,
            openChats: allConversations.filter(
              (c) => c.assignedAgentId === user.id && c.status === 'open',
            ).length,
            resolvedChats: allConversations.filter(
              (c) => c.assignedAgentId === user.id && c.status === 'closed',
            ).length,
            avgResponseMin,
          };
        });

      const localDateParts = new Intl.DateTimeFormat('en-US', {
        timeZone: analyticsTimezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      const localPart = (type: string) =>
        Number(localDateParts.find((item) => item.type === type)?.value);
      const localNoonUtc = Date.UTC(
        localPart('year'),
        localPart('month') - 1,
        localPart('day'),
        12,
      );
      const dayBuckets = Array.from({ length: 7 }, (_, index) => {
        const day = new Date(localNoonUtc - (6 - index) * 24 * 60 * 60 * 1000);
        const key = dateKey(day);
        return {
          key,
          date: new Intl.DateTimeFormat('pt-BR', {
            timeZone: analyticsTimezone,
            weekday: 'short',
          })
            .format(day)
            .replace('.', ''),
          sent: 0,
          received: 0,
        };
      });
      const bucketByKey = new Map(dayBuckets.map((bucket) => [bucket.key, bucket]));
      validMessages.forEach((message) => {
        const key = dateKey(new Date(message.timestamp));
        const bucket = bucketByKey.get(key);
        if (!bucket) return;
        if (message.fromMe) {
          if (message.status !== 'failed') bucket.sent++;
        } else {
          bucket.received++;
        }
      });

      return {
        totalSent,
        totalReceived,
        openConversations,
        closedConversations,
        totalLeads,
        activeLeads: activeLeads.length,
        convertedLeads,
        totalPipelineValue,
        totalContacts,
        connectedInstances,
        todaySent,
        todayReceived,
        conversionRate,
        dailyMessages: dayBuckets.map(({ date, sent, received }) => ({
          date,
          sent,
          received,
        })),
        leadsByStage,
        agentPerformance,
      };
    } catch (error) {
      wrapDbError('getAnalyticsSummary failed', error);
    }
  }
}

export const pgRepo = new PostgresRepository();
