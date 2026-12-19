import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  char,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  AutomationRule,
  ChatMessage,
  ChatbotConfig,
  PipelineStage,
} from '../types/index.ts';

export const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (table) => ({
  statusCheck: check('projects_status_check', sql`${table.status} IN ('active', 'archived')`),
}));

export const whatsappProjectChannels = pgTable('whatsapp_project_channels', {
  id: text('id').primaryKey(),
  instanceId: text('instance_id').notNull(),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(true),
  isDefault: boolean('is_default').notNull().default(false),
  routingAliases: jsonb('routing_aliases').$type<string[]>().notNull().default([]),
  routingKeywords: jsonb('routing_keywords').$type<string[]>().notNull().default([]),
  routingPriority: integer('routing_priority').notNull().default(100),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  instanceProjectUnique: uniqueIndex('whatsapp_project_channels_instance_project_uidx').on(table.instanceId, table.projectId),
  instanceEnabledIdx: index('whatsapp_project_channels_instance_enabled_idx').on(table.instanceId, table.enabled, table.routingPriority),
  projectEnabledIdx: index('whatsapp_project_channels_project_enabled_idx').on(table.projectId, table.enabled),
}));
export const whatsappProjectSessions = pgTable('whatsapp_project_sessions', {
  id: serial('id').primaryKey(),
  instanceId: text('instance_id').notNull(),
  senderJid: text('sender_jid').notNull(),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  state: text('state').notNull().default('needs_project'),
  lastIntent: text('last_intent').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  senderSessionUnique: uniqueIndex('whatsapp_project_sessions_instance_sender_uidx').on(table.instanceId, table.senderJid),
  projectStateIdx: index('whatsapp_project_sessions_project_state_idx').on(table.projectId, table.state),
}));
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull().default('Usuário'),
  role: text('role').notNull().default('agent'),
  status: text('status').notNull().default('active'),
  avatar: text('avatar'),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const instances = pgTable('instances', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  provider: text('provider').notNull().default('baileys'),
  phone: text('phone'),
  whatsappJid: text('whatsapp_jid'),
  status: text('status').notNull().default('disconnected'),
  qrCode: text('qr_code'),
  qrExpiresAt: text('qr_expires_at'),
  pairingCode: text('pairing_code'),
  pairingMethod: text('pairing_method'),
  profileName: text('profile_name'),
  profilePicUrl: text('profile_pic_url'),
  batteryLevel: integer('battery_level'),
  uptimeSeconds: integer('uptime_seconds').notNull().default(0),
  messagesSent: integer('messages_sent').notNull().default(0),
  messagesReceived: integer('messages_received').notNull().default(0),
  lastConnectedAt: text('last_connected_at'),
  failureReason: text('failure_reason'),
  errorCode: text('error_code'),
  reconnectAttempt: integer('reconnect_attempt').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const contacts = pgTable('contacts', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  whatsappJid: text('whatsapp_jid'),
  email: text('email'),
  company: text('company'),
  avatar: text('avatar'),
  tags: jsonb('tags').$type<string[]>().notNull(),
  notes: text('notes'),
  source: text('source').notNull().default('Manual'),
  assignedAgentId: text('assigned_agent_id'),
  optInStatus: text('opt_in_status').notNull().default('PENDING'),
  optInDate: text('opt_in_date'),
  optInSource: text('opt_in_source'),
  createdAt: text('created_at').notNull(),
  lastInteractionAt: text('last_interaction_at').notNull(),
});

export const conversations = pgTable('conversations', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  instanceId: text('instance_id').notNull(),
  contactId: text('contact_id').notNull(),
  contactName: text('contact_name').notNull(),
  contactPhone: text('contact_phone').notNull(),
  whatsappJid: text('whatsapp_jid'),
  lastOutOfOfficeAt: text('last_out_of_office_at'),
  contactAvatar: text('contact_avatar'),
  lastMessage: text('last_message'),
  lastMessageTimestamp: text('last_message_timestamp'),
  unreadCount: integer('unread_count').notNull().default(0),
  status: text('status').notNull().default('open'),
  assignedAgentId: text('assigned_agent_id'),
  assignedAgentName: text('assigned_agent_name'),
  isFavorite: boolean('is_favorite').notNull().default(false),
  isArchived: boolean('is_archived').notNull().default(false),
  tags: jsonb('tags').$type<string[]>().notNull(),
  lastCustomerMessageAt: text('last_customer_message_at'),
  windowExpiresAt: text('window_expires_at'),
  isWindowOpen: boolean('is_window_open').notNull().default(true),
});

