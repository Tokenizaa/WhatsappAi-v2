import crypto from 'crypto';
import type { ChatMessage, Conversation, MessageType, WhatsAppInstance } from '../types/index.ts';
import { buildCatalogAssistantReply } from './catalog-assistant.ts';
import { buildProjectSelectionMessage, resolveCustomerFacingAgent, resolveInboundProject } from './whatsapp/project-router.ts';
import { aiService } from './ai-service.ts';
import { pgRepo, type PostgresRepository } from '../db/repository.ts';
import { validatePublicHttpUrl } from './webhook-security.ts';
import type { EventBus } from './whatsapp/observability.ts';
import type {
  DeliveryReceiptEvent,
  InstanceStateSnapshot,
  IWhatsAppProvider,
  OutboundMessageRecordStore,
  ProviderLogEvent,
  ProviderMessagePersistence,
  WhatsAppInboundMessageEvent
} from './whatsapp/types.ts';

type MaybePromise<T> = T | Promise<T>;

function isWithinBusinessHours(hours: {
  enabled: boolean;
  start: string;
  end: string;
  workDays: number[];
  timezone?: string;
}): boolean {
  if (!hours?.enabled) return true;
  const parseMinutes = (value: string) => {
    const match = /^(\d{2}):(\d{2})$/.exec(value || '');
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour <= 23 && minute <= 59 ? hour * 60 + minute : null;
  };
  const start = parseMinutes(hours.start);
  const end = parseMinutes(hours.end);
  if (start === null || end === null || start >= end) return true;

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: hours.timezone || 'America/Sao_Paulo',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    const day = ({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as Record<string, number>)[values.weekday];
    const current = Number(values.hour) * 60 + Number(values.minute);
    return hours.workDays.includes(day) && current >= start && current < end;
  } catch {
    // Invalid time-zone configuration should not silently block customer messages.
    return true;
  }
}

export type OrchestratorRepository = {
  [K in keyof PostgresRepository]: PostgresRepository[K] extends (...args: infer A) => Promise<infer R>
    ? (...args: A) => MaybePromise<R>
    : PostgresRepository[K];
};

export interface WebhookDeliveryResult {
  webhookId: string;
  url: string;
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  response: string;
}

export class WebhookDispatcher {
  constructor(private readonly database: Pick<OrchestratorRepository, 'getWebhooks' | 'updateWebhook' | 'addWebhookLog'> = pgRepo) {}

  async dispatch(
    eventName: string,
    payload: unknown,
    targetWebhookId?: string
  ): Promise<WebhookDeliveryResult[]> {
    const payloadRecord = payload && typeof payload === 'object' ? payload as Record<string, any> : {};
    const payloadProjectId = typeof payloadRecord.projectId === 'string' ? payloadRecord.projectId : payloadRecord.contact?.projectId;
    const projectId = typeof payloadProjectId === 'string' ? payloadProjectId : 'whatsbot';
    const allWebhooks = await this.database.getWebhooks(projectId);
    const endpoints = allWebhooks.filter((wh) =>
      wh.isActive &&
      (!targetWebhookId || wh.id === targetWebhookId) &&
      (wh.events.includes('*') || wh.events.includes(eventName))
    );

    const results: WebhookDeliveryResult[] = [];
    for (const endpoint of endpoints) {
      const started = Date.now();
      let statusCode = 0;
      let responseText = '';
      let ok = false;

      try {
        const validatedUrl = await validatePublicHttpUrl(endpoint.url);
        const body = JSON.stringify({
          event: eventName,
          timestamp: new Date().toISOString(),
          data: payload
        });
        const signature = crypto
          .createHmac('sha256', endpoint.secret)
          .update(body)
          .digest('hex');

        const res = await fetch(validatedUrl.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-WhatsBot-Event': eventName,
            'X-WhatsBot-Signature': `sha256=${signature}`
          },
          body,
          signal: AbortSignal.timeout(10000)
        });

        statusCode = res.status;
        ok = res.ok;
        responseText = (await res.text().catch(() => '')).slice(0, 500);
      } catch (err) {
        statusCode = 0;
        ok = false;
        responseText = err instanceof Error ? err.message : String(err);
      }

