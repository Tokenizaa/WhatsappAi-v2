export type WhatsAppProviderType = 'baileys';

export type InstanceStatus =
  | 'disconnected'      // Desconectado sem sessão ativa
  | 'initializing'      // Inicializando armazenamento e preparando tentativa
  | 'connecting'        // Conectando socket Baileys ao servidor WhatsApp
  | 'qrcode'            // QR Code gerado e aguardando leitura
  | 'pairing'           // Código de pareamento por telefone emitido
  | 'authenticating'    // Pareamento em andamento (QR/código confirmado no aparelho)
  | 'connected'         // Sessão aberta e autenticada pela Baileys
  | 'reconnecting'      // Reconexão automática agendada ou em curso
  | 'disconnecting'     // Encerramento explícito em andamento
  | 'logged_out'        // Desconectado/despareado (credenciais removidas)
  | 'error';            // Falha definitiva ou irrecuperável

export interface WhatsAppInstance {
  id: string;
  name: string;
  provider: WhatsAppProviderType;
  phone?: string;
  whatsappJid?: string;
  status: InstanceStatus;
  qrCode?: string;
  qrExpiresAt?: string;
  pairingCode?: string;
  pairingMethod?: 'qr' | 'pairing_code';
  profileName?: string;
  profilePicUrl?: string;
  batteryLevel?: number;
  uptimeSeconds: number;
  createdAt: string;
  updatedAt: string;
  messagesSent: number;
  messagesReceived: number;
  lastConnectedAt?: string;
  failureReason?: string;
  errorCode?: string;
  reconnectAttempt?: number;
}

export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'location'
  | 'interactive'
  | 'product';

export type MessageStatus =
  | 'pending'
  | 'sending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'delivery_unknown';

export interface InteractiveButton {
  id: string;
  title: string;
  type: 'reply' | 'url' | 'call';
  url?: string;
  phone?: string;
}

export interface InteractiveListSection {
  title: string;
  rows: {
    id: string;
    title: string;
    description?: string;
  }[];
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  instanceId: string;
  fromMe: boolean;
  senderName?: string;
  senderPhone: string;
  type: MessageType;
  content: string;
  mediaUrl?: string;
  fileName?: string;
  fileSize?: string;
  status: MessageStatus;
  /** Actual message key returned by the WhatsApp socket. */
  providerMessageId?: string;
  /** Actual remote JID used by the provider (PN, LID, or group JID). */
  providerJid?: string;
  deliveryError?: string;
  campaignId?: string;
  deliveredAt?: string;
  readAt?: string;
  timestamp: string;
  quotedMessageId?: string;
  // Rich Payloads
  interactiveData?: {
    type: 'buttons' | 'list' | 'cta_url';
    header?: string;
    footer?: string;
    buttons?: InteractiveButton[];
    sections?: InteractiveListSection[];
  };
  productData?: {
    productId: string;
    title: string;
    price: number;
    currency: string;
    imageUrl?: string;
    description?: string;
  };
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface Contact {
  projectId?: string;
  projectId?: string;
  id: string;
  name: string;
  phone: string;
  /** Original WhatsApp JID (PN or LID); never infer one from the other. */
  whatsappJid?: string;
  email?: string;
  company?: string;
  avatar?: string;
  tags: string[];
  notes?: string;
  source: string;
  assignedAgentId?: string;
  optInStatus: 'OPT_IN' | 'OPT_OUT' | 'PENDING';
  optInDate?: string;
  optInSource?: string;
  createdAt: string;
  lastInteractionAt: string;
}

export interface Conversation {
  projectId?: string;
  projectId?: string;
  id: string;
  instanceId: string;
  contactId: string;
  contactName: string;
  contactPhone: string;
  /** Original WhatsApp chat JID used for replies (may be @lid). */
  whatsappJid?: string;
  lastOutOfOfficeAt?: string;
  contactAvatar?: string;
  lastMessage?: string;
  lastMessageTimestamp?: string;
  unreadCount: number;
  status: 'open' | 'pending' | 'closed';
  assignedAgentId?: string;
  assignedAgentName?: string;
  isFavorite?: boolean;
  isArchived?: boolean;
  tags: string[];
  // Meta Cloud API 24h Window
  lastCustomerMessageAt?: string;
  windowExpiresAt?: string;
  isWindowOpen: boolean;
}

export type LeadPriority = 'low' | 'medium' | 'high';

export interface Lead {
  projectId?: string;
  projectId?: string;
  id: string;
  title: string;
  contactId: string;
  contactName: string;
  contactPhone: string;
  contactEmail?: string;
  company?: string;
  stageId: string;
  pipelineId: string;
  value: number; // in BRL
  priority: LeadPriority;
  assignedAgentId: string;
  assignedAgentName: string;
  returnDate?: string;
  tags: string[];
  notes?: string;
  productId?: string;
  productName?: string;
  createdAt: string;
  updatedAt: string;
  lastInteractionAt: string;
}

export interface PipelineStage {
  id: string;
  title: string;
  color: string;
  order: number;
}

export interface Pipeline {
  projectId?: string;
  projectId?: string;
  id: string;
  name: string;
  isDefault: boolean;
  stages: PipelineStage[];
}

export type AutomationTrigger = 
  | 'message_received'
  | 'keyword_matched'
  | 'contact_created'
  | 'lead_created'
  | 'lead_stage_changed'
  | 'no_response_timeout'
  | 'webhook_received';

export type AutomationAction =
  | 'send_message'
  | 'send_interactive'
  | 'add_tag'
  | 'create_lead'
  | 'move_lead'
  | 'assign_agent'
  | 'trigger_webhook';

export interface AutomationRule {
  projectId?: string;
  projectId?: string;
  id: string;
  title: string;
  description: string;
  isActive: boolean;
  trigger: AutomationTrigger;
  triggerConfig: {
    keyword?: string;
    stageId?: string;
    instanceId?: string;
  };
  condition?: {
    hasTag?: string;
    inBusinessHours?: boolean;
    stageId?: string;
  };
  actions: {
    type: AutomationAction;
    config: Record<string, any>;
  }[];
  executionCount: number;
  lastExecutedAt?: string;
}

export interface ChatbotConfig {
  projectId?: string;
  projectId?: string;
  enabled: boolean;
  aiEnabled: boolean;
  aiModel: string;
  aiPrompt: string;
  welcomeMessage: string;
  outOfOfficeMessage: string;
  businessHours: {
    enabled: boolean;
    start: string;
    end: string;
    workDays: number[];
    timezone?: string;
  };
  menuOptions: {
    id: string;
    key: string;
    title: string;
    response: string;
    action?: 'human_transfer' | 'create_lead' | 'send_media';
  }[];
}

export interface WebhookEndpoint {
  projectId?: string;
  projectId?: string;
  id: string;
  url: string;
  description: string;
  events: string[];
  secret: string;
  isActive: boolean;
  createdAt: string;
  lastDeliveryStatus?: number;
  lastDeliveryAt?: string;
  failureCount: number;
}

export interface WebhookLog {
  id: string;
  webhookId: string;
  url: string;
  event: string;
  statusCode: number;
  latencyMs: number;
  payload: any;
  response: string;
  timestamp: string;
}

export interface SystemUser {
  id: string;
  name: string;
  email: string;
  role: 'super_admin' | 'admin' | 'supervisor' | 'agent';
  avatar?: string;
  status: 'active' | 'inactive' | 'pending';
  invited?: boolean;
}

export interface SystemSettings {
  orgName: string;
  timezone: string;
  autoArchiveDays: number;
  keepAliveSeconds: number;
  maxConcurrency: number;
  campaignDelayMs: number;
  updatedAt?: string;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  keyMasked: string;
  permissions: string[];
  createdAt: string;
  lastUsedAt?: string;
}

export interface SystemLogEntry {
  id: string;
  level: 'info' | 'warn' | 'error';
  module: 'baileys' | 'webhook' | 'crm' | 'auth' | 'automation' | 'ai' | 'campaign';
  message: string;
  details?: any;
  timestamp: string;
}

// ==========================================
// AUTHENTICATION & AUTHORIZATION
// ==========================================

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: 'super_admin' | 'admin' | 'supervisor' | 'agent';
  avatar?: string;
  status: 'active' | 'inactive' | 'pending';
  passwordHash: string;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
  mustChangePassword?: boolean;
}