export const messages = pgTable('messages', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  conversationId: text('conversation_id').notNull(),
  instanceId: text('instance_id').notNull(),
  fromMe: boolean('from_me').notNull().default(false),
  senderName: text('sender_name'),
  senderPhone: text('sender_phone').notNull(),
  type: text('type').notNull().default('text'),
  content: text('content').notNull(),
  mediaUrl: text('media_url'),
  fileName: text('file_name'),
  fileSize: text('file_size'),
  status: text('status').notNull().default('pending'),
  providerMessageId: text('provider_message_id'),
  providerJid: text('provider_jid'),
  deliveryError: text('delivery_error'),
  campaignId: text('campaign_id'),
  deliveredAt: text('delivered_at'),
  readAt: text('read_at'),
  timestamp: text('timestamp').notNull(),
  quotedMessageId: text('quoted_message_id'),
  interactiveData: jsonb('interactive_data').$type<ChatMessage['interactiveData'] | null>(),
  productData: jsonb('product_data').$type<ChatMessage['productData'] | null>(),
});

export const pipelines = pgTable('pipelines', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  stages: jsonb('stages').$type<PipelineStage[]>().notNull(),
});

export const leads = pgTable('leads', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  contactId: text('contact_id').notNull(),
  contactName: text('contact_name').notNull(),
  contactPhone: text('contact_phone').notNull(),
  contactEmail: text('contact_email'),
  company: text('company'),
  stageId: text('stage_id').notNull(),
  pipelineId: text('pipeline_id').notNull(),
  value: doublePrecision('value').notNull().default(0),
  priority: text('priority').notNull().default('medium'),
  assignedAgentId: text('assigned_agent_id').notNull().default(''),
  assignedAgentName: text('assigned_agent_name').notNull().default(''),
  returnDate: text('return_date'),
  tags: jsonb('tags').$type<string[]>().notNull(),
  notes: text('notes'),
  productId: text('product_id'),
  productName: text('product_name'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  lastInteractionAt: text('last_interaction_at').notNull(),
});

export const automations = pgTable('automations', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  trigger: text('trigger').notNull(),
  triggerConfig: jsonb('trigger_config').$type<AutomationRule['triggerConfig']>().notNull(),
  condition: jsonb('condition').$type<AutomationRule['condition'] | null>(),
  actions: jsonb('actions').$type<AutomationRule['actions']>().notNull(),
  executionCount: integer('execution_count').notNull().default(0),
  lastExecutedAt: text('last_executed_at'),
});

export const chatbotConfigs = pgTable('chatbot_configs', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  config: jsonb('config').$type<ChatbotConfig>().notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const webhooks = pgTable('webhooks', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  url: text('url').notNull(),
  description: text('description').notNull().default(''),
  events: jsonb('events').$type<string[]>().notNull(),
  secret: text('secret').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: text('created_at').notNull(),
  lastDeliveryStatus: integer('last_delivery_status'),
  lastDeliveryAt: text('last_delivery_at'),
  failureCount: integer('failure_count').notNull().default(0),
});

export const webhookLogs = pgTable('webhook_logs', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  webhookId: text('webhook_id').notNull(),
  url: text('url').notNull(),
  event: text('event').notNull(),
  statusCode: integer('status_code').notNull(),
  latencyMs: integer('latency_ms').notNull(),
  payload: jsonb('payload').$type<unknown>(),
  response: text('response').notNull().default(''),
  timestamp: text('timestamp').notNull(),
});

