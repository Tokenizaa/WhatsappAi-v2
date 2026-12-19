import {
  WhatsAppInstance,
  Conversation,
  ChatMessage,
  Lead,
  Pipeline,
  Contact,
  AutomationRule,
  ChatbotConfig,
  WebhookEndpoint,
  WebhookLog,
  AnalyticsSummary,
  SystemLogEntry,
  ApiKey,
  SystemUser,
  ProductItem,
  Campaign,
  SystemSettings,
  Project
} from '../types/index.ts';
import { getFreshIdToken } from '../lib/firebase.ts';

let onAuthFailed: (() => void) | null = null;
let activeProjectId = 'whatsbot';

export function setActiveProjectId(projectId: string) {
  if (/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) activeProjectId = projectId;
}

export function setAuthHandlers(handlers: {
  onAuthFailed: () => void;
}) {
  onAuthFailed = handlers.onAuthFailed;
}

async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
  timeoutMs = 30000,
  allowRefresh = true
): Promise<T> {
  let requestUrl = url;
  let requestOptions = options;
  if (url.startsWith('/api/')) {
    if (!/[?&]projectId=/.test(requestUrl)) {
      requestUrl += `${requestUrl.includes('?') ? '&' : '?'}projectId=${encodeURIComponent(activeProjectId)}`;
    }
    if (typeof options.body === 'string') {
      try {
        const body = JSON.parse(options.body);
        if (body && typeof body === 'object' && !Array.isArray(body) && !('projectId' in body)) {
          requestOptions = { ...options, body: JSON.stringify({ ...body, projectId: activeProjectId }) };
        }
      } catch {
        // Non-JSON request bodies are passed through unchanged.
      }
    }
  }
  const token = await getFreshIdToken(false);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {})
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(requestUrl, {
      ...requestOptions,
      headers,
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (res.status === 401 && allowRefresh) {
      const refreshedToken = await getFreshIdToken(true);
      if (refreshedToken) {
        return apiFetch<T>(
          requestUrl,
          {
            ...requestOptions,
            headers: {
              ...((requestOptions.headers as Record<string, string>) || {}),
              Authorization: `Bearer ${refreshedToken}`
            }
          },
          timeoutMs,
          false
        );
      }
      onAuthFailed?.();
      throw new Error('HTTP 401: Sessão expirada. Faça login novamente.');
    }

    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: 'Request failed' }));
      throw new Error(error.error || `HTTP ${res.status}`);
    }

    if (res.status === 204) {
      return undefined as T;
    }

    return res.json();
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Tempo limite excedido. O servidor não respondeu dentro do prazo esperado.');
    }
    throw err;
  }
}

