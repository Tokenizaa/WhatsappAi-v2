import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { BufferJSON, type WAMessageKey, type proto } from '@whiskeysockets/baileys';
import {
  initializeSqliteEngine,
  buildSqliteDiagnostics,
  applySqliteSchema,
  PlatformDetectionResult
} from './sqlite-bootstrap';
import {
  WhatsAppInstance,
  Contact,
  Conversation,
  ChatMessage,
  Lead,
  Pipeline,
  AutomationRule,
  ChatbotConfig,
  WebhookEndpoint,
  WebhookLog,
  SystemUser,
  ApiKey,
  SystemLogEntry,
  AnalyticsSummary,
  ProductItem,
  Campaign,
  AuthUser,
  AuthSession,
  UserRole
} from '../types';

interface DatabaseSchema {
  instances: WhatsAppInstance[];
  contacts: Contact[];
  conversations: Conversation[];
  messages: ChatMessage[];
  pipelines: Pipeline[];
  leads: Lead[];
  automations: AutomationRule[];
  chatbot: ChatbotConfig;
  webhooks: WebhookEndpoint[];
  webhookLogs: WebhookLog[];
  users: SystemUser[];
  authUsers: AuthUser[];
  authSessions: AuthSession[];
  apiKeys: ApiKey[];
  logs: SystemLogEntry[];
  products: ProductItem[];
  campaigns: Campaign[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');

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
  ]
};

const INITIAL_USERS: SystemUser[] = [
  { id: 'user-1', name: 'Administrador', email: 'admin@empresa.com.br', role: 'super_admin', status: 'active' },
  { id: 'user-2', name: 'Maria Oliveira', email: 'marina@empresa.com.br', role: 'admin', status: 'active' },
  { id: 'user-3', name: 'Lucas Prado', email: 'lucas@empresa.com.br', role: 'supervisor', status: 'active' },
  { id: 'user-4', name: 'Beatriz Lima', email: 'beatriz@empresa.com.br', role: 'agent', status: 'active' }
];

// Password hashing utilities (PBKDF2 with SHA-256)
const SALT_LENGTH = 32;
const HASH_LENGTH = 64;
const ITERATIONS = 100000;

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const hash = crypto.pbkdf2Sync(password, salt, ITERATIONS, HASH_LENGTH, 'sha256');
  return `${ITERATIONS}:${salt.toString('hex')}:${hash.toString('hex')}`;
}

function verifyPassword(password: string, hashedPassword: string): boolean {
  try {
    const [iterationsRaw, saltHex, hashHex] = hashedPassword.split(':');
    const iterations = Number(iterationsRaw);
    if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000) return false;
    const salt = Buffer.from(saltHex, 'hex');
    const expectedHash = Buffer.from(hashHex, 'hex');
    if (salt.length !== SALT_LENGTH || expectedHash.length !== HASH_LENGTH) return false;
    const actualHash = crypto.pbkdf2Sync(password, salt, iterations, HASH_LENGTH, 'sha256');
    return crypto.timingSafeEqual(actualHash, expectedHash);
  } catch {
    return false;
  }
}

// Senha padrão DESATIVADA: o primeiro administrador deve definir sua própria senha no setup inicial.
// Não há mais senha admin123 universal.
const NO_DEFAULT_PASSWORD = hashPassword('__NO_DEFAULT_PASSWORD_DISABLED__');

const INITIAL_AUTH_USERS: AuthUser[] = [];

const INITIAL_INSTANCES: WhatsAppInstance[] = [];

const INITIAL_PRODUCTS: ProductItem[] = [
  {
    id: 'prod-saas-enterprise',
    title: 'Plano WA Connect Enterprise Anual',
    price: 997.00,
    currency: 'BRL',
    description: 'Acesso completo ao motor Baileys, instâncias ilimitadas, CRM Kanban, Webhooks e suporte 24/7.',
    imageUrl: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=600&auto=format&fit=crop&q=80',
    sku: 'WAC-ENT-ANUAL',
    inStock: true,
    category: 'Software SaaS',
    retailerId: 'ret_001'
  },
  {
    id: 'prod-onboarding-setup',
    title: 'Setup & Onboarding Guiado com Especialista',
    price: 1500.00,
    currency: 'BRL',
    description: 'Configuração completa de instâncias Baileys, importação de contatos e treinamento da equipe de vendas.',
    imageUrl: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?w=600&auto=format&fit=crop&q=80',
    sku: 'WAC-SETUP-01',
    inStock: true,
    category: 'Serviços Profissionais',
    retailerId: 'ret_002'
  },
  {
    id: 'prod-chatbot-ia',
    title: 'Módulo Chatbot Inteligente com Gemini AI',
    price: 349.00,
    currency: 'BRL',
    description: 'Atendimento automatizado 24h com inteligência artificial generativa, qualificação de leads e integração com CRM.',
    imageUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=600&auto=format&fit=crop&q=80',
    sku: 'WAC-AI-BOT',
    inStock: true,
    category: 'Módulos Adicionais',
    retailerId: 'ret_003'
  }
];

const INITIAL_TEMPLATES: any[] = [];
const INITIAL_FLOWS: any[] = [];
const INITIAL_CAMPAIGNS: Campaign[] = [];

const INITIAL_CONTACTS: Contact[] = [
  {
    id: 'cont-1',
    name: 'Juliana Mendes',
    phone: '5511998877665',
    email: 'juliana@techsolutions.com.br',
    company: 'Tech Solutions Brasil',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
    tags: ['Decisor', 'Enterprise', 'Quente'],
    notes: 'Interessada no plano Enterprise com 10 instâncias e integração com ERP.',
    source: 'WhatsApp Inbound',
    assignedAgentId: 'user-2',
    optInStatus: 'OPT_IN',
    optInDate: '2026-11-08T10:20:00Z',
    optInSource: 'Opt-in WhatsApp Inbound',
    createdAt: '2026-11-08T10:20:00Z',
    lastInteractionAt: new Date().toISOString()
  },
  {
    id: 'cont-2',
    name: 'Rodrigo Albuquerque',
    phone: '5521987654321',
    email: 'rodrigo@albuquerque.adv.br',
    company: 'Albuquerque Advocacia',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
    tags: ['Jurídico', 'Proposta Enviada'],
    notes: 'Pediu desconto de 10% no pagamento semestral.',
    source: 'Website Form',
    assignedAgentId: 'user-4',
    optInStatus: 'OPT_IN',
    optInDate: '2026-11-07T14:10:00Z',
    optInSource: 'Website Opt-in Form',
    createdAt: '2026-11-07T14:10:00Z',
    lastInteractionAt: new Date(Date.now() - 3600000 * 2).toISOString()
  },
  {
    id: 'cont-3',
    name: 'Camila Rocha',
    phone: '5531991234567',
    email: 'camila@rochamarketing.com',
    company: 'Rocha Growth Mídia',
    avatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=150&auto=format&fit=crop&q=80',
    tags: ['Agência', 'Lead Novo'],
    notes: 'Quer automatizar agendamentos de reuniões com clientes.',
    source: 'Instagram Ads',
    assignedAgentId: 'user-4',
    optInStatus: 'OPT_IN',
    createdAt: '2026-11-09T09:00:00Z',
    lastInteractionAt: new Date(Date.now() - 3600000 * 5).toISOString()
  },
  {
    id: 'cont-4',
    name: 'Felipe Santana',
    phone: '5541988990011',
    email: 'felipe@curitibalog.com.br',
    company: 'Curitiba Logística',
    avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80',
    tags: ['Logística', 'Em Negociação'],
    notes: 'Precisa disparar notificações de rastreamento via Webhook.',
    source: 'Indicação',
    assignedAgentId: 'user-2',
    optInStatus: 'OPT_IN',
    createdAt: '2026-11-06T11:45:00Z',
    lastInteractionAt: new Date(Date.now() - 3600000 * 12).toISOString()
  },
  {
    id: 'cont-5',
    name: 'Mariana Duarte',
    phone: '5519971223344',
    email: 'mariana@duartejoias.com.br',
    company: 'Duarte Joalheria',
    avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=150&auto=format&fit=crop&q=80',
    tags: ['E-commerce', 'Fechado'],
    notes: 'Cliente fechou o plano Pro anual. Onboarding agendado.',
    source: 'Google Search',
    assignedAgentId: 'user-1',
    optInStatus: 'OPT_IN',
    createdAt: '2026-11-03T16:30:00Z',
    lastInteractionAt: new Date(Date.now() - 3600000 * 24).toISOString()
  }
];