export const apiKeys = pgTable('api_keys', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  prefix: text('prefix').notNull(),
  keyMasked: text('key_masked').notNull(),
  keyHash: text('key_hash'),
  createdByUserId: integer('created_by_user_id'),
  permissions: jsonb('permissions').$type<string[]>().notNull(),
  createdAt: text('created_at').notNull(),
  lastUsedAt: text('last_used_at'),
});

export const systemLogs = pgTable('system_logs', {
  id: text('id').primaryKey(),
  level: text('level').notNull(),
  module: text('module').notNull(),
  message: text('message').notNull(),
  details: jsonb('details').$type<unknown>(),
  timestamp: text('timestamp').notNull(),
});

export const products = pgTable('products', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  price: doublePrecision('price').notNull(),
  currency: text('currency').notNull().default('BRL'),
  description: text('description').notNull().default(''),
  imageUrl: text('image_url').notNull().default(''),
  sku: text('sku').notNull(),
  inStock: boolean('in_stock').notNull().default(true),
  category: text('category').notNull().default('Geral'),
  retailerId: text('retailer_id').notNull(),
});

export const campaigns = pgTable('campaigns', {
  projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  message: text('message').notNull(),
  instanceId: text('instance_id').notNull(),
  status: text('status').notNull().default('scheduled'),
  audienceCount: integer('audience_count').notNull().default(0),
  sentCount: integer('sent_count').notNull().default(0),
  deliveredCount: integer('delivered_count').notNull().default(0),
  readCount: integer('read_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  targetTags: jsonb('target_tags').$type<string[]>().notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at'),
});

export const waProviderMessages = pgTable(
  'wa_provider_messages',
  {
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    id: serial('id').primaryKey(),
    instanceId: text('instance_id').notNull(),
    providerMessageId: text('provider_message_id').notNull(),
    remoteJid: text('remote_jid').notNull(),
    fromMe: boolean('from_me').notNull().default(false),
    rawMessageJson: text('raw_message_json').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('wa_provider_messages_unique_idx').on(
      table.instanceId,
      table.providerMessageId,
      table.remoteJid,
    ),
  ],
);

export const waAuthStates = pgTable(
  'wa_auth_states',
  {
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),

    id: serial('id').primaryKey(),
    instanceId: text('instance_id').notNull(),
    entryKey: text('entry_key').notNull(),
    valueJson: text('value_json').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('wa_auth_states_instance_entry_idx').on(
      table.instanceId,
      table.entryKey,
    ),
  ],
);

export const waMediaFiles = pgTable('wa_media_files', {
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
  id: text('id').primaryKey(),
  instanceId: text('instance_id').notNull(),
  messageId: text('message_id'),
  mimeType: text('mime_type').notNull(),
  fileName: text('file_name'),
  sizeBytes: integer('size_bytes').notNull(),
  dataBase64: text('data_base64').notNull(),
  createdAt: text('created_at').notNull(),
});

export const appSettings = pgTable('app_settings', {
  id: text('id').primaryKey(),
  orgName: text('org_name').notNull().default('Matriz Corporativa - WhatsBot'),
  timezone: text('timezone').notNull().default('America/Sao_Paulo'),
  autoArchiveDays: integer('auto_archive_days').notNull().default(30),
  keepAliveSeconds: integer('keep_alive_seconds').notNull().default(45),
  maxConcurrency: integer('max_concurrency').notNull().default(10),
  campaignDelayMs: integer('campaign_delay_ms').notNull().default(3500),
  updatedAt: text('updated_at').notNull(),
});