      const latencyMs = Date.now() - started;
      await this.database.updateWebhook(endpoint.id, {
        lastDeliveryStatus: statusCode,
        lastDeliveryAt: new Date().toISOString(),
        failureCount: ok ? 0 : endpoint.failureCount + 1
      }, projectId);
      await this.database.addWebhookLog({
        projectId,
        webhookId: endpoint.id,
        url: endpoint.url,
        event: eventName,
        statusCode,
        latencyMs,
        payload,
        response: responseText
      });

      results.push({
        webhookId: endpoint.id,
        url: endpoint.url,
        ok,
        statusCode,
        latencyMs,
        response: responseText
      });
    }

    return results;
  }
}

export function createDbOutboundStore(
  database: Pick<
    OrchestratorRepository,
    | 'findConversationByTarget'
    | 'findOrCreateContactByIdentity'
    | 'createOrGetConversation'
    | 'addMessage'
    | 'updateMessageById'
    | 'updateMessageByProviderKey'
    | 'findMessageByProviderKey'
  > = pgRepo
): OutboundMessageRecordStore {
  return {
    createPendingMessage: async (input) => {
      let conv =
        (await database.findConversationByTarget(input.instanceId, input.providerJid)) ||
        (await database.findConversationByTarget(input.instanceId, input.to));

      if (!conv) {
        const displayPhone = input.to.includes('@')
          ? input.to.split('@')[0]
          : input.to.replace(/\D/g, '') || input.to;
        const contact = await database.findOrCreateContactByIdentity({
          instanceId: input.instanceId,
          chatJid: input.providerJid,
          senderPhone: input.providerJid.endsWith('@s.whatsapp.net')
            ? input.providerJid.split('@')[0]
            : undefined,
          displayPhone
        });
        conv = await database.createOrGetConversation(input.instanceId, contact);
      }

      return database.addMessage({
        id: input.id,
        conversationId: conv.id,
        instanceId: input.instanceId,
        fromMe: true,
        senderPhone: 'me',
        type: input.type,
        content: input.content,
        mediaUrl: input.mediaUrl,
        fileName: input.fileName,
        status: 'pending',
        providerJid: input.providerJid,
        interactiveData: input.interactiveData,
        productData: input.productData,
        campaignId: input.campaignId
      });
    },
    updateMessageById: (id, updates) => database.updateMessageById(id, updates),
    updateMessageByProviderKey: (params) => database.updateMessageByProviderKey(params),
    findMessageByProviderKey: (params) => database.findMessageByProviderKey(params)
  };
}

export function createDbProviderMessagePersistence(
  database: Pick<OrchestratorRepository, 'saveProviderMessage' | 'getProviderMessage'> = pgRepo
): ProviderMessagePersistence {
  return {
    saveProviderMessage: (params) => database.saveProviderMessage(params),
    getProviderMessage: (instanceId, key) => database.getProviderMessage(instanceId, key)
  };
}

export class CrmOrchestrator {
  private readonly webhookDispatcher: WebhookDispatcher;

  constructor(
    private readonly provider: IWhatsAppProvider,
    private readonly eventBus: EventBus,
    private readonly database: OrchestratorRepository = pgRepo
  ) {
    this.webhookDispatcher = new WebhookDispatcher(this.database);
    this.provider.on('instance.state', (snapshot) => void this.onInstanceState(snapshot));
    this.provider.on('message.inbound', (inbound) => void this.onInboundMessage(inbound));
    this.provider.on('message.status', (receipt) => void this.onMessageStatus(receipt));
    this.provider.on('log', (entry) => void this.onProviderLog(entry));
  }

  private async onProviderLog(entry: ProviderLogEvent): Promise<void> {
    try {
      await this.database.addLog(entry.level, 'baileys', entry.message, entry.details);
    } catch {
      // ignore background log persistence failure
    }
  }

