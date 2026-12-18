import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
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
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  stages: jsonb('stages').$type<PipelineStage[]>().notNull(),
});

export const leads = pgTable('leads', {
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
  id: text('id').primaryKey(),
  config: jsonb('config').$type<ChatbotConfig>().notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const webhooks = pgTable('webhooks', {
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

export const usersRelations = relations(users, ({ many }) => ({
  instances: many(instances),
}));

export const instancesRelations = relations(instances, ({ one }) => ({
  owner: one(users, {
    fields: [instances.userId],
    references: [users.id],
  }),
}));