export const whatsbotAgents = pgTable(
  'whatsbot_agents',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    name: text('name').notNull(),
    title: text('title').notNull(),
    role: text('role').notNull(),
    department: text('department').notNull(),
    reportsTo: text('reports_to').references((): AnyPgColumn => whatsbotAgents.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('active'),
    adapter: text('adapter').notNull().default('gemini_api'),
    model: text('model').notNull().default('gemini-2.5-flash'),
    instructions: text('instructions').notNull().default(''),
    soul: text('soul').notNull().default(''),
    capabilities: text('capabilities').notNull().default(''),
    adapterConfig: jsonb('adapter_config').$type<Record<string, unknown>>().notNull().default({}),
    runtimeConfig: jsonb('runtime_config')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({
        heartbeat: {
          enabled: false,
          intervalSec: 0,
          wakeOnAssignment: true,
          wakeOnDemand: true,
        },
      }),
    heartbeatEnabled: boolean('heartbeat_enabled').notNull().default(false),
    heartbeatIntervalSec: integer('heartbeat_interval_sec').notNull().default(0),
    wakeOnAssignment: boolean('wake_on_assignment').notNull().default(true),
    wakeOnDemand: boolean('wake_on_demand').notNull().default(true),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
    monthlyBudgetUsd: numeric('monthly_budget_usd', { precision: 10, scale: 2 })
      .notNull()
      .default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('whatsbot_agents_project_idx').on(table.projectId),
    check('whatsbot_agents_role_check', sql`${table.role} IN ('executive', 'manager', 'specialist')`),
    check('whatsbot_agents_status_check', sql`${table.status} IN ('active', 'paused', 'archived')`),
    check('whatsbot_agents_heartbeat_interval_check', sql`${table.heartbeatIntervalSec} >= 0`),
    check('whatsbot_agents_budget_check', sql`${table.monthlyBudgetUsd} >= 0`),
  ],
);

export const whatsappProjectAgents = pgTable('whatsapp_project_agents', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  agentId: text('agent_id').notNull(),
  channelRole: text('channel_role').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  intentKeywords: jsonb('intent_keywords').$type<string[]>().notNull().default([]),
  priority: integer('priority').notNull().default(100),
}, (table) => ({
  projectAgentUnique: uniqueIndex('whatsapp_project_agents_project_agent_uidx').on(table.projectId, table.agentId),
  projectRoleIdx: index('whatsapp_project_agents_project_role_idx').on(table.projectId, table.channelRole, table.enabled),
}));

export const whatsappAgentAssignments = pgTable('whatsapp_agent_assignments', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  conversationId: text('conversation_id').notNull(),
  agentId: text('agent_id').notNull(),
  channelRole: text('channel_role').notNull(),
  status: text('status').notNull().default('active'),
  assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  assignedBy: text('assigned_by').notNull().default('router'),
}, (table) => ({
  conversationIdx: index('whatsapp_agent_assignments_conversation_idx').on(table.projectId, table.conversationId, table.status),
}));
export const whatsbotAgentTasks = pgTable(
  'whatsbot_agent_tasks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('todo'),
    priority: text('priority').notNull().default('medium'),
    agentId: text('agent_id').references(() => whatsbotAgents.id, { onDelete: 'set null' }),
    createdByAgentId: text('created_by_agent_id').references(() => whatsbotAgents.id, {
      onDelete: 'set null',
    }),
    parentTaskId: text('parent_task_id').references((): AnyPgColumn => whatsbotAgentTasks.id, {
      onDelete: 'set null',
    }),
    missionId: text('mission_id'),
    delegationDepth: integer('delegation_depth').notNull().default(0),
    progressPct: integer('progress_pct').notNull().default(0),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }),
    escalatedToAgentId: text('escalated_to_agent_id').references(() => whatsbotAgents.id, {
      onDelete: 'set null',
    }),
    escalationLevel: text('escalation_level').notNull().default('none'),
    reviewNote: text('review_note').notNull().default(''),
    reworkCount: integer('rework_count').notNull().default(0),
    deadlineAt: timestamp('deadline_at', { withTimezone: true }),
    wakeRequestedAt: timestamp('wake_requested_at', { withTimezone: true }),
    goal: text('goal').notNull().default(''),
    result: text('result').notNull().default(''),
    blockedReason: text('blocked_reason').notNull().default(''),
    acceptanceCriteria: text('acceptance_criteria').notNull().default(''),
    reviewerAgentId: text('reviewer_agent_id').references(() => whatsbotAgents.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('whatsbot_agent_tasks_project_idx').on(table.projectId, table.status, table.priority),
    index('whatsbot_agent_tasks_mission_idx').on(table.projectId, table.missionId, table.parentTaskId),
    index('whatsbot_agent_tasks_wake_idx').on(
      table.projectId,
      table.status,
      table.wakeRequestedAt,
      table.nextRetryAt,
    ),
  ],
);