const INITIAL_CONVERSATIONS: Conversation[] = [
  {
    id: 'conv-1',
    instanceId: '',
    contactId: 'cont-1',
    contactName: 'Juliana Mendes',
    contactPhone: '5511998877665',
    contactAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
    lastMessage: 'Perfeito! Poderiam me enviar o contrato atualizado para assinatura?',
    lastMessageTimestamp: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
    unreadCount: 1,
    status: 'open',
    assignedAgentId: 'user-2',
    assignedAgentName: 'Maria Oliveira',
    isFavorite: true,
    tags: ['Enterprise', 'Quente'],
    lastCustomerMessageAt: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
    windowExpiresAt: new Date(Date.now() + 1000 * 60 * 60 * 23.8).toISOString(),
    isWindowOpen: true
  },
  {
    id: 'conv-2',
    instanceId: '',
    contactId: 'cont-2',
    contactName: 'Rodrigo Albuquerque',
    contactPhone: '5521987654321',
    contactAvatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
    lastMessage: 'Recebi a proposta. Estamos analisando com os outros sócios.',
    lastMessageTimestamp: new Date(Date.now() - 1000 * 60 * 85).toISOString(),
    unreadCount: 0,
    status: 'open',
    assignedAgentId: 'user-4',
    assignedAgentName: 'Beatriz Lima',
    isFavorite: false,
    tags: ['Proposta Enviada'],
    lastCustomerMessageAt: new Date(Date.now() - 1000 * 60 * 85).toISOString(),
    windowExpiresAt: new Date(Date.now() + 1000 * 60 * 60 * 22.5).toISOString(),
    isWindowOpen: true
  },
  {
    id: 'conv-3',
    instanceId: '',
    contactId: 'cont-3',
    contactName: 'Camila Rocha',
    contactPhone: '5531991234567',
    contactAvatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=150&auto=format&fit=crop&q=80',
    lastMessage: 'Gostaria de saber como funciona a conexão Baileys sem bloqueio.',
    lastMessageTimestamp: new Date(Date.now() - 1000 * 60 * 180).toISOString(),
    unreadCount: 2,
    status: 'pending',
    assignedAgentId: 'user-4',
    assignedAgentName: 'Beatriz Lima',
    isFavorite: false,
    tags: ['Lead Novo'],
    lastCustomerMessageAt: new Date(Date.now() - 1000 * 60 * 180).toISOString(),
    windowExpiresAt: new Date(Date.now() + 1000 * 60 * 60 * 21).toISOString(),
    isWindowOpen: true
  },
  {
    id: 'conv-4',
    instanceId: '',
    contactId: 'cont-4',
    contactName: 'Felipe Santana',
    contactPhone: '5541988990011',
    contactAvatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80',
    lastMessage: 'Última mensagem enviada há mais de 24h.',
    lastMessageTimestamp: new Date(Date.now() - 1000 * 60 * 60 * 26).toISOString(),
    unreadCount: 0,
    status: 'open',
    assignedAgentId: 'user-2',
    assignedAgentName: 'Maria Oliveira',
    isFavorite: false,
    tags: ['Logística'],
    lastCustomerMessageAt: new Date(Date.now() - 1000 * 60 * 60 * 26).toISOString(),
    windowExpiresAt: new Date(Date.now() - 1000 * 60 * 60 * 2).toISOString(),
    isWindowOpen: false
  }
];

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: 'msg-1',
    conversationId: 'conv-1',
    instanceId: '',
    fromMe: false,
    senderPhone: '5511998877665',
    senderName: 'Juliana Mendes',
    type: 'text',
    content: 'Olá! Conheci a WA Connect através de uma recomendação. Queremos integrar a Baileys com nosso ERP.',
    status: 'read',
    timestamp: new Date(Date.now() - 1000 * 60 * 60 * 3).toISOString()
  },
  {
    id: 'msg-2',
    conversationId: 'conv-1',
    instanceId: '',
    fromMe: true,
    senderPhone: 'me',
    type: 'text',
    content: 'Olá Juliana, obrigado pelo interesse. Em que posso ajudar?',
    status: 'read',
    timestamp: new Date(Date.now() - 1000 * 60 * 60 * 2.8).toISOString()
  },
  {
    id: 'msg-3',
    conversationId: 'conv-1',
    instanceId: '',
    fromMe: false,
    senderPhone: '5511998877665',
    senderName: 'Juliana Mendes',
    type: 'text',
    content: 'Perfeito! Poderiam me enviar o contrato atualizado para assinatura?',
    status: 'delivered',
    timestamp: new Date(Date.now() - 1000 * 60 * 12).toISOString()
  }
];

const INITIAL_LEADS: Lead[] = [
  {
    id: 'lead-1',
    title: 'Plano Enterprise - 10 Instâncias',
    contactId: 'cont-1',
    contactName: 'Juliana Mendes',
    contactPhone: '5511998877665',
    contactEmail: 'juliana@techsolutions.com.br',
    company: 'Tech Solutions Brasil',
    stageId: 'stage-proposta',
    pipelineId: 'pipeline-default',
    value: 12500,
    priority: 'high',
    assignedAgentId: 'user-2',
    assignedAgentName: 'Maria Oliveira',
    returnDate: '2026-11-12',
    tags: ['Enterprise', 'Quente'],
    notes: 'Contrato pronto para envio, fechamento previsto para esta semana.',
    productId: 'prod-saas-enterprise',
    productName: 'Plano WA Connect Enterprise Anual',
    createdAt: '2026-11-08T10:30:00Z',
    updatedAt: new Date().toISOString(),
    lastInteractionAt: new Date().toISOString()
  },
  {
    id: 'lead-2',
    title: 'Automação Jurídica - 2 Números',
    contactId: 'cont-2',
    contactName: 'Rodrigo Albuquerque',
    contactPhone: '5521987654321',
    contactEmail: 'rodrigo@albuquerque.adv.br',
    company: 'Albuquerque Advocacia',
    stageId: 'stage-negociacao',
    pipelineId: 'pipeline-default',
    value: 4800,
    priority: 'medium',
    assignedAgentId: 'user-4',
    assignedAgentName: 'Beatriz Lima',
    returnDate: '2026-11-14',
    tags: ['Jurídico', 'Proposta Enviada'],
    notes: 'Negociação de condições de parcelamento.',
    createdAt: '2026-11-07T14:20:00Z',
    updatedAt: new Date().toISOString(),
    lastInteractionAt: new Date().toISOString()
  },
  {
    id: 'lead-3',
    title: 'Growth Marketing - Agência Agendamentos',
    contactId: 'cont-3',
    contactName: 'Camila Rocha',
    contactPhone: '5531991234567',
    contactEmail: 'camila@rochamarketing.com',
    company: 'Rocha Growth Mídia',
    stageId: 'stage-novo',
    pipelineId: 'pipeline-default',
    value: 3200,
    priority: 'high',
    assignedAgentId: 'user-4',
    assignedAgentName: 'Beatriz Lima',
    returnDate: '2026-11-11',
    tags: ['Agência', 'Inbound'],
    notes: 'Interesse imediato em chatbot e funil de vendas.',
    createdAt: '2026-11-09T09:10:00Z',
    updatedAt: new Date().toISOString(),
    lastInteractionAt: new Date().toISOString()
  },
  {
    id: 'lead-4',
    title: 'Logística Disparos Webhook',
    contactId: 'cont-4',
    contactName: 'Felipe Santana',
    contactPhone: '5541988990011',
    company: 'Curitiba Logística',
    stageId: 'stage-primeiro-contato',
    pipelineId: 'pipeline-default',
    value: 6500,
    priority: 'medium',
    assignedAgentId: 'user-2',
    assignedAgentName: 'Maria Oliveira',
    returnDate: '2026-11-15',
    tags: ['Logística', 'API'],
    notes: 'Aguardando validação técnica pelo time de dev do cliente.',
    createdAt: '2026-11-06T12:00:00Z',
    updatedAt: new Date().toISOString(),
    lastInteractionAt: new Date().toISOString()
  },
  {
    id: 'lead-5',
    title: 'E-commerce Joalheria Anual',
    contactId: 'cont-5',
    contactName: 'Mariana Duarte',
    contactPhone: '5519971223344',
    company: 'Duarte Joalheria',
    stageId: 'stage-fechado',
    pipelineId: 'pipeline-default',
    value: 8900,
    priority: 'high',
    assignedAgentId: 'user-1',
    assignedAgentName: 'Administrador',
    tags: ['E-commerce', 'Contrato Assinado'],
    notes: 'Pagamento anual confirmado via PIX.',
    createdAt: '2026-11-03T17:00:00Z',
    updatedAt: new Date().toISOString(),
    lastInteractionAt: new Date().toISOString()
  }
];