  private async onInstanceState(snapshot: InstanceStateSnapshot): Promise<void> {
    try {
      const existing = await this.database.getInstance(snapshot.instanceId);
      if (!existing) return;

      const patch: Partial<WhatsAppInstance> = {
        status: snapshot.status,
        qrCode: snapshot.qrCode,
        qrExpiresAt: snapshot.qrExpiresAt,
        pairingCode: snapshot.pairingCode,
        pairingMethod: snapshot.pairingMethod,
        failureReason: snapshot.failureReason,
        errorCode: snapshot.errorCode,
        reconnectAttempt: snapshot.reconnectAttempt
      };
      if (snapshot.phone) patch.phone = snapshot.phone;
      if (snapshot.whatsappJid) patch.whatsappJid = snapshot.whatsappJid;
      if (snapshot.profileName) patch.profileName = snapshot.profileName;
      if (snapshot.lastConnectedAt) patch.lastConnectedAt = snapshot.lastConnectedAt;

      const updated = await this.database.updateInstance(snapshot.instanceId, patch);
      if (updated) {
        this.eventBus.broadcast('instance.updated', updated);
      }

      if (
        snapshot.status === 'connected' ||
        snapshot.status === 'disconnected' ||
        snapshot.status === 'logged_out' ||
        snapshot.status === 'error'
      ) {
        const eventName =
          snapshot.status === 'connected'
            ? 'instance.connected'
            : snapshot.status === 'disconnected' || snapshot.status === 'logged_out'
              ? 'instance.disconnected'
              : `instance.${snapshot.status}`;
        void this.webhookDispatcher.dispatch(eventName, {
          instanceId: snapshot.instanceId,
          status: snapshot.status,
          phone: snapshot.phone,
          errorCode: snapshot.errorCode,
          failureReason: snapshot.failureReason
        });
      }
    } catch (err) {
      console.error('[CrmOrchestrator] onInstanceState failed:', err);
    }
  }

  private async onMessageStatus(receipt: DeliveryReceiptEvent): Promise<void> {
    this.eventBus.broadcast('message.status_updated', receipt);
    if (receipt.status === 'sent') {
      void this.webhookDispatcher.dispatch('message.sent', receipt);
    }

    if (receipt.campaignId) {
      try {
        const updatedCamp = await this.database.recalculateCampaignStats(receipt.campaignId);
        if (updatedCamp) {
          this.eventBus.broadcast('campaign.updated', updatedCamp);
        }
      } catch (err) {
        console.error('[CrmOrchestrator] onMessageStatus campaign update failed:', err);
      }
    }
  }

  async onInboundMessage(inbound: WhatsAppInboundMessageEvent): Promise<ChatMessage | null> {
    return this.handleIncomingConversationMessage({
      instanceId: inbound.instanceId,
      providerMessageId: inbound.providerMessageId,
      chatJid: inbound.chatJid,
      senderPhone: inbound.senderPhone,
      displayPhone: inbound.displayPhone,
      pushName: inbound.pushName,
      content: inbound.content,
      type: inbound.type,
      mediaUrl: inbound.mediaUrl,
      fileName: inbound.fileName,
      timestamp: inbound.timestamp
    });
  }