export const whatsbotAgentRuns = pgTable(
  'whatsbot_agent_runs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    taskId: text('task_id')
      .notNull()
      .references(() => whatsbotAgentTasks.id, { onDelete: 'cascade' }),
    agentId: text('agent_id')
      .notNull()
      .references(() => whatsbotAgents.id, { onDelete: 'restrict' }),
    status: text('status').notNull(),
    model: text('model').notNull(),
    triggerType: text('trigger_type').notNull().default('manual'),
    toolCallsCount: integer('tool_calls_count').notNull().default(0),
    toolLog: jsonb('tool_log').$type<Array<Record<string, unknown>>>().notNull().default([]),
    estimatedCostUsd: numeric('estimated_cost_usd', { precision: 10, scale: 6 })
      .notNull()
      .default('0'),
    durationMs: integer('duration_ms').notNull().default(0),
    timeoutAt: timestamp('timeout_at', { withTimezone: true }),
    attemptNumber: integer('attempt_number').notNull().default(1),
    output: text('output').notNull().default(''),
    error: text('error').notNull().default(''),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    totalTokens: integer('total_tokens').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('whatsbot_agent_runs_project_idx').on(table.projectId, table.startedAt.desc()),
    index('whatsbot_agent_runs_timeout_idx').on(table.projectId, table.status, table.timeoutAt),
    uniqueIndex('whatsbot_agent_one_running_task_idx')
      .on(table.taskId)
      .where(sql`${table.status} = 'running'`),
  ],
);

export const whatsbotAgentApprovals = pgTable(
  'whatsbot_agent_approvals',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    type: text('type').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    requesterAgentId: text('requester_agent_id').references(() => whatsbotAgents.id, {
      onDelete: 'set null',
    }),
    taskId: text('task_id').references(() => whatsbotAgentTasks.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    decisionNote: text('decision_note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    index('whatsbot_agent_approvals_project_idx').on(
      table.projectId,
      table.status,
      table.createdAt.desc(),
    ),
    check(
      'whatsbot_agent_approvals_type_check',
      sql`${table.type} IN ('strategy', 'hire_agent', 'budget_override', 'action')`,
    ),
    check(
      'whatsbot_agent_approvals_status_check',
      sql`${table.status} IN ('pending', 'approved', 'rejected', 'revision_requested')`,
    ),
  ],
);

export const whatsbotAgentActivity = pgTable(
  'whatsbot_agent_activity',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    agentId: text('agent_id').references(() => whatsbotAgents.id, { onDelete: 'set null' }),
    taskId: text('task_id').references(() => whatsbotAgentTasks.id, { onDelete: 'set null' }),
    runId: text('run_id').references(() => whatsbotAgentRuns.id, { onDelete: 'set null' }),
    eventType: text('event_type').notNull(),
    message: text('message').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('whatsbot_agent_activity_project_idx').on(table.projectId, table.createdAt.desc()),
  ],
);

export const whatsbotAgentDocuments = pgTable(
  'whatsbot_agent_documents',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => whatsbotAgents.id, { onDelete: 'cascade' }),
    docType: text('doc_type').notNull(),
    content: text('content').notNull().default(''),
    version: integer('version').notNull().default(1),
    updatedBy: text('updated_by').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('whatsbot_agent_documents_unique_idx').on(
      table.projectId,
      table.agentId,
      table.docType,
    ),
    index('whatsbot_agent_documents_agent_idx').on(table.projectId, table.agentId),
    check(
      'whatsbot_agent_documents_type_check',
      sql`${table.docType} IN ('AGENTS.md', 'SOUL.md', 'HEARTBEAT.md', 'TOOLS.md')`,
    ),
    check('whatsbot_agent_documents_version_check', sql`${table.version} >= 1`),
  ],
);