const INITIAL_AUTOMATIONS: AutomationRule[] = [
  {
    id: 'auto-1',
    title: 'Boas-vindas para novos contatos',
    description: 'Envia mensagem de boas-vindas e cria card no Kanban na etapa "Novo Lead"',
    isActive: true,
    trigger: 'contact_created',
    triggerConfig: {},
    actions: [
      { type: 'send_message', config: { message: 'Olá! Seja bem-vindo à WA Connect. Como podemos te ajudar hoje?' } },
      { type: 'create_lead', config: { pipelineId: 'pipeline-default', stageId: 'stage-novo', initialValue: 2500 } }
    ],
    executionCount: 0,
    lastExecutedAt: undefined
  },
  {
    id: 'auto-2',
    title: 'Palavra-chave #PROPOSTA',
    description: 'Quando o cliente digitar #proposta, enviar proposta comercial e mover lead',
    isActive: true,
    trigger: 'keyword_matched',
    triggerConfig: { keyword: '#proposta' },
    actions: [
      { type: 'move_lead', config: { stageId: 'stage-proposta' } },
      { type: 'add_tag', config: { tag: 'Proposta Solicitada' } }
    ],
    executionCount: 0,
    lastExecutedAt: undefined
  },
  {
    id: 'auto-3',
    title: 'Sincronização com Webhook Externo ao Ganhar Negócio',
    description: 'Dispara evento webhook quando o lead é movido para Fechado Ganho',
    isActive: true,
    trigger: 'lead_stage_changed',
    triggerConfig: { stageId: 'stage-fechado' },
    actions: [
      { type: 'trigger_webhook', config: { event: 'lead.won' } }
    ],
    executionCount: 0,
    lastExecutedAt: undefined
  }
];

const INITIAL_CHATBOT: ChatbotConfig = {
  enabled: true,
  aiEnabled: true,
  aiModel: 'gemini-2.5-flash',
  aiPrompt: 'Você é a Sofia, consultora virtual especialista da WA Connect. Seja cordial, profissional, ágil e responda em português brasileiro de forma concisa. Temos suporte a conexões Baileys. Se o cliente solicitar agendamento, indique nosso formulário de contato.',
  welcomeMessage: 'Olá! Bem-vindo à WA Connect. Como podemos te ajudar hoje?\n\n1️⃣ Conhecer Catálogo de Planos\n2️⃣ Falar com um Atendente Humano\n3️⃣ Suporte Técnico',
  outOfOfficeMessage: 'Nosso horário de atendimento comercial é de segunda a sexta, das 09h às 18h. Deixe sua mensagem ou preencha nosso formulário de contato!',
  businessHours: {
    enabled: true,
    start: '09:00',
    end: '18:00',
    workDays: [1, 2, 3, 4, 5],
    timezone: 'America/Sao_Paulo'
  },
  menuOptions: [
    {
      id: 'opt-1',
      key: '1',
      title: 'Planos e Catálogo',
      response: 'Nossos planos iniciam em R$ 197/mês no modelo Baileys. Deseja que eu envie o catálogo de produtos no chat?'
    },
    {
      id: 'opt-2',
      key: '2',
      title: 'Falar com Atendente',
      response: 'Com certeza! Estou transferindo seu atendimento para nossa equipe agora mesmo.',
      action: 'human_transfer'
    },
    {
      id: 'opt-3',
      key: '3',
      title: 'Suporte Técnico',
      response: 'Para suporte da sua instância Baileys, informe o ID da sua instância.'
    }
  ]
};

const INITIAL_WEBHOOKS: WebhookEndpoint[] = [
  {
    id: 'wh-1',
    url: 'https://webhook.site/waconnect-crm-listener',
    description: 'Integração de Leads com ERP Central',
    events: ['message.received', 'lead.created', 'lead.moved', 'lead.won'],
    secret: 'whsec_982bf7e82194c71e29a9b0c7',
    isActive: true,
    createdAt: '2026-11-01T10:00:00Z',
    lastDeliveryStatus: 200,
    lastDeliveryAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
    failureCount: 0
  }
];

const INITIAL_API_KEYS: ApiKey[] = [
  {
    id: 'key-1',
    name: 'Produção ERP Backend',
    prefix: 'wac_live_89a',
    keyMasked: 'wac_live_89a********************3d1f',
    permissions: ['messages:send', 'contacts:read', 'contacts:write', 'leads:write'],
    createdAt: '2026-11-01T11:00:00Z',
    lastUsedAt: new Date().toISOString()
  }
];

const INITIAL_LOGS: SystemLogEntry[] = [
  {
    id: 'log-1',
    level: 'info',
    module: 'baileys',
    message: 'Plataforma WA Connect inicializada com suporte a conexões Baileys.',
    timestamp: new Date(Date.now() - 1000 * 60 * 240).toISOString()
  },
  {
    id: 'log-2',
    level: 'info',
    module: 'campaign',
    message: 'Sistema de campanhas Baileys carregado.',
    timestamp: new Date(Date.now() - 1000 * 60 * 120).toISOString()
  }
];

class DatabaseService {
  private data: DatabaseSchema;
  private sqliteDb: DatabaseSync;
  private sqlitePath: string;
  private envInfo: PlatformDetectionResult;

  constructor() {
    const engine = initializeSqliteEngine(DATA_DIR, 'waconnect.sqlite');
    this.sqliteDb = engine.sqliteDb;
    this.sqlitePath = engine.dbPath;
    this.envInfo = engine.env;
    this.data = this.loadData();
  }

  private readJsonRows<T>(tableName: string): T[] {
    const rows = this.sqliteDb.prepare(`SELECT data_json FROM ${tableName}`).all() as { data_json: string }[];
    return rows.map((r) => JSON.parse(r.data_json) as T);
  }

  private loadData(): DatabaseSchema {
    try {
      // A database can legitimately contain CRM/auth data before its first
      // WhatsApp instance exists. Never use the instances table as the
      // database-initialization sentinel.
      const persistedTables = [
        'instances', 'contacts', 'conversations', 'messages', 'pipelines',
        'leads', 'automations', 'chatbot_config', 'webhooks', 'webhook_logs',
        'users', 'auth_users', 'auth_sessions', 'api_keys', 'system_logs',
        'products', 'templates', 'flows', 'campaigns'
      ];
      const hasPersistedData = persistedTables.some((table) => {
        const row = this.sqliteDb.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
        return row.count > 0;
      });

      if (hasPersistedData) {
        const chatbotRows = this.sqliteDb
          .prepare(`SELECT data_json FROM chatbot_config WHERE id = 'default'`)
          .get() as { data_json: string } | undefined;

        const instances = this.readJsonRows<WhatsAppInstance>('instances').map((inst) => {
          const isTerminalPersisted = inst.status === 'logged_out' || inst.status === 'error';
          return {
            ...inst,
            status: isTerminalPersisted ? inst.status : ('disconnected' as const),
            qrCode: undefined,
            qrExpiresAt: undefined,
            pairingCode: undefined,
            reconnectAttempt: 0
          };
        });

        const loaded: DatabaseSchema = {
          instances,
          contacts: this.readJsonRows<Contact>('contacts'),
          conversations: this.readJsonRows<Conversation>('conversations'),
          messages: this.readJsonRows<ChatMessage>('messages'),
          pipelines: this.readJsonRows<Pipeline>('pipelines'),
          leads: this.readJsonRows<Lead>('leads'),
          automations: this.readJsonRows<AutomationRule>('automations'),
          chatbot: chatbotRows ? (JSON.parse(chatbotRows.data_json) as ChatbotConfig) : INITIAL_CHATBOT,
          webhooks: this.readJsonRows<WebhookEndpoint>('webhooks'),
          webhookLogs: this.readJsonRows<WebhookLog>('webhook_logs'),
          users: this.readJsonRows<SystemUser>('users'),
          authUsers: this.readJsonRows<AuthUser>('auth_users'),
          authSessions: this.readJsonRows<AuthSession>('auth_sessions'),
          apiKeys: this.readJsonRows<ApiKey>('api_keys'),
          logs: this.readJsonRows<SystemLogEntry>('system_logs'),
          products: this.readJsonRows<ProductItem>('products'),
          campaigns: this.readJsonRows<Campaign>('campaigns')
        };
        return loaded;
      }
    } catch (err) {
      // A read/parse/schema error is not an empty database. Stop startup rather
      // than overwrite recoverable production data with demo seed rows.
      console.error('[SQLite] Failed reading persisted database; refusing seed fallback:', err);
      throw new Error('SQLite persisted data could not be read safely. Startup aborted to prevent data loss.');
    }

    const initialData: DatabaseSchema = process.env.NODE_ENV === 'production'
      ? {
          // Production starts with a clean workspace, never demo contacts or
          // pre-approved marketing recipients.
          instances: [],
          contacts: [],
          conversations: [],
          messages: [],
          pipelines: [INITIAL_PIPELINE],
          leads: [],
          automations: [],
          chatbot: { ...INITIAL_CHATBOT, enabled: false, aiEnabled: false },
          webhooks: [],
          webhookLogs: [],
          users: [],
          authUsers: [],
          authSessions: [],
          apiKeys: [],
          logs: [],
          products: [],
          campaigns: []
        }
      : {
          instances: INITIAL_INSTANCES,
          contacts: INITIAL_CONTACTS,
          conversations: INITIAL_CONVERSATIONS,
          messages: INITIAL_MESSAGES,
          pipelines: [INITIAL_PIPELINE],
          leads: INITIAL_LEADS,
          automations: INITIAL_AUTOMATIONS,
          chatbot: INITIAL_CHATBOT,
          webhooks: INITIAL_WEBHOOKS,
          webhookLogs: [],
          users: INITIAL_USERS,
          authUsers: INITIAL_AUTH_USERS,
          authSessions: [],
          apiKeys: INITIAL_API_KEYS,
          logs: INITIAL_LOGS,
          products: INITIAL_PRODUCTS,
          campaigns: INITIAL_CAMPAIGNS
        };

    this.syncAllToSqlite(initialData);
    return initialData;
  }