export interface AuthSession {
  id: string;
  userId: string;
  token: string;
  refreshToken: string;
  expiresAt: string;
  createdAt: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
  role?: 'super_admin' | 'admin' | 'supervisor' | 'agent';
}

export interface AuthResponse {
  user: Omit<AuthUser, 'passwordHash'>;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface JWTPayload {
  sub: string;
  email: string;
  role: string;
  sid: string;
  iat: number;
  exp: number;
}

export type UserRole = 'super_admin' | 'admin' | 'supervisor' | 'agent';

export interface PermissionCheck {
  userId: string;
  resource: string;
  action: string;
  allowed: boolean;
}

export interface AnalyticsSummary {
  totalSent: number;
  totalReceived: number;
  openConversations: number;
  closedConversations: number;
  totalLeads: number;
  activeLeads: number;
  convertedLeads: number;
  totalPipelineValue: number;
  totalContacts: number;
  connectedInstances: number;
  todaySent: number;
  todayReceived: number;
  conversionRate: number;
  dailyMessages: { date: string; sent: number; received: number }[];
  leadsByStage: { stageId: string; stageName: string; count: number; value: number }[];
  agentPerformance: { agentName: string; openChats: number; resolvedChats: number; avgResponseMin: number | null }[];
}

// ==========================================
// WHATSAPP BUSINESS PLATFORM ENTITIES
// ==========================================

export interface ProductItem {
  projectId?: string;
  projectId?: string;
  id: string;
  title: string;
  price: number;
  currency: string;
  description: string;
  imageUrl: string;
  sku: string;
  inStock: boolean;
  category: string;
  retailerId: string;
}

export interface Campaign {
  projectId?: string;
  projectId?: string;
  id: string;
  name: string;
  message: string;
  instanceId: string;
  status: 'draft' | 'scheduled' | 'running' | 'completed' | 'cancelled';
  audienceCount: number;
  sentCount: number;
  deliveredCount: number;
  readCount: number;
  failedCount: number;
  targetTags: string[];
  createdAt: string;
  updatedAt?: string;
}

// ==========================================
// SQLITE AUTO-INSTALL & OS DETECTION
// ==========================================

export type DetectedOsType = 'windows' | 'wsl' | 'linux' | 'macos' | 'unknown';

export interface SqliteEnvironmentInfo {
  osType: DetectedOsType;
  osLabel: string;
  platform: string;
  arch: string;
  nodeVersion: string;
  release: string;
  isWsl: boolean;
  wslDistro?: string;
  isWindowsMountInWsl?: boolean;
  sqliteEngine: string;
  sqliteVersion: string;
  dbPath: string;
  dbExists: boolean;
  dbSizeBytes: number;
  journalMode: string;
  autoInstalledAt: string;
  tables: { name: string; rows: number }[];
}