export const whatsbotAgentSkills = pgTable(
  'whatsbot_agent_skills',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    instructions: text('instructions').notNull(),
    requirements: text('requirements').notNull().default(''),
    requiredTools: jsonb('required_tools').$type<string[]>().notNull().default([]),
    examples: text('examples').notNull().default(''),
    restrictions: text('restrictions').notNull().default(''),
    qualityCriteria: text('quality_criteria').notNull().default(''),
    category: text('category').notNull().default('general'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('whatsbot_agent_skills_slug_unique_idx').on(table.projectId, table.slug),
    index('whatsbot_agent_skills_project_idx').on(table.projectId, table.active, table.category),
  ],
);

export const whatsbotAgentSkillBindings = pgTable(
  'whatsbot_agent_skill_bindings',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => whatsbotAgents.id, { onDelete: 'cascade' }),
    skillId: text('skill_id')
      .notNull()
      .references(() => whatsbotAgentSkills.id, { onDelete: 'cascade' }),
    autoSuggest: boolean('auto_suggest').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('whatsbot_agent_skill_bindings_unique_idx').on(
      table.projectId,
      table.agentId,
      table.skillId,
    ),
    index('whatsbot_agent_skill_bindings_agent_idx').on(table.projectId, table.agentId),
  ],
);

export const whatsbotAgentMemory = pgTable(
  'whatsbot_agent_memory',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    agentId: text('agent_id')
      .notNull()
      .references(() => whatsbotAgents.id, { onDelete: 'cascade' }),
    taskId: text('task_id').references(() => whatsbotAgentTasks.id, { onDelete: 'set null' }),
    memoryType: text('memory_type').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    importance: integer('importance').notNull().default(3),
    createdBy: text('created_by').notNull().default('agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('whatsbot_agent_memory_agent_idx').on(
      table.projectId,
      table.agentId,
      table.importance.desc(),
      table.updatedAt.desc(),
    ),
    check(
      'whatsbot_agent_memory_type_check',
      sql`${table.memoryType} IN ('learning', 'decision', 'preference', 'reference', 'procedure', 'context')`,
    ),
    check('whatsbot_agent_memory_importance_check', sql`${table.importance} BETWEEN 1 AND 5`),
  ],
);

export const whatsbotAgentTaskDependencies = pgTable(
  'whatsbot_agent_task_dependencies',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    taskId: text('task_id')
      .notNull()
      .references(() => whatsbotAgentTasks.id, { onDelete: 'cascade' }),
    dependsOnTaskId: text('depends_on_task_id')
      .notNull()
      .references(() => whatsbotAgentTasks.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('whatsbot_agent_task_deps_unique_idx').on(table.taskId, table.dependsOnTaskId),
    index('whatsbot_agent_task_deps_task_idx').on(table.projectId, table.taskId),
    index('whatsbot_agent_task_deps_prereq_idx').on(table.projectId, table.dependsOnTaskId),
    check('whatsbot_agent_task_deps_no_self_check', sql`${table.taskId} <> ${table.dependsOnTaskId}`),
  ],
);

export const whatsbotAgentTaskComments = pgTable(
  'whatsbot_agent_task_comments',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    taskId: text('task_id')
      .notNull()
      .references(() => whatsbotAgentTasks.id, { onDelete: 'cascade' }),
    authorType: text('author_type').notNull(),
    authorAgentId: text('author_agent_id').references(() => whatsbotAgents.id, {
      onDelete: 'set null',
    }),
    authorLabel: text('author_label').notNull(),
    commentType: text('comment_type').notNull(),
    body: text('body').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('whatsbot_agent_task_comments_task_idx').on(
      table.projectId,
      table.taskId,
      table.createdAt.asc(),
    ),
    check(
      'whatsbot_agent_task_comments_author_type_check',
      sql`${table.authorType} IN ('agent', 'founder', 'system')`,
    ),
    check(
      'whatsbot_agent_task_comments_type_check',
      sql`${table.commentType} IN ('comment', 'decision', 'progress', 'blocker', 'escalation', 'review', 'consolidation')`,
    ),
  ],
);