  private saveData() {
    this.syncAllToSqlite(this.data);
  }

  private syncAllToSqlite(data: DatabaseSchema) {
    try {
      this.sqliteDb.exec('BEGIN IMMEDIATE');

      this.sqliteDb.exec(`
        DELETE FROM instances;
        DELETE FROM contacts;
        DELETE FROM conversations;
        DELETE FROM messages;
        DELETE FROM pipelines;
        DELETE FROM leads;
        DELETE FROM automations;
        DELETE FROM chatbot_config;
        DELETE FROM webhooks;
        DELETE FROM webhook_logs;
        DELETE FROM users;
        DELETE FROM auth_users;
        DELETE FROM auth_sessions;
        DELETE FROM api_keys;
        DELETE FROM system_logs;
        DELETE FROM products;
        DELETE FROM campaigns;
      `);

      const insInstance = this.sqliteDb.prepare(`
        INSERT INTO instances (id, name, provider, phone, status, qr_code, pairing_code, profile_name, profile_pic_url, battery_level, uptime_seconds, created_at, updated_at, last_connected_at, failure_reason, messages_sent, messages_received, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const i of data.instances) {
        insInstance.run(
          i.id,
          i.name || 'Instância WhatsApp',
          i.provider || 'baileys',
          i.phone ?? null,
          i.status || 'disconnected',
          i.qrCode ?? null,
          i.pairingCode ?? null,
          i.profileName ?? null,
          i.profilePicUrl ?? null,
          i.batteryLevel ?? null,
          i.uptimeSeconds ?? 0,
          i.createdAt || new Date().toISOString(),
          i.updatedAt || new Date().toISOString(),
          i.lastConnectedAt ?? null,
          i.failureReason ?? null,
          i.messagesSent ?? 0,
          i.messagesReceived ?? 0,
          JSON.stringify(i)
        );
      }

      const insContact = this.sqliteDb.prepare(`
        INSERT INTO contacts (id, name, phone, email, company, opt_in_status, data_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const c of data.contacts) {
        insContact.run(
          c.id,
          c.name || 'Contato',
          c.phone || '',
          c.email ?? null,
          c.company ?? null,
          c.optInStatus || 'PENDING',
          JSON.stringify(c),
          c.createdAt || new Date().toISOString()
        );
      }

      const insConv = this.sqliteDb.prepare(`
        INSERT INTO conversations (id, instance_id, contact_id, contact_phone, status, is_window_open, data_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const conv of data.conversations) {
        insConv.run(
          conv.id,
          conv.instanceId || '',
          conv.contactId || '',
          conv.contactPhone || '',
          conv.status || 'open',
          conv.isWindowOpen ? 1 : 0,
          JSON.stringify(conv),
          conv.lastMessageTimestamp || new Date().toISOString()
        );
      }

      const insMsg = this.sqliteDb.prepare(`
        INSERT INTO messages (id, conversation_id, instance_id, from_me, type, content, status, timestamp, data_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of data.messages) {
        insMsg.run(
          m.id,
          m.conversationId || '',
          m.instanceId || '',
          m.fromMe ? 1 : 0,
          m.type || 'text',
          m.content || '',
          m.status || 'sent',
          m.timestamp || new Date().toISOString(),
          JSON.stringify(m)
        );
      }

      const insPipe = this.sqliteDb.prepare(`INSERT INTO pipelines (id, name, is_default, data_json) VALUES (?, ?, ?, ?)`);
      for (const p of data.pipelines) {
        insPipe.run(p.id, p.name || 'Funil', p.isDefault ? 1 : 0, JSON.stringify(p));
      }

      const insLead = this.sqliteDb.prepare(`
        INSERT INTO leads (id, title, contact_id, stage_id, value, priority, data_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const l of data.leads) {
        insLead.run(
          l.id,
          l.title || 'Lead',
          l.contactId || '',
          l.stageId || 'stage-novo',
          l.value || 0,
          l.priority || 'medium',
          JSON.stringify(l),
          l.updatedAt || new Date().toISOString()
        );
      }

      const insAuto = this.sqliteDb.prepare(`
        INSERT INTO automations (id, title, is_active, trigger_type, execution_count, data_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const a of data.automations) {
        insAuto.run(a.id, a.title || 'Automação', a.isActive ? 1 : 0, a.trigger || 'message_received', a.executionCount || 0, JSON.stringify(a));
      }

      this.sqliteDb
        .prepare(`INSERT INTO chatbot_config (id, data_json, updated_at) VALUES ('default', ?, ?)`)
        .run(JSON.stringify(data.chatbot), new Date().toISOString());

      const insWh = this.sqliteDb.prepare(`INSERT INTO webhooks (id, url, is_active, data_json) VALUES (?, ?, ?, ?)`);
      for (const w of data.webhooks) {
        insWh.run(w.id, w.url || '', w.isActive ? 1 : 0, JSON.stringify(w));
      }

      const insWhLog = this.sqliteDb.prepare(`
        INSERT INTO webhook_logs (id, webhook_id, event, status_code, timestamp, data_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const wl of data.webhookLogs) {
        insWhLog.run(wl.id, wl.webhookId || '', wl.event || '', wl.statusCode ?? 200, wl.timestamp || new Date().toISOString(), JSON.stringify(wl));
      }

      const insUser = this.sqliteDb.prepare(`INSERT INTO users (id, name, email, role, status, data_json) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const u of data.users) {
        insUser.run(u.id, u.name || '', u.email || '', u.role || 'agent', u.status || 'active', JSON.stringify(u));
      }

      const insAuthUser = this.sqliteDb.prepare(`
        INSERT INTO auth_users (id, name, email, role, status, avatar, password_hash, last_login_at, data_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const u of data.authUsers) {
        insAuthUser.run(
          u.id,
          u.name || '',
          u.email || '',
          u.role || 'agent',
          u.status || 'active',
          u.avatar ?? null,
          u.passwordHash || '',
          u.lastLoginAt ?? null,
          JSON.stringify(u),
          u.createdAt || new Date().toISOString(),
          u.updatedAt || new Date().toISOString()
        );
      }

      const insAuthSession = this.sqliteDb.prepare(`
        INSERT INTO auth_sessions (id, user_id, token, refresh_token, expires_at, data_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const s of data.authSessions) {
        insAuthSession.run(
          s.id,
          s.userId,
          s.token,
          s.refreshToken,
          s.expiresAt,
          JSON.stringify(s),
          s.createdAt || new Date().toISOString()
        );
      }

      const insKey = this.sqliteDb.prepare(`INSERT INTO api_keys (id, name, prefix, key_masked, data_json) VALUES (?, ?, ?, ?, ?)`);
      for (const k of data.apiKeys) {
        insKey.run(k.id, k.name || '', k.prefix || '', k.keyMasked || '', JSON.stringify(k));
      }

      const insLog = this.sqliteDb.prepare(`INSERT INTO system_logs (id, level, module, message, timestamp, data_json) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const lg of data.logs) {
        insLog.run(lg.id, lg.level || 'info', lg.module || 'crm', lg.message || '', lg.timestamp || new Date().toISOString(), JSON.stringify(lg));
      }

      const insProd = this.sqliteDb.prepare(`INSERT INTO products (id, title, sku, price, in_stock, data_json) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const pr of data.products) {
        insProd.run(pr.id, pr.title || '', pr.sku || '', pr.price ?? 0, pr.inStock ? 1 : 0, JSON.stringify(pr));
      }

      const insCamp = this.sqliteDb.prepare(`INSERT INTO campaigns (id, name, status, instance_id, data_json) VALUES (?, ?, ?, ?, ?)`);
      for (const cp of data.campaigns) {
        insCamp.run(cp.id, cp.name || '', cp.status || 'draft', cp.instanceId || '', JSON.stringify(cp));
      }

      this.sqliteDb.exec('COMMIT');
    } catch (err) {
      try { this.sqliteDb.exec('ROLLBACK'); } catch { /* ignore */ }
      console.error('[SQLite] Error persisting state:', err);
      throw err;
    }
  }

  // --- Instances ---
  getInstances(): WhatsAppInstance[] {
    return this.data.instances;
  }

  getInstance(id: string): WhatsAppInstance | undefined {
    return this.data.instances.find(i => i.id === id);
  }

  createInstance(params: {
    name: string;
    provider?: 'baileys';
    id?: string;
    phone?: string;
  }): WhatsAppInstance {
    const trimmedName = params.name.trim();
    if (!trimmedName || trimmedName.length < 2) {
      throw new Error('Nome da instância deve ter pelo menos 2 caracteres.');
    }

    // Evita nome duplicado
    const existing = this.data.instances.find(i => i.name.toLowerCase() === trimmedName.toLowerCase());
    if (existing) {
      throw new Error(`Já existe uma instância chamada "${existing.name}".`);
    }

    const id = params.id || `inst-baileys-${Date.now().toString(36)}`;
    const instance: WhatsAppInstance = {
      id,
      name: trimmedName,
      provider: 'baileys',
      phone: params.phone,
      status: 'disconnected',
      uptimeSeconds: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messagesSent: 0,
      messagesReceived: 0
    };
    this.data.instances.push(instance);
    this.saveData();
    this.addLog('info', 'baileys', `Nova instância criada: ${trimmedName} (${id})`);
    return instance;
  }

  updateInstance(id: string, updates: Partial<WhatsAppInstance>): WhatsAppInstance | null {
    const idx = this.data.instances.findIndex(i => i.id === id);
    if (idx === -1) return null;
    this.data.instances[idx] = {
      ...this.data.instances[idx],
      ...updates,
      updatedAt: new Date().toISOString()
    };
    this.saveData();
    return this.data.instances[idx];
  }

  deleteInstance(id: string): boolean {
    const lenBefore = this.data.instances.length;
    this.data.instances = this.data.instances.filter(i => i.id !== id);
    if (this.data.instances.length !== lenBefore) {
      this.saveData();
      this.addLog('info', 'baileys', `Instância removida: ${id}`);
      return true;
    }
    return false;
  }

  // --- Contacts ---
  getContacts(): Contact[] {
    return this.data.contacts;
  }

  getContact(id: string): Contact | undefined {
    return this.data.contacts.find(c => c.id === id);
  }

  createContact(data: Partial<Contact> & { name: string; phone: string }): Contact {
    const contact: Contact = {
      id: `cont-${Date.now().toString(36)}`,
      name: data.name,
      phone: data.phone.startsWith('LID:') || data.phone.includes('@') ? data.phone : data.phone.replace(/\D/g, ''),
      whatsappJid: data.whatsappJid || (data.phone.includes('@') ? data.phone : undefined),
      email: data.email,
      company: data.company,
      avatar: data.avatar || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(data.name)}`,
      tags: data.tags || ['Novo'],
      notes: data.notes || '',
      source: data.source || 'Manual',
      assignedAgentId: data.assignedAgentId || 'user-2',
      // Creating/importing a contact is not proof of marketing consent.
      optInStatus: data.optInStatus || 'PENDING',
      optInDate: data.optInStatus === 'OPT_IN' ? (data.optInDate || new Date().toISOString()) : undefined,
      optInSource: data.optInStatus === 'OPT_IN' ? (data.optInSource || 'Explicit consent') : undefined,
      createdAt: new Date().toISOString(),
      lastInteractionAt: new Date().toISOString()
    };
    this.data.contacts.unshift(contact);
    this.saveData();
    return contact;
  }

  updateContact(id: string, updates: Partial<Contact>): Contact | null {
    const idx = this.data.contacts.findIndex(c => c.id === id);
    if (idx === -1) return null;
    this.data.contacts[idx] = { ...this.data.contacts[idx], ...updates };
    this.saveData();
    return this.data.contacts[idx];
  }

  deleteContact(id: string): boolean {
    const initialLen = this.data.contacts.length;
    this.data.contacts = this.data.contacts.filter(c => c.id !== id);
    if (this.data.contacts.length !== initialLen) {
      this.saveData();
      return true;
    }
    return false;
  }

  // --- Conversations ---
  getConversations(): Conversation[] {
    const now = Date.now();
    return this.data.conversations.map(conv => {
      let isWindowOpen = true;
      if (conv.lastCustomerMessageAt) {
        const lastMsgTime = new Date(conv.lastCustomerMessageAt).getTime();
        const diffHours = (now - lastMsgTime) / (1000 * 60 * 60);
        isWindowOpen = diffHours < 24;
      }
      return { ...conv, isWindowOpen };
    });
  }

  getConversation(id: string): Conversation | undefined {
    return this.getConversations().find(c => c.id === id);
  }

  createOrGetConversation(instanceId: string, contact: Contact): Conversation {
    let conv = this.data.conversations.find(c =>
      c.instanceId === instanceId && (
        c.contactId === contact.id ||
        (contact.whatsappJid && c.whatsappJid === contact.whatsappJid) ||
        c.contactPhone === contact.phone
      )
    );
    if (!conv) {
      const now = new Date();
      const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      conv = {
        id: `conv-${Date.now().toString(36)}`,
        instanceId,
        contactId: contact.id,
        contactName: contact.name,
        contactPhone: contact.phone,
        whatsappJid: contact.whatsappJid,
        contactAvatar: contact.avatar,
        unreadCount: 1,
        status: 'open',
        assignedAgentId: contact.assignedAgentId || 'user-2',
        assignedAgentName: 'Maria Oliveira',
        tags: contact.tags,
        lastMessage: '',
        lastMessageTimestamp: now.toISOString(),
        lastCustomerMessageAt: now.toISOString(),
        windowExpiresAt: expires.toISOString(),
        isWindowOpen: true
      };
      this.data.conversations.unshift(conv);
      this.saveData();
    } else if (contact.whatsappJid && conv.whatsappJid !== contact.whatsappJid) {
      conv.whatsappJid = contact.whatsappJid;
      conv.contactPhone = contact.phone;
      this.saveData();
    }
    return conv;
  }

  updateConversation(id: string, updates: Partial<Conversation>): Conversation | null {
    const idx = this.data.conversations.findIndex(c => c.id === id);
    if (idx === -1) return null;
    this.data.conversations[idx] = { ...this.data.conversations[idx], ...updates };
    this.saveData();
    return this.data.conversations[idx];
  }

  // --- Messages ---
  getMessages(conversationId: string): ChatMessage[] {
    return this.data.messages.filter(m => m.conversationId === conversationId);
  }

  getMessageById(id: string): ChatMessage | undefined {
    return this.data.messages.find(m => m.id === id);
  }

  updateMessageById(id: string, updates: Partial<ChatMessage>): ChatMessage | null {
    const idx = this.data.messages.findIndex(m => m.id === id);
    if (idx === -1) return null;
    const prev = this.data.messages[idx];
    const next = { ...prev, ...updates };
    this.data.messages[idx] = next;

    const wasConfirmedSent = prev.status === 'sent' || prev.status === 'delivered' || prev.status === 'read';
    const isNowConfirmedSent = next.status === 'sent' || next.status === 'delivered' || next.status === 'read';
    if (next.fromMe && !wasConfirmedSent && isNowConfirmedSent) {
      const inst = this.data.instances.find(i => i.id === next.instanceId);
      if (inst) inst.messagesSent++;
    }

    this.saveData();
    return next;
  }

  findMessageByProviderKey(params: {
    instanceId: string;
    providerMessageId: string;
    equivalentJids?: string[];
  }): ChatMessage | null {
    const { instanceId, providerMessageId, equivalentJids } = params;
    const match = this.data.messages.find(m => {
      if (m.instanceId !== instanceId || m.providerMessageId !== providerMessageId) {
        return false;
      }
      if (!equivalentJids || equivalentJids.length === 0 || !m.providerJid) {
        return true;
      }
      return equivalentJids.includes(m.providerJid);
    });
    return match || this.data.messages.find(
      m => m.instanceId === instanceId && m.providerMessageId === providerMessageId
    ) || null;
  }

  updateMessageByProviderKey(params: {
    instanceId: string;
    providerMessageId: string;
    equivalentJids?: string[];
    updates: Partial<ChatMessage>;
  }): ChatMessage | null {
    const existing = this.findMessageByProviderKey(params);
    if (!existing) return null;
    return this.updateMessageById(existing.id, params.updates);
  }

  updateMessageStatusByProviderId(instanceId: string, providerMessageId: string, status: ChatMessage['status']): ChatMessage | null {
    return this.updateMessageByProviderKey({
      instanceId,
      providerMessageId,
      updates: { status }
    });
  }

  findOrCreateContactByIdentity(params: {
    chatJid: string;
    senderPhone?: string;
    displayPhone: string;
    pushName?: string;
  }): Contact {
    const { chatJid, senderPhone, displayPhone, pushName } = params;
    const existing = this.data.contacts.find(c =>
      c.whatsappJid === chatJid ||
      (senderPhone && c.phone === senderPhone) ||
      c.phone === displayPhone
    );

    if (existing) {
      let dirty = false;
      if (!existing.whatsappJid || existing.whatsappJid !== chatJid) {
        existing.whatsappJid = chatJid;
        dirty = true;
      }
      if (senderPhone && existing.phone !== senderPhone) {
        existing.phone = senderPhone;
        dirty = true;
      }
      if (pushName && (existing.name === existing.phone || existing.name.startsWith('Contato '))) {
        existing.name = pushName;
        dirty = true;
      }
      existing.lastInteractionAt = new Date().toISOString();
      if (dirty) {
        this.saveData();
      }
      return existing;
    }

    return this.createContact({
      name: pushName || `Contato ${displayPhone}`,
      phone: senderPhone || displayPhone,
      whatsappJid: chatJid,
      source: 'WhatsApp Baileys',
      optInStatus: 'OPT_IN',
      optInSource: 'WhatsApp Inbound'
    });
  }

  findConversationByTarget(instanceId: string, target: string): Conversation | undefined {
    const normalizedDigits = target.replace(/\D/g, '');
    return this.data.conversations.find(c =>
      c.instanceId === instanceId && (
        c.whatsappJid === target ||
        c.contactPhone === target ||
        (normalizedDigits && c.contactPhone === normalizedDigits)
      )
    );
  }

  saveProviderMessage(params: {
    instanceId: string;
    providerMessageId: string;
    remoteJid: string;
    fromMe: boolean;
    rawMessage: proto.IMessage;
  }): void {
    const rawJson = JSON.stringify(params.rawMessage, BufferJSON.replacer);
    this.sqliteDb.prepare(`
      INSERT INTO wa_provider_messages (instance_id, provider_message_id, remote_jid, from_me, raw_message_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(instance_id, provider_message_id, remote_jid) DO UPDATE SET
        from_me = excluded.from_me,
        raw_message_json = excluded.raw_message_json,
        updated_at = excluded.updated_at
    `).run(
      params.instanceId,
      params.providerMessageId,
      params.remoteJid,
      params.fromMe ? 1 : 0,
      rawJson,
      new Date().toISOString()
    );
  }

  getProviderMessage(instanceId: string, key: WAMessageKey): proto.IMessage | undefined {
    if (!key.id) return undefined;
    const fromMeInt = key.fromMe ? 1 : 0;
    let row: { raw_message_json: string } | undefined;

    if (key.remoteJid) {
      row = this.sqliteDb.prepare(`
        SELECT raw_message_json FROM wa_provider_messages
        WHERE instance_id = ? AND provider_message_id = ? AND remote_jid = ? AND from_me = ?
      `).get(instanceId, key.id, key.remoteJid, fromMeInt) as { raw_message_json: string } | undefined;
    }

    if (!row) {
      row = this.sqliteDb.prepare(`
        SELECT raw_message_json FROM wa_provider_messages
        WHERE instance_id = ? AND provider_message_id = ? AND from_me = ?
        LIMIT 1
      `).get(instanceId, key.id, fromMeInt) as { raw_message_json: string } | undefined;
    }

    if (!row?.raw_message_json) return undefined;
    try {
      return JSON.parse(row.raw_message_json, BufferJSON.reviver) as proto.IMessage;
    } catch {
      return undefined;
    }
  }

  deleteProviderMessagesByInstance(instanceId: string): void {
    this.sqliteDb.prepare('DELETE FROM wa_provider_messages WHERE instance_id = ?').run(instanceId);
  }

  recalculateCampaignStats(campaignId: string): Campaign | null {
    const camp = this.data.campaigns.find(c => c.id === campaignId);
    if (!camp) return null;
    const campMsgs = this.data.messages.filter(m => m.campaignId === campaignId && m.fromMe);
    if (campMsgs.length === 0) return camp;

    const sentCount = campMsgs.filter(m => m.status === 'sent' || m.status === 'delivered' || m.status === 'read').length;
    const deliveredCount = campMsgs.filter(m => m.status === 'delivered' || m.status === 'read').length;
    const readCount = campMsgs.filter(m => m.status === 'read').length;
    const failedCount = campMsgs.filter(m => m.status === 'failed').length;

    return this.updateCampaign(campaignId, {
      sentCount,
      deliveredCount,
      readCount,
      failedCount
    });
  }

  addMessage(message: Omit<ChatMessage, 'id' | 'timestamp'> & { id?: string; timestamp?: string }): ChatMessage {
    const newMsg: ChatMessage = {
      id: message.id || `msg-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: message.timestamp || new Date().toISOString(),
      ...message
    };
    this.data.messages.push(newMsg);

    const conv = this.data.conversations.find(c => c.id === newMsg.conversationId);
    if (conv) {
      conv.lastMessage = newMsg.content || `[${newMsg.type}]`;
      conv.lastMessageTimestamp = newMsg.timestamp;
      if (!newMsg.fromMe) {
        conv.unreadCount = (conv.unreadCount || 0) + 1;
        conv.lastCustomerMessageAt = newMsg.timestamp;
        conv.windowExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        conv.isWindowOpen = true;
      }
    }

    const inst = this.data.instances.find(i => i.id === newMsg.instanceId);
    if (inst) {
      if (newMsg.fromMe && (newMsg.status === 'sent' || newMsg.status === 'delivered' || newMsg.status === 'read')) {
        inst.messagesSent++;
      } else if (!newMsg.fromMe) {
        inst.messagesReceived++;
      }
    }

    this.saveData();
    return newMsg;
  }

  // --- Products Catalog ---
  getProducts(): ProductItem[] {
    return this.data.products;
  }

  getProduct(id: string): ProductItem | undefined {
    return this.data.products.find(p => p.id === id);
  }

  createProduct(data: Omit<ProductItem, 'id'>): ProductItem {
    const newProduct: ProductItem = {
      id: `prod-${Date.now().toString(36)}`,
      ...data
    };
    this.data.products.unshift(newProduct);
    this.saveData();
    this.addLog('info', 'crm', `Novo produto cadastrado no catálogo: ${newProduct.title} (R$ ${newProduct.price})`);
    return newProduct;
  }

  updateProduct(id: string, updates: Partial<ProductItem>): ProductItem | null {
    const idx = this.data.products.findIndex(p => p.id === id);
    if (idx === -1) return null;
    this.data.products[idx] = { ...this.data.products[idx], ...updates };
    this.saveData();
    return this.data.products[idx];
  }

  deleteProduct(id: string): boolean {
    const lenBefore = this.data.products.length;
    this.data.products = this.data.products.filter(p => p.id !== id);
    if (this.data.products.length !== lenBefore) {
      this.saveData();
      return true;
    }
    return false;
  }

  // --- Campaigns (Baileys) ---
  getCampaigns(): Campaign[] {
    return this.data.campaigns;
  }

  createCampaign(campaign: Omit<Campaign, 'id' | 'sentCount' | 'deliveredCount' | 'readCount' | 'failedCount' | 'createdAt'>): Campaign {
    const newCamp: Campaign = {
      id: `camp-${Date.now().toString(36)}`,
      sentCount: 0,
      deliveredCount: 0,
      readCount: 0,
      failedCount: 0,
      createdAt: new Date().toISOString(),
      ...campaign
    };
    this.data.campaigns.unshift(newCamp);
    this.saveData();
    this.addLog('info', 'campaign', `Nova campanha criada: "${newCamp.name}" para ${newCamp.audienceCount} contatos`);
    return newCamp;
  }

  updateCampaign(id: string, updates: Partial<Campaign>): Campaign | null {
    const idx = this.data.campaigns.findIndex(c => c.id === id);
    if (idx === -1) return null;
    this.data.campaigns[idx] = { ...this.data.campaigns[idx], ...updates };
    this.saveData();
    return this.data.campaigns[idx];
  }

  // --- Leads / CRM ---
  getLeads(): Lead[] {
    return this.data.leads;
  }

  getLead(id: string): Lead | undefined {
    return this.data.leads.find(l => l.id === id);
  }

  createLead(leadData: Partial<Lead> & { title: string; stageId: string }): Lead {
    const newLead: Lead = {
      id: `lead-${Date.now().toString(36)}`,
      title: leadData.title,
      contactId: leadData.contactId || 'cont-1',
      contactName: leadData.contactName || 'Contato Novo',
      contactPhone: leadData.contactPhone || '5511999999999',
      contactEmail: leadData.contactEmail,
      company: leadData.company,
      stageId: leadData.stageId,
      pipelineId: leadData.pipelineId || 'pipeline-default',
      value: Number(leadData.value) || 0,
      priority: leadData.priority || 'medium',
      assignedAgentId: leadData.assignedAgentId || 'user-2',
      assignedAgentName: leadData.assignedAgentName || 'Maria Oliveira',
      returnDate: leadData.returnDate,
      tags: leadData.tags || ['Lead'],
      notes: leadData.notes || '',
      productId: leadData.productId,
      productName: leadData.productName,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastInteractionAt: new Date().toISOString()
    };
    this.data.leads.unshift(newLead);
    this.saveData();
    this.addLog('info', 'crm', `Novo lead criado: ${newLead.title} (R$ ${newLead.value})`);
    return newLead;
  }

  updateLead(id: string, updates: Partial<Lead>): Lead | null {
    const idx = this.data.leads.findIndex(l => l.id === id);
    if (idx === -1) return null;
    this.data.leads[idx] = {
      ...this.data.leads[idx],
      ...updates,
      updatedAt: new Date().toISOString()
    };
    this.saveData();
    return this.data.leads[idx];
  }

  moveLeadStage(leadId: string, targetStageId: string): Lead | null {
    const lead = this.data.leads.find(l => l.id === leadId);
    if (!lead) return null;
    const oldStage = lead.stageId;
    lead.stageId = targetStageId;
    lead.updatedAt = new Date().toISOString();
    lead.lastInteractionAt = new Date().toISOString();
    this.saveData();
    this.addLog('info', 'crm', `Lead "${lead.title}" movido da etapa ${oldStage} para ${targetStageId}`);
    return lead;
  }

  deleteLead(id: string): boolean {
    const initialLen = this.data.leads.length;
    this.data.leads = this.data.leads.filter(l => l.id !== id);
    if (this.data.leads.length !== initialLen) {
      this.saveData();
      return true;
    }
    return false;
  }

  // --- Pipelines ---
  getPipelines(): Pipeline[] {
    return this.data.pipelines;
  }

  // --- Automations ---
  getAutomations(): AutomationRule[] {
    return this.data.automations;
  }

  createAutomation(rule: Omit<AutomationRule, 'id' | 'executionCount'>): AutomationRule {
    const newRule: AutomationRule = {
      id: `auto-${Date.now().toString(36)}`,
      executionCount: 0,
      ...rule
    };
    this.data.automations.push(newRule);
    this.saveData();
    return newRule;
  }

  updateAutomation(id: string, updates: Partial<AutomationRule>): AutomationRule | null {
    const idx = this.data.automations.findIndex(a => a.id === id);
    if (idx === -1) return null;
    this.data.automations[idx] = { ...this.data.automations[idx], ...updates };
    this.saveData();
    return this.data.automations[idx];
  }

  deleteAutomation(id: string): boolean {
    const initialLen = this.data.automations.length;
    this.data.automations = this.data.automations.filter(a => a.id !== id);
    if (this.data.automations.length !== initialLen) {
      this.saveData();
      return true;
    }
    return false;
  }

  // --- Chatbot ---
  getChatbotConfig(): ChatbotConfig {
    return this.data.chatbot;
  }

  updateChatbotConfig(updates: Partial<ChatbotConfig>): ChatbotConfig {
    this.data.chatbot = { ...this.data.chatbot, ...updates };
    this.saveData();
    return this.data.chatbot;
  }

  // --- Webhooks ---
  getWebhooks(): WebhookEndpoint[] {
    return this.data.webhooks;
  }

  createWebhook(endpoint: Omit<WebhookEndpoint, 'id' | 'createdAt' | 'failureCount'>): WebhookEndpoint {
    const newWh: WebhookEndpoint = {
      id: `wh-${Date.now().toString(36)}`,
      createdAt: new Date().toISOString(),
      failureCount: 0,
      ...endpoint
    };
    this.data.webhooks.push(newWh);
    this.saveData();
    return newWh;
  }

  updateWebhook(id: string, updates: Partial<WebhookEndpoint>): WebhookEndpoint | null {
    const idx = this.data.webhooks.findIndex(w => w.id === id);
    if (idx === -1) return null;
    this.data.webhooks[idx] = { ...this.data.webhooks[idx], ...updates };
    this.saveData();
    return this.data.webhooks[idx];
  }

  deleteWebhook(id: string): boolean {
    const initialLen = this.data.webhooks.length;
    this.data.webhooks = this.data.webhooks.filter(w => w.id !== id);
    if (this.data.webhooks.length !== initialLen) {
      this.saveData();
      return true;
    }
    return false;
  }

  addWebhookLog(log: Omit<WebhookLog, 'id' | 'timestamp'>): WebhookLog {
    const newLog: WebhookLog = {
      id: `whl-${Date.now().toString(36)}`,
      timestamp: new Date().toISOString(),
      ...log
    };
    this.data.webhookLogs.unshift(newLog);
    if (this.data.webhookLogs.length > 100) this.data.webhookLogs.pop();
    this.saveData();
    return newLog;
  }

  getWebhookLogs(): WebhookLog[] {
    return this.data.webhookLogs;
  }

  // --- Users ---
  getUsers(): SystemUser[] {
    return this.data.users;
  }

  // --- Authentication ---
  getAuthUsers(): AuthUser[] {
    return this.data.authUsers;
  }

  getAuthUser(id: string): AuthUser | undefined {
    return this.data.authUsers.find(u => u.id === id);
  }

  getAuthUserByEmail(email: string): AuthUser | undefined {
    return this.data.authUsers.find(u => u.email === email);
  }

  hasAnyAuthUser(): boolean {
    return this.data.authUsers.length > 0;
  }

  createAuthUser(data: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
    avatar?: string;
    mustChangePassword?: boolean;
  }): AuthUser {
    const user: AuthUser = {
      id: `auth-user-${Date.now().toString(36)}`,
      name: data.name,
      email: data.email,
      role: data.role || 'agent',
      status: 'active',
      avatar: data.avatar,
      passwordHash: hashPassword(data.password),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      mustChangePassword: data.mustChangePassword ?? false
    };
    this.data.authUsers.push(user);
    this.saveData();
    return user;
  }

  updateAuthUser(id: string, updates: Partial<AuthUser>): AuthUser | null {
    const idx = this.data.authUsers.findIndex(u => u.id === id);
    if (idx === -1) return null;
    this.data.authUsers[idx] = { ...this.data.authUsers[idx], ...updates, updatedAt: new Date().toISOString() };
    this.saveData();
    return this.data.authUsers[idx];
  }

  deleteAuthUser(id: string): boolean {
    const initialLen = this.data.authUsers.length;
    this.data.authUsers = this.data.authUsers.filter(u => u.id !== id);
    this.data.authSessions = this.data.authSessions.filter(s => s.userId !== id);
    if (this.data.authUsers.length !== initialLen) {
      this.saveData();
      return true;
    }
    return false;
  }

  verifyPassword(email: string, password: string): AuthUser | null {
    const user = this.getAuthUserByEmail(email);
    if (!user || user.status !== 'active') return null;
    if (!verifyPassword(password, user.passwordHash)) return null;
    return user;
  }

  createAuthSession(userId: string, ipAddress?: string, userAgent?: string): AuthSession {
    const session = this.createAuthSessionNoSave(userId, ipAddress, userAgent);
    this.saveData();
    return session;
  }

  createAuthSessionNoSave(userId: string, ipAddress?: string, userAgent?: string): AuthSession {
    const token = crypto.randomBytes(32).toString('hex');
    const refreshToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(); // 7 days
    const session: AuthSession = {
      id: `auth-session-${Date.now().toString(36)}`,
      userId,
      token,
      refreshToken,
      expiresAt,
      createdAt: new Date().toISOString(),
      ipAddress,
      userAgent
    };
    this.data.authSessions.push(session);
    return session;
  }

  getAuthSession(token: string): AuthSession | undefined {
    return this.data.authSessions.find(s => s.token === token && new Date(s.expiresAt) > new Date());
  }

  getAuthSessionByRefreshToken(refreshToken: string): AuthSession | undefined {
    return this.data.authSessions.find(s => s.refreshToken === refreshToken && new Date(s.expiresAt) > new Date());
  }

  getAuthSessionsByUserId(userId: string): AuthSession[] {
    return this.data.authSessions.filter(s => s.userId === userId && new Date(s.expiresAt) > new Date());
  }

  deleteAuthSession(token: string): boolean {
    const initialLen = this.data.authSessions.length;
    this.data.authSessions = this.data.authSessions.filter(s => s.token !== token);
    if (this.data.authSessions.length !== initialLen) {
      this.saveData();
      return true;
    }
    return false;
  }

  deleteExpiredAuthSessions(): number {
    const now = new Date();
    const initialLen = this.data.authSessions.length;
    this.data.authSessions = this.data.authSessions.filter(s => new Date(s.expiresAt) > now);
    const deleted = initialLen - this.data.authSessions.length;
    if (deleted > 0) this.saveData();
    return deleted;
  }

  updateAuthUserLastLogin(userId: string): void {
    const user = this.data.authUsers.find(u => u.id === userId);
    if (user) {
      user.lastLoginAt = new Date().toISOString();
      this.saveData();
    }
  }

  // --- Api Keys ---
  getApiKeys(): ApiKey[] {
    return this.data.apiKeys;
  }

  createApiKey(name: string, permissions: string[]): { key: string; apiKeyRecord: ApiKey } {
    const rawKey = `wac_live_${crypto.randomBytes(32).toString('hex')}`;
    const prefix = rawKey.substring(0, 12);
    const keyMasked = `${prefix}********************${rawKey.slice(-4)}`;
    const apiKeyRecord: ApiKey = {
      id: `key-${Date.now().toString(36)}`,
      name,
      prefix,
      keyMasked,
      permissions: permissions.length ? permissions : ['*'],
      createdAt: new Date().toISOString(),
      lastUsedAt: new Date().toISOString()
    };
    this.data.apiKeys.push(apiKeyRecord);
    this.saveData();
    return { key: rawKey, apiKeyRecord };
  }

  deleteApiKey(id: string): boolean {
    const initialLen = this.data.apiKeys.length;
    this.data.apiKeys = this.data.apiKeys.filter(k => k.id !== id);
    if (this.data.apiKeys.length !== initialLen) {
      this.saveData();
      return true;
    }
    return false;
  }

  // --- Logs ---
  getLogs(): SystemLogEntry[] {
    return this.data.logs;
  }

  addLog(level: 'info' | 'warn' | 'error', module: SystemLogEntry['module'], message: string, details?: any): SystemLogEntry {
    const log: SystemLogEntry = {
      id: `log-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 5)}`,
      level,
      module,
      message,
      details,
      timestamp: new Date().toISOString()
    };
    this.data.logs.unshift(log);
    if (this.data.logs.length > 200) this.data.logs.pop();
    this.saveData();
    return log;
  }

  // Public method to persist all in-memory changes to SQLite
  persist(): void {
    this.saveData();
  }

  // --- Analytics ---
  getAnalyticsSummary(): AnalyticsSummary {
    const now = new Date();
    const analyticsTimezone = 'America/Sao_Paulo';
    const dateKey = (date: Date) => {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: analyticsTimezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(date);
      const part = (type: string) => parts.find(item => item.type === type)?.value || '';
      return `${part('year')}-${part('month')}-${part('day')}`;
    };
    const todayKey = dateKey(now);

    const validMessages = this.data.messages.filter(message => {
      const timestamp = new Date(message.timestamp);
      return !Number.isNaN(timestamp.getTime());
    });
    const totalSent = validMessages.filter(message => message.fromMe && message.status !== 'failed').length;
    const totalReceived = validMessages.filter(message => !message.fromMe).length;
    const todaySent = validMessages.filter(message =>
      message.fromMe && message.status !== 'failed' && dateKey(new Date(message.timestamp)) === todayKey
    ).length;
    const todayReceived = validMessages.filter(message =>
      !message.fromMe && dateKey(new Date(message.timestamp)) === todayKey
    ).length;

    const openConversations = this.data.conversations.filter(c => c.status === 'open').length;
    const closedConversations = this.data.conversations.filter(c => c.status === 'closed').length;
    const totalLeads = this.data.leads.length;
    const totalPipelineValue = this.data.leads.reduce((acc, lead) => acc + (lead.value || 0), 0);
    const totalContacts = this.data.contacts.length;
    const connectedInstances = this.data.instances.filter(i => i.status === 'connected').length;

    const stages = this.data.pipelines.flatMap(pipeline => pipeline.stages);
    const convertedStageIds = stages
      .filter(stage => /ganh|fechad|conclu/i.test(stage.title))
      .map(stage => stage.id);
    const convertedLeads = this.data.leads.filter(lead => convertedStageIds.includes(lead.stageId)).length;
    const lostStageIds = stages.filter(stage => /perdid|lost|cancelad/i.test(stage.title)).map(stage => stage.id);
    const closedLeadStageIds = new Set([...convertedStageIds, ...lostStageIds]);
    const activeLeads = this.data.leads.filter(lead => !closedLeadStageIds.has(lead.stageId)).length;

    const stageMap: Record<string, { count: number; value: number }> = {};
    stages.forEach(stage => { stageMap[stage.id] = { count: 0, value: 0 }; });
    this.data.leads.forEach(lead => {
      if (stageMap[lead.stageId]) {
        stageMap[lead.stageId].count++;
        stageMap[lead.stageId].value += lead.value || 0;
      }
    });

    const leadsByStage = stages.map(stage => ({
      stageId: stage.id,
      stageName: stage.title,
      count: stageMap[stage.id]?.count || 0,
      value: stageMap[stage.id]?.value || 0
    }));
    const conversionRate = totalLeads > 0 ? Math.round((convertedLeads / totalLeads) * 100) : 0;

    const agentPerformance = this.data.users
      .filter(user => user.role !== 'super_admin')
      .map(user => ({
        agentName: user.name,
        openChats: this.data.conversations.filter(c => c.assignedAgentId === user.id && c.status === 'open').length,
        resolvedChats: this.data.conversations.filter(c => c.assignedAgentId === user.id && c.status === 'closed').length,
        // No per-agent response-time event model exists yet; do not fabricate this metric.
        avgResponseMin: null
      }));

    const localDateParts = new Intl.DateTimeFormat('en-US', {
      timeZone: analyticsTimezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now);
    const localPart = (type: string) => Number(localDateParts.find(item => item.type === type)?.value);
    const localNoonUtc = Date.UTC(localPart('year'), localPart('month') - 1, localPart('day'), 12);
    const dayBuckets = Array.from({ length: 7 }, (_, index) => {
      const day = new Date(localNoonUtc - (6 - index) * 24 * 60 * 60 * 1000);
      const key = dateKey(day);
      return {
        key,
        date: new Intl.DateTimeFormat('pt-BR', { timeZone: analyticsTimezone, weekday: 'short' }).format(day).replace('.', ''),
        sent: 0,
        received: 0
      };
    });
    const bucketByKey = new Map(dayBuckets.map(bucket => [bucket.key, bucket]));
    validMessages.forEach(message => {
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
      activeLeads,
      convertedLeads,
      totalPipelineValue,
      totalContacts,
      connectedInstances,
      todaySent,
      todayReceived,
      conversionRate,
      dailyMessages: dayBuckets.map(({ date, sent, received }) => ({ date, sent, received })),
      leadsByStage,
      agentPerformance
    };
  }

  // --- Runtime JWT Secret (persistent fallback when JWT_SECRET env var is unset) ---
  getOrCreateRuntimeJwtSecret(): string {
    const existing = this.sqliteDb
      .prepare(`SELECT value FROM db_metadata WHERE key = 'jwt_signing_secret'`)
      .get() as { value: string } | undefined;
    if (existing?.value && existing.value.length >= 32) {
      return existing.value;
    }

    const generated = crypto.randomBytes(64).toString('hex');
    this.sqliteDb
      .prepare(`INSERT OR IGNORE INTO db_metadata (key, value, os_type, updated_at) VALUES ('jwt_signing_secret', ?, ?, ?)`)
      .run(generated, this.envInfo.osType, new Date().toISOString());

    const stored = this.sqliteDb
      .prepare(`SELECT value FROM db_metadata WHERE key = 'jwt_signing_secret'`)
      .get() as { value: string } | undefined;
    return stored?.value || generated;
  }

  // --- SQLite Diagnostics & Auto-Installer ---
  getSqliteDiagnostics() {
    return buildSqliteDiagnostics(this.sqliteDb, this.sqlitePath, this.envInfo);
  }

  reinitializeSqlite() {
    applySqliteSchema(this.sqliteDb, this.envInfo);
    this.syncAllToSqlite(this.data);
    this.addLog('info', 'crm', `Banco SQLite reverificado para ambiente ${this.envInfo.osLabel}`);
    return this.getSqliteDiagnostics();
  }
}

export const db = new DatabaseService();