  async handleIncomingConversationMessage(params: {
    instanceId: string;
    providerMessageId?: string;
    chatJid: string;
    senderPhone?: string;
    displayPhone: string;
    pushName?: string;
    content: string;
    type: MessageType;
    mediaUrl?: string;
    fileName?: string;
    timestamp?: string;
  }): Promise<ChatMessage | null> {
    const [projects, allActiveProjects, savedProjectSession] = await Promise.all([
      this.database.getProjectsForWhatsAppInstance(params.instanceId),
      this.database.getProjects(),
      this.database.getWhatsAppProjectSession(params.instanceId, params.chatJid),
    ]);
    const activeContextProjectId = savedProjectSession || await this.database.findConversationProjectByTarget(params.instanceId, params.chatJid);
    const globalMention = resolveInboundProject({ message: params.content, projects: allActiveProjects });
    if (globalMention.reason === 'ambiguous') {
      await this.database.setWhatsAppProjectSession({ instanceId: params.instanceId, senderJid: params.chatJid, projectId: null, state: 'needs_project', lastIntent: params.content });
      const clarification = 'Não consegui identificar com segurança qual projeto você deseja. ' + buildProjectSelectionMessage(globalMention.candidates);
      await this.provider.sendMessage({ instanceId: params.instanceId, to: params.chatJid, type: 'text', text: clarification }).catch(() => undefined);
      return null;
    }
    if (globalMention.reason === 'explicit_project' && !projects.some((project) => project.id === globalMention.project?.id)) {
      await this.database.setWhatsAppProjectSession({ instanceId: params.instanceId, senderJid: params.chatJid, projectId: null, state: 'needs_project', lastIntent: params.content });
      const unavailable = 'Esse projeto ainda não está habilitado nesta conexão do WhatsApp. ' + buildProjectSelectionMessage(projects);
      await this.provider.sendMessage({ instanceId: params.instanceId, to: params.chatJid, type: 'text', text: unavailable }).catch(() => undefined);
      return null;
    }
    const routing = resolveInboundProject({ message: params.content, projects, activeProjectId: activeContextProjectId });
    if (!routing.project) {
      await this.database.setWhatsAppProjectSession({ instanceId: params.instanceId, senderJid: params.chatJid, projectId: null, state: 'needs_project', lastIntent: params.content });
      const clarification = routing.reason === 'ambiguous'
        ? 'Identifiquei mais de um projeto possível.\n' + buildProjectSelectionMessage(routing.candidates)
        : buildProjectSelectionMessage(projects);
      await this.provider.sendMessage({ instanceId: params.instanceId, to: params.chatJid, type: 'text', text: clarification }).catch((error) => {
        console.error('[CrmOrchestrator] Failed to request project clarification:', error);
      });
      return null;
    }
    const projectId = routing.project.id;
    await this.database.setWhatsAppProjectSession({ instanceId: params.instanceId, senderJid: params.chatJid, projectId, state: 'active', lastIntent: params.content });
    const contact = await this.database.findOrCreateContactByIdentity({
      projectId,
      instanceId: params.instanceId,
      chatJid: params.chatJid,
      senderPhone: params.senderPhone,
      displayPhone: params.displayPhone,
      pushName: params.pushName
    });

    const existingConversation = await this.database.findConversationByTarget(
      params.instanceId,
      params.chatJid,
      projectId
    );
    const conv = await this.database.createOrGetConversation(params.instanceId, contact);
    if (!existingConversation) {
      void this.webhookDispatcher.dispatch('conversation.created', {
        instanceId: params.instanceId,
        conversationId: conv.id,
        contact
      });
    }

    const saved = await this.database.addMessage({
      conversationId: conv.id,
      instanceId: params.instanceId,
      fromMe: false,
      senderName: contact.name,
      senderPhone: params.senderPhone || params.displayPhone,
      type: params.type,
      content: params.content,
      mediaUrl: params.mediaUrl,
      fileName: params.fileName,
      status: 'delivered',
      providerMessageId: params.providerMessageId,
      providerJid: params.chatJid,
      timestamp: params.timestamp || new Date().toISOString()
    });

    this.eventBus.broadcast('message.received', { conversation: conv, message: saved });
    this.eventBus.broadcast('conversation.updated', conv);

    void this.webhookDispatcher.dispatch('message.received', {
      instanceId: params.instanceId,
      conversationId: conv.id,
      contact,
      message: saved
    });

    if (this.provider.isConnected(params.instanceId)) {
      void this.runAutomationsAndChatbot(
        params.instanceId,
        conv,
        contact.id,
        params.content,
        !existingConversation,
        projectId,
        routing.project.name,
        routing.project.description || ''
      ).catch((error) => {
        console.error('[CrmOrchestrator] Automation/chatbot execution failed:', error);
      });
    }

    return saved;
  }