export const whatsbotAgentDeliverables = pgTable(
  'whatsbot_agent_deliverables',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    taskId: text('task_id')
      .notNull()
      .references(() => whatsbotAgentTasks.id, { onDelete: 'cascade' }),
    agentId: text('agent_id').references(() => whatsbotAgents.id, { onDelete: 'set null' }),
    runId: text('run_id').references(() => whatsbotAgentRuns.id, { onDelete: 'set null' }),
    version: integer('version').notNull().default(1),
    title: text('title').notNull(),
    artifactType: text('artifact_type').notNull(),
    content: text('content').notNull(),
    evidence: text('evidence').notNull().default(''),
    status: text('status').notNull().default('submitted'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('whatsbot_agent_deliverables_task_idx').on(
      table.projectId,
      table.taskId,
      table.version.desc(),
    ),
    check('whatsbot_agent_deliverables_version_check', sql`${table.version} >= 1`),
    check(
      'whatsbot_agent_deliverables_artifact_type_check',
      sql`${table.artifactType} IN ('report', 'plan', 'spec', 'code_patch', 'checklist', 'analysis', 'consolidation', 'other')`,
    ),
    check(
      'whatsbot_agent_deliverables_status_check',
      sql`${table.status} IN ('submitted', 'approved', 'changes_requested', 'superseded')`,
    ),
  ],
);

export const whatsbotSchemaMigrations = pgTable(
  'whatsbot_schema_migrations',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    migrationName: text('migration_name').notNull().unique(),
    checksumSha256: char('checksum_sha256', { length: 64 }).notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
    appliedBy: text('applied_by').notNull(),
    executionMs: integer('execution_ms').notNull(),
  },
  (table) => [
    check('whatsbot_schema_migrations_exec_ms_check', sql`${table.executionMs} >= 0`),
  ],
);

export const dbAdminAuditLogs = pgTable(
  'db_admin_audit_logs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    action: text('action').notNull(),
    actorUid: text('actor_uid'),
    actorEmail: text('actor_email'),
    actorRole: text('actor_role'),
    status: text('status').notNull(),
    durationMs: integer('duration_ms').notNull().default(0),
    executionId: text('execution_id').notNull(),
    target: text('target'),
    summary: text('summary').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('db_admin_audit_logs_project_created_idx').on(table.projectId, table.createdAt.desc()),
    check(
      'db_admin_audit_logs_status_check',
      sql`${table.status} IN ('success', 'warning', 'error', 'blocked')`,
    ),
    check('db_admin_audit_logs_duration_check', sql`${table.durationMs} >= 0`),
  ],
);

export const dbBackupRecords = pgTable(
  'db_backup_records',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull().default('whatsbot').references(() => projects.id),
    backupRef: text('backup_ref').notNull(),
    backupType: text('backup_type').notNull().default('manual'),
    status: text('status').notNull().default('declared_unverified'),
    verificationSource: text('verification_source').notNull().default('operator_declared'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    cloudsqlBackupStatus: text('cloudsql_backup_status'),
    instanceName: text('instance_name').notNull(),
    relatedMigration: text('related_migration'),
    recoveryStrategy: text('recovery_strategy').notNull().default(''),
    notes: text('notes').notNull().default(''),
    recordedBy: text('recorded_by').notNull(),
    backupTimestamp: timestamp('backup_timestamp', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('db_backup_records_project_created_idx').on(table.projectId, table.createdAt.desc()),
    check(
      'db_backup_records_type_check',
      sql`${table.backupType} IN ('automated', 'manual', 'pitr')`,
    ),
    check(
      'db_backup_records_status_check',
      sql`${table.status} IN ('declared_unverified', 'api_verified', 'api_not_found', 'api_failed', 'confirmed')`,
    ),
    check(
      'db_backup_records_verification_source_check',
      sql`${table.verificationSource} IN ('operator_declared', 'cloudsql_api')`,
    ),
  ],
);

export const usersRelations = relations(users, ({ many }) => ({
  instances: many(instances),
}));

export const instancesRelations = relations(instances, ({ one }) => ({
  owner: one(users, {
    fields: [instances.userId],
    references: [users.id],
  }),
}));