export const api = {
  setActiveProjectId,

  // --- Auth (Firebase ID Token + Cloud SQL User Sync) ---
  async getMe(): Promise<{ user: SystemUser }> {
    return apiFetch('/api/auth/me');
  },

  async getUsers(): Promise<SystemUser[]> {
    return apiFetch('/api/users');
  },

  async inviteUser(data: { name: string; email: string; role: SystemUser['role'] }): Promise<{ user: SystemUser }> {
    return apiFetch('/api/auth/users/invite', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateUser(id: string, data: Partial<SystemUser>): Promise<SystemUser> {
    return apiFetch(`/api/auth/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteUser(id: string): Promise<void> {
    return apiFetch(`/api/auth/users/${id}`, {
      method: 'DELETE'
    });
  },

  // --- Instances (Baileys) ---
  async getInstances(projectId = 'whatsbot'): Promise<WhatsAppInstance[]> {
    return apiFetch(`/api/instances?projectId=${encodeURIComponent(projectId)}`);
  },

  async getInstanceStatus(id: string): Promise<WhatsAppInstance> {
    return apiFetch(`/api/instances/${id}/status`);
  },

  async createInstance(params: {
    name: string;
    projectId?: string;
    phone?: string;
  }): Promise<WhatsAppInstance> {
    return apiFetch('/api/instances', {
      method: 'POST',
      body: JSON.stringify(params)
    });
  },

  async connectInstance(
    id: string,
    forceQr = false
  ): Promise<{ instanceId: string; status: string; attemptId: number }> {
    return apiFetch(`/api/instances/${id}/connect`, {
      method: 'POST',
      body: JSON.stringify({ forceQr })
    });
  },

  async requestPairingCode(
    id: string,
    phoneNumber: string
  ): Promise<{ instanceId: string; pairingCode: string; status: string; attemptId: number }> {
    return apiFetch(`/api/instances/${id}/pairing-code`, {
      method: 'POST',
      body: JSON.stringify({ phoneNumber })
    });
  },

  async disconnectInstance(id: string): Promise<void> {
    return apiFetch(`/api/instances/${id}/disconnect`, { method: 'POST' });
  },

  async restartInstance(id: string): Promise<void> {
    return apiFetch(`/api/instances/${id}/restart`, { method: 'POST' });
  },

  async deleteInstance(id: string): Promise<void> {
    return apiFetch(`/api/instances/${id}`, { method: 'DELETE' });
  },

  // --- Messages (Baileys) ---
  async sendMessage(params: {
    conversationId: string;
    instanceId: string;
    to: string;
    text: string;
    type?: string;
    mediaUrl?: string;
    fileName?: string;
  }): Promise<ChatMessage> {
    return apiFetch('/api/messages/send', {
      method: 'POST',
      body: JSON.stringify(params)
    });
  },

  async sendProduct(params: {
    conversationId: string;
    instanceId: string;
    to: string;
    productId: string;
  }): Promise<ChatMessage> {
    return apiFetch('/api/messages/send-product', {
      method: 'POST',
      body: JSON.stringify(params)
    });
  },

  async sendInteractive(params: {
    conversationId: string;
    instanceId: string;
    to: string;
    interactiveData: ChatMessage['interactiveData'];
  }): Promise<ChatMessage> {
    return apiFetch('/api/messages/send-interactive', {
      method: 'POST',
      body: JSON.stringify(params)
    });
  },

  async simulateIncoming(params: {
    instanceId: string;
    from: string;
    name: string;
    content: string;
    type?: string;
    mediaUrl?: string;
  }): Promise<ChatMessage> {
    return apiFetch('/api/messages/simulate-incoming', {
      method: 'POST',
      body: JSON.stringify(params)
    });
  },

  async getMessages(conversationId: string, projectId = 'whatsbot'): Promise<ChatMessage[]> {
    return apiFetch(`/api/messages/${conversationId}?projectId=${encodeURIComponent(projectId)}`);
  },

  async markConversationRead(id: string): Promise<void> {
    return apiFetch(`/api/conversations/${id}/read`, { method: 'POST' });
  },

  async assignConversation(id: string, agentId: string, agentName: string): Promise<Conversation> {
    return apiFetch(`/api/conversations/${id}/assign`, {
      method: 'POST',
      body: JSON.stringify({ agentId, agentName })
    });
  },

  async toggleConversationFavorite(id: string): Promise<Conversation> {
    return apiFetch(`/api/conversations/${id}/favorite`, { method: 'POST' });
  },

  async closeConversation(id: string): Promise<Conversation> {
    return apiFetch(`/api/conversations/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status: 'closed' })
    });
  },

  // --- Conversations ---
  async getConversations(projectId = 'whatsbot'): Promise<Conversation[]> {
    return apiFetch(`/api/conversations?projectId=${encodeURIComponent(projectId)}`);
  },

  // --- Catalog ---
  async getProducts(projectId = 'whatsbot'): Promise<ProductItem[]> {
    return apiFetch(`/api/catalog?projectId=${encodeURIComponent(projectId)}`);
  },

  async createProduct(data: Partial<ProductItem>): Promise<ProductItem> {
    return apiFetch('/api/catalog', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateProduct(id: string, data: Partial<ProductItem>): Promise<ProductItem> {
    return apiFetch(`/api/catalog/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteProduct(id: string): Promise<void> {
    return apiFetch(`/api/catalog/${id}`, { method: 'DELETE' });
  },

  // --- Campaigns (Baileys) ---
  async getCampaigns(projectId = 'whatsbot'): Promise<Campaign[]> {
    return apiFetch(`/api/campaigns?projectId=${encodeURIComponent(projectId)}`);
  },

  async createCampaign(data: Partial<Campaign>): Promise<Campaign> {
    return apiFetch('/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async startCampaign(id: string): Promise<any> {
    return apiFetch(`/api/campaigns/${id}/start`, { method: 'POST' });
  },

  async cancelCampaign(id: string): Promise<any> {
    return apiFetch(`/api/campaigns/${id}/cancel`, { method: 'POST' });
  },

  async getProjects(): Promise<Project[]> { return apiFetch('/api/projects'); },
  async createProject(data: { name: string; description?: string }): Promise<Project> {
    return apiFetch('/api/projects', { method: 'POST', body: JSON.stringify(data) });
  },

  // --- CRM Leads ---
  async getLeads(projectId = 'whatsbot'): Promise<Lead[]> {
    return apiFetch(`/api/leads?projectId=${encodeURIComponent(projectId)}`);
  },

  async createLead(lead: Partial<Lead>): Promise<Lead> {
    return apiFetch('/api/leads', {
      method: 'POST',
      body: JSON.stringify(lead)
    });
  },

  async updateLead(id: string, lead: Partial<Lead>): Promise<Lead> {
    return apiFetch(`/api/leads/${id}`, {
      method: 'PUT',
      body: JSON.stringify(lead)
    });
  },

  async moveLead(id: string, stageId: string): Promise<Lead> {
    return apiFetch(`/api/leads/${id}/move`, {
      method: 'POST',
      body: JSON.stringify({ stageId })
    });
  },

  async deleteLead(id: string): Promise<void> {
    return apiFetch(`/api/leads/${id}`, { method: 'DELETE' });
  },

  async getPipelines(projectId = 'whatsbot'): Promise<Pipeline[]> {
    return apiFetch(`/api/pipelines?projectId=${encodeURIComponent(projectId)}`);
  },

  // --- Contacts ---
  async getContacts(projectId = 'whatsbot'): Promise<Contact[]> {
    return apiFetch(`/api/contacts?projectId=${encodeURIComponent(projectId)}`);
  },

  async createContact(contact: Partial<Contact>): Promise<Contact> {
    return apiFetch('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(contact)
    });
  },

  async updateContact(id: string, contact: Partial<Contact>): Promise<Contact> {
    return apiFetch(`/api/contacts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(contact)
    });
  },

  async deleteContact(id: string): Promise<void> {
    return apiFetch(`/api/contacts/${id}`, { method: 'DELETE' });
  },

  async importContacts(contacts: Partial<Contact>[]): Promise<any> {
    return apiFetch('/api/contacts/import', {
      method: 'POST',
      body: JSON.stringify({ contacts })
    });
  },

  // --- Automations ---
  async getAutomations(projectId = 'whatsbot'): Promise<AutomationRule[]> {
    return apiFetch(`/api/automations?projectId=${encodeURIComponent(projectId)}`);
  },

  async createAutomation(rule: Partial<AutomationRule>): Promise<AutomationRule> {
    return apiFetch('/api/automations', {
      method: 'POST',
      body: JSON.stringify(rule)
    });
  },

  async updateAutomation(id: string, rule: Partial<AutomationRule>): Promise<AutomationRule> {
    return apiFetch(`/api/automations/${id}`, {
      method: 'PUT',
      body: JSON.stringify(rule)
    });
  },

  async deleteAutomation(id: string): Promise<void> {
    return apiFetch(`/api/automations/${id}`, { method: 'DELETE' });
  },

  // --- Chatbot & AI ---
  async getChatbot(projectId = 'whatsbot'): Promise<ChatbotConfig> {
    return apiFetch(`/api/chatbot?projectId=${encodeURIComponent(projectId)}`);
  },

  async updateChatbot(config: Partial<ChatbotConfig>, projectId = 'whatsbot'): Promise<ChatbotConfig> {
    return apiFetch(`/api/chatbot?projectId=${encodeURIComponent(projectId)}`, {
      method: 'PUT',
      body: JSON.stringify({ ...config, projectId })
    });
  },

  async getAllInstances(): Promise<WhatsAppInstance[]> {
    return apiFetch('/api/instances/all');
  },

  async getWhatsAppProjectChannels(instanceId: string): Promise<Array<{ projectId: string; enabled: boolean; isDefault: boolean; routingAliases: string[]; routingKeywords: string[]; routingPriority: number }>> {
    return apiFetch(`/api/instances/${encodeURIComponent(instanceId)}/projects`);
  },

  async updateWhatsAppProjectChannel(instanceId: string, data: { projectId: string; enabled: boolean; isDefault?: boolean; routingAliases?: string[]; routingKeywords?: string[]; routingPriority?: number }): Promise<any> {
    return apiFetch(`/api/instances/${encodeURIComponent(instanceId)}/projects`, { method: 'PUT', body: JSON.stringify(data) });
  },
  async getWhatsAppCustomerAgents(projectId = 'whatsbot'): Promise<Array<{ id: string; agentId: string; name: string; title: string; channelRole: 'frontdesk' | 'sales' | 'support' | 'specialist'; enabled: boolean; intentKeywords: string[]; priority: number }>> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/customer-agents`);
  },

  async updateWhatsAppCustomerAgent(projectId: string, agentId: string, data: { enabled?: boolean; channelRole?: string; intentKeywords?: string[]; priority?: number }): Promise<any> {
    return apiFetch(`/api/projects/${encodeURIComponent(projectId)}/customer-agents/${encodeURIComponent(agentId)}`, { method: 'PUT', body: JSON.stringify(data) });
  },
  async getAiCopilotSuggestion(message: string, prompt?: string): Promise<string> {
    const data = await apiFetch<{ suggestion: string }>('/api/ai/suggest', {
      method: 'POST',
      body: JSON.stringify({ message, prompt })
    });
    return data.suggestion;
  },

  async getAgents(): Promise<any[]> { return apiFetch('/api/agents'); },
  async getAgentDetail(id: string): Promise<any> { return apiFetch(`/api/agents/${id}/detail`); },
  async createAgent(data: any): Promise<any> { return apiFetch('/api/agents', { method: 'POST', body: JSON.stringify(data) }); },
  async updateAgent(id: string, data: any): Promise<any> { return apiFetch(`/api/agents/${id}`, { method: 'PUT', body: JSON.stringify(data) }); },
  async updateAgentDocument(id: string, docType: string, content: string): Promise<any> {
    return apiFetch(`/api/agents/${id}/documents/${encodeURIComponent(docType)}`, { method: 'PUT', body: JSON.stringify({ content }) });
  },
  async getAgentMemory(id: string, q?: string): Promise<any[]> {
    const qs = q ? `?q=${encodeURIComponent(q)}` : '';
    return apiFetch(`/api/agents/${id}/memory${qs}`);
  },
  async createAgentMemory(id: string, data: { memory_type?: string; title: string; content: string; tags?: string[]; importance?: number; taskId?: string }): Promise<any> {
    return apiFetch(`/api/agents/${id}/memory`, { method: 'POST', body: JSON.stringify(data) });
  },
  async deleteAgentMemory(id: string, memId: string): Promise<any> {
    return apiFetch(`/api/agents/${id}/memory/${memId}`, { method: 'DELETE' });
  },
  async getAgentSkills(): Promise<any[]> { return apiFetch('/api/agent-skills'); },
  async createAgentSkill(data: any): Promise<any> { return apiFetch('/api/agent-skills', { method: 'POST', body: JSON.stringify(data) }); },
  async updateAgentSkill(id: string, data: any): Promise<any> { return apiFetch(`/api/agent-skills/${id}`, { method: 'PUT', body: JSON.stringify(data) }); },
  async bindAgentSkill(agentId: string, skillId: string): Promise<any> {
    return apiFetch(`/api/agents/${agentId}/skills/${skillId}`, { method: 'POST' });
  },
  async unbindAgentSkill(agentId: string, skillId: string): Promise<any> {
    return apiFetch(`/api/agents/${agentId}/skills/${skillId}`, { method: 'DELETE' });
  },
  async seedAgentDocs(): Promise<any> { return apiFetch('/api/agent-docs/seed', { method: 'POST' }); },
  async getAgentTasks(): Promise<any[]> { return apiFetch('/api/agent-tasks'); },
  async getAgentTaskTree(id: string): Promise<any> { return apiFetch(`/api/agent-tasks/${id}/tree`); },
  async createAgentTask(data: any): Promise<any> { return apiFetch('/api/agent-tasks', { method: 'POST', body: JSON.stringify(data) }, 180000); },
  async executeAgentTask(id: string, cascade = true): Promise<any> {
    return apiFetch(`/api/agent-tasks/${id}/execute`, { method: 'POST', body: JSON.stringify({ cascade }) }, 180000);
  },
  async wakeAgentTask(id: string): Promise<any> { return apiFetch(`/api/agent-tasks/${id}/wake`, { method: 'POST' }); },
  async addAgentTaskComment(id: string, body: string, commentType = 'comment'): Promise<any> {
    return apiFetch(`/api/agent-tasks/${id}/comments`, { method: 'POST', body: JSON.stringify({ body, commentType }) });
  },
  async addAgentTaskDependency(id: string, dependsOnTaskId: string): Promise<any> {
    return apiFetch(`/api/agent-tasks/${id}/dependencies`, { method: 'POST', body: JSON.stringify({ dependsOnTaskId }) });
  },
  async escalateAgentTask(id: string, reason: string): Promise<any> {
    return apiFetch(`/api/agent-tasks/${id}/escalate`, { method: 'POST', body: JSON.stringify({ reason }) });
  },
  async getAgentRuns(): Promise<any[]> { return apiFetch('/api/agent-runs'); },
  async planAgentTask(id: string, cascade = true): Promise<any> {
    return apiFetch(`/api/agent-tasks/${id}/plan`, { method: 'POST', body: JSON.stringify({ cascade }) }, 180000);
  },
  async reviewAgentTask(id: string, decision: string, note = ''): Promise<any> {
    return apiFetch(`/api/agent-tasks/${id}/review`, { method: 'POST', body: JSON.stringify({ decision, note }) });
  },
  async getAgentApprovals(): Promise<any[]> { return apiFetch('/api/agent-approvals'); },
  async decideAgentApproval(id: string, decision: string, note = ''): Promise<any> {
    return apiFetch(`/api/agent-approvals/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision, note }) }, 180000);
  },
  async runAgentHeartbeat(): Promise<any> { return apiFetch('/api/agent-heartbeat/run', { method: 'POST' }, 180000); },
  async getAgentTelemetry(): Promise<any> { return apiFetch('/api/agent-telemetry/summary'); },
  async getAgentActivity(): Promise<any[]> { return apiFetch('/api/agent-activity'); },
  // --- Webhooks ---
  async getWebhooks(projectId = 'whatsbot'): Promise<WebhookEndpoint[]> {
    return apiFetch(`/api/webhooks?projectId=${encodeURIComponent(projectId)}`);
  },

  async createWebhook(data: Partial<WebhookEndpoint>): Promise<WebhookEndpoint> {
    return apiFetch('/api/webhooks', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async deleteWebhook(id: string): Promise<void> {
    return apiFetch(`/api/webhooks/${id}`, { method: 'DELETE' });
  },

  async testWebhook(id: string): Promise<any> {
    return apiFetch(`/api/webhooks/${id}/test`, { method: 'POST' });
  },

  async getWebhookLogs(projectId = 'whatsbot'): Promise<WebhookLog[]> {
    return apiFetch(`/api/webhooks/logs?projectId=${encodeURIComponent(projectId)}`);
  },

  // --- Analytics & Logs ---
  async getAnalytics(projectId = 'whatsbot'): Promise<AnalyticsSummary> {
    return apiFetch(`/api/analytics?projectId=${encodeURIComponent(projectId)}`);
  },

  async getLogs(): Promise<SystemLogEntry[]> {
    return apiFetch('/api/logs');
  },

  async getSettings(): Promise<SystemSettings> {
    return apiFetch('/api/settings');
  },

  async updateSettings(updates: Partial<SystemSettings>): Promise<SystemSettings> {
    return apiFetch('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(updates)
    });
  },

  async getApiKeys(): Promise<ApiKey[]> {
    return apiFetch('/api/apikeys');
  },

  async createApiKey(name: string, permissions: string[]): Promise<{ key: string; apiKeyRecord: ApiKey }> {
    return apiFetch('/api/apikeys', {
      method: 'POST',
      body: JSON.stringify({ name, permissions })
    });
  },

  async deleteApiKey(id: string): Promise<void> {
    return apiFetch(`/api/apikeys/${id}`, { method: 'DELETE' });
  },

  // --- Database Administration Center ---
  async getDbAdminOverview(): Promise<any> {
    return apiFetch('/api/admin/db/overview');
  },
  async runDbDiagnostics(): Promise<any> {
    return apiFetch('/api/admin/db/diagnostics/run', { method: 'POST' }, 60000);
  },
  async getDbMigrations(): Promise<any> {
    return apiFetch('/api/admin/db/migrations');
  },
  async generateDbMigrationPlan(selectedMigrationNames: string[]): Promise<any> {
    return apiFetch('/api/admin/db/migrations/plan', {
      method: 'POST',
      body: JSON.stringify({ selectedMigrationNames }),
    });
  },
  async applyDbMigrations(payload: {
    selectedMigrationNames: string[];
    backupConfirmed: boolean;
    backupRef?: string;
    confirmProduction?: boolean;
    confirmDestructive?: boolean;
  }): Promise<any> {
    return apiFetch('/api/admin/db/migrations/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }, 120000);
  },
  async getDbPermissions(audit = false): Promise<any> {
    return apiFetch(`/api/admin/db/permissions${audit ? '?audit=1' : ''}`);
  },
  async getDbExplorerSchema(): Promise<any> {
    return apiFetch('/api/admin/db/explorer/schema');
  },
  async inspectDbTable(tableName: string): Promise<any> {
    return apiFetch(`/api/admin/db/explorer/tables/${encodeURIComponent(tableName)}`);
  },
  async executeDbReadOnlyQuery(sql: string, maxRows = 100): Promise<any> {
    return apiFetch('/api/admin/db/explorer/query', {
      method: 'POST',
      body: JSON.stringify({ sql, maxRows }),
    });
  },
  async exportDbQueryCsv(sql: string): Promise<string> {
    const token = await getFreshIdToken(false);
    const res = await fetch('/api/admin/db/explorer/export', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ sql }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Erro HTTP ${res.status} ao exportar CSV.`);
    }
    return res.text();
  },
  async getDbBackups(): Promise<any> {
    return apiFetch('/api/admin/db/backups');
  },
  async recordDbBackup(payload: {
    backupRef: string;
    backupType: 'automated' | 'manual' | 'pitr';
    relatedMigration?: string;
    recoveryStrategy?: string;
    notes?: string;
    backupTimestamp?: string;
  }): Promise<any> {
    return apiFetch('/api/admin/db/backups', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async getDbMonitoring(): Promise<any> {
    return apiFetch('/api/admin/db/monitoring');
  },
  async getDbAuditLogs(limit = 100, status?: string): Promise<any[]> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (status) qs.set('status', status);
    return apiFetch(`/api/admin/db/audit?${qs.toString()}`);
  }
};