  private async runAutomationsAndChatbot(
    instanceId: string,
    conv: Conversation,
    contactId: string,
    content: string,
    isNewConversation: boolean,
    projectId: string,
    projectName: string,
    projectDescription: string
  ): Promise<void> {
    const lower = content.toLowerCase();
    const automations = (await this.database.getAutomations(projectId)).filter((a) => a.isActive);

    for (const rule of automations) {
      let matched = false;
      if (rule.trigger === 'message_received') {
        matched = true;
      } else if (rule.trigger === 'keyword_matched' && rule.triggerConfig.keyword) {
        matched = lower.includes(rule.triggerConfig.keyword.toLowerCase());
      }

      if (!matched) continue;

      await this.database.updateAutomation(rule.id, {
        executionCount: rule.executionCount + 1,
        lastExecutedAt: new Date().toISOString()
      }, projectId);

      for (const action of rule.actions) {
        if (action.type === 'add_tag' && action.config.tag) {
          const contact = await this.database.getContact(contactId, projectId);
          if (contact && !contact.tags.includes(action.config.tag)) {
            await this.database.updateContact(contact.id, { tags: [...contact.tags, action.config.tag] }, projectId);
          }
        } else if (action.type === 'send_message' && action.config.message) {
          await this.provider
            .sendMessage({
              instanceId,
              to: conv.whatsappJid || conv.contactPhone,
              type: 'text',
              text: String(action.config.message)
            })
            .catch(() => undefined);
        } else if (action.type === 'trigger_webhook' && action.config.event) {
          void this.webhookDispatcher.dispatch(String(action.config.event), {
            instanceId,
            conversationId: conv.id,
            content
          });
        }
      }
    }

    const chatbot = await this.database.getChatbotConfig(projectId);
    const activeAgentAssignment = await this.database.getActiveWhatsAppAgentAssignment(projectId, conv.id);
    // A human assignment pauses automation; a project-scoped AI agent assignment does not.
    if (!chatbot.enabled || (conv.assignedAgentId && conv.assignedAgentId !== activeAgentAssignment?.agentId)) return;

    if (!isWithinBusinessHours(chatbot.businessHours)) {
      const now = new Date();
      const lastOutOfOfficeAt = conv.lastOutOfOfficeAt ? new Date(conv.lastOutOfOfficeAt).getTime() : 0;
      const alreadyNotified = Number.isFinite(lastOutOfOfficeAt) && now.getTime() - lastOutOfOfficeAt < 24 * 60 * 60 * 1000;
      if (!alreadyNotified && chatbot.outOfOfficeMessage?.trim()) {
        await this.provider.sendMessage({
          instanceId,
          to: conv.whatsappJid || conv.contactPhone,
          type: 'text',
          text: chatbot.outOfOfficeMessage.trim()
        });
        await this.database.updateConversation(conv.id, { lastOutOfOfficeAt: now.toISOString() }, projectId);
      }
      return;
    }

    if (isNewConversation && chatbot.welcomeMessage?.trim()) {
      await this.provider.sendMessage({
        instanceId,
        to: conv.whatsappJid || conv.contactPhone,
        type: 'text',
        text: chatbot.welcomeMessage.trim()
      });
    }

    const menuOption = chatbot.menuOptions.find((opt) => opt.key.trim() === content.trim());
    if (menuOption) {
      await this.provider
        .sendMessage({
          instanceId,
          to: conv.whatsappJid || conv.contactPhone,
          type: 'text',
          text: menuOption.response
        })
        .catch(() => undefined);
      return;
    }

    if (chatbot.aiEnabled) {
      const customerAgents = await this.database.getWhatsAppCustomerAgents(projectId);
      const customerAgent = resolveCustomerFacingAgent(content, customerAgents, activeAgentAssignment?.agentId);
      if (customerAgent && activeAgentAssignment?.agentId !== customerAgent.id) {
        await this.database.assignWhatsAppAgent({ projectId, conversationId: conv.id, agentId: customerAgent.id, agentName: customerAgent.name, channelRole: customerAgent.channelRole });
      }
      // Ground commercial answers in the live database catalog before calling an LLM.
      // This prevents the model from inventing prices, availability or product details.
      const products = await this.database.getProducts(projectId);
      const catalogReply = buildCatalogAssistantReply(content, products);
      if (catalogReply) {
        await this.provider.sendMessage({
          instanceId,
          to: conv.whatsappJid || conv.contactPhone,
          type: 'text',
          text: catalogReply
        }).catch(() => undefined);
        return;
      }

      const history = (await this.database.getMessages(conv.id, projectId))
        .slice(-8)
        .map((m) => ({
          role: (m.fromMe ? 'model' : 'user') as 'user' | 'model',
          content: m.content
        }));
      const agentPrompt = [
        chatbot.aiPrompt,
        'Identidade do projeto: ' + projectName + ' (' + projectId + ').',
        projectDescription ? 'Descrição do projeto: ' + projectDescription : '',
        'Você atende exclusivamente este projeto. Não use, cite ou misture marcas, produtos, preços, políticas ou dados de outros projetos.',
        customerAgent ? 'Agente responsável: ' + customerAgent.name + ' — ' + customerAgent.title + '.' : '',
        customerAgent?.instructions,
        customerAgent?.soul,
        'Use apenas informações, catálogo, políticas e histórico deste projeto. Se não souber, peça validação humana.'
      ].filter(Boolean).join('\n\n');
      const reply = await aiService.generateChatbotReply(content, history, agentPrompt);
      if (reply) {
        await this.provider
          .sendMessage({
            instanceId,
            to: conv.whatsappJid || conv.contactPhone,
            type: 'text',
            text: reply
          })
          .catch(() => undefined);
      }
    }
  }

  dispatchWebhooks(eventName: string, payload: unknown, targetWebhookId?: string) {
    return this.webhookDispatcher.dispatch(eventName, payload, targetWebhookId);
  }
}
