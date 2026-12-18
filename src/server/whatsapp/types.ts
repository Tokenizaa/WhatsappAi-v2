import type {
  AnyMessageContent,
  BaileysEventMap,
  ConnectionState,
  Contact as BaileysContact,
  MiscMessageGenerationOptions,
  UserFacingSocketConfig,
  WAMessage,
  WAMessageKey,
  proto
} from '@whiskeysockets/baileys';
import type {
  ChatMessage,
  InstanceStatus,
  MessageStatus,
  MessageType
} from '../../types';

export interface InstanceStateSnapshot {
  instanceId: string;
  status: InstanceStatus;
  attemptId: number;
  qrCode?: string;
  qrExpiresAt?: string;
  pairingCode?: string;
  pairingMethod?: 'qr' | 'pairing_code';
  phone?: string;
  whatsappJid?: string;
  profileName?: string;
  reconnectAttempt?: number;
  errorCode?: string;
  failureReason?: string;
  lastConnectedAt?: string;
  updatedAt: string;
}

export interface WhatsAppOutboundMessageInput {
  instanceId: string;
  to: string;
  type: MessageType;
  text?: string;
  mediaUrl?: string;
  fileName?: string;
  interactiveData?: ChatMessage['interactiveData'];
  productData?: ChatMessage['productData'];
  campaignId?: string;
  localMessageId?: string;
}

export interface WhatsAppSendResult {
  localMessageId: string;
  providerMessageId?: string;
  providerJid: string;
  status: MessageStatus;
  deliveryError?: string;
  timestamp: string;
}

export interface WhatsAppInboundMessageEvent {
  instanceId: string;
  providerMessageId: string;
  chatJid: string;
  senderJid: string;
  senderPhone?: string;
  displayPhone: string;
  pushName?: string;
  isGroup: boolean;
  fromMe: boolean;
  type: MessageType;
  content: string;
  mediaUrl?: string;
  fileName?: string;
  fileSize?: string;
  mimetype?: string;
  timestamp: string;
  rawMessage?: proto.IMessage | null;
}

export interface DeliveryReceiptEvent {
  instanceId: string;
  conversationId?: string;
  localMessageId?: string;
  providerMessageId: string;
  providerJid?: string;
  status: MessageStatus;
  timestamp: string;
  error?: string;
  campaignId?: string;
}

export interface ProviderLogEvent {
  level: 'info' | 'warn' | 'error';
  instanceId?: string;
  component: string;
  message: string;
  details?: Record<string, unknown>;
  timestamp: string;
}

export interface WhatsAppProviderEventMap {
  'instance.state': InstanceStateSnapshot;
  'message.inbound': WhatsAppInboundMessageEvent;
  'message.status': DeliveryReceiptEvent;
  'lid.mapped': { instanceId: string; pn: string; lid: string };
  log: ProviderLogEvent;
}

export type BaileysSocketEventProcessor = (
  handler: (events: Partial<BaileysEventMap>) => Promise<void> | void
) => void;

export interface BaileysSocketAdapter {
  readonly user?: BaileysContact;
  readonly ws?: {
    isOpen?: boolean;
    readyState?: number;
    on?: (event: string, listener: (...args: any[]) => void) => unknown;
    off?: (event: string, listener: (...args: any[]) => void) => unknown;
    removeAllListeners?: (event?: string | symbol) => unknown;
    listenerCount?: (event: string | symbol) => number;
    emit?: (event: string | symbol, ...args: unknown[]) => boolean;
  };
  ev: {
    process: BaileysSocketEventProcessor;
  };
  onWhatsApp?: (...phoneNumber: string[]) => Promise<Array<{ jid: string; exists: boolean }> | undefined>;
  updateMediaMessage?: (message: WAMessage) => Promise<WAMessage>;
  sendMessage(
    jid: string,
    content: AnyMessageContent,
    options?: MiscMessageGenerationOptions
  ): Promise<WAMessage | undefined>;
  requestPairingCode(phoneNumber: string, customPairingCode?: string): Promise<string>;
  end(error?: Error): void;
  logout(msg?: string): Promise<void>;
}

export type BaileysSocketFactory = (config: UserFacingSocketConfig) => BaileysSocketAdapter;

export interface ProviderMessagePersistence {
  saveProviderMessage(params: {
    instanceId: string;
    providerMessageId: string;
    remoteJid: string;
    fromMe: boolean;
    rawMessage: proto.IMessage;
  }): Promise<void> | void;
  getProviderMessage(
    instanceId: string,
    key: WAMessageKey
  ): Promise<proto.IMessage | undefined> | proto.IMessage | undefined;
}

export interface OutboundMessageRecordStore {
  createPendingMessage(input: {
    id: string;
    instanceId: string;
    to: string;
    providerJid: string;
    type: MessageType;
    content: string;
    mediaUrl?: string;
    fileName?: string;
    interactiveData?: ChatMessage['interactiveData'];
    productData?: ChatMessage['productData'];
    campaignId?: string;
  }): Promise<ChatMessage> | ChatMessage;
  updateMessageById(
    id: string,
    updates: Partial<ChatMessage>
  ): Promise<ChatMessage | null> | ChatMessage | null;
  updateMessageByProviderKey(params: {
    instanceId: string;
    providerMessageId: string;
    equivalentJids?: string[];
    updates: Partial<ChatMessage>;
  }): Promise<ChatMessage | null> | ChatMessage | null;
  findMessageByProviderKey(params: {
    instanceId: string;
    providerMessageId: string;
    equivalentJids?: string[];
  }): Promise<ChatMessage | null> | ChatMessage | null;
}

export interface ConnectionAttemptResult {
  instanceId: string;
  status: InstanceStatus;
  attemptId: number;
}

export interface PairingCodeResult {
  instanceId: string;
  status: InstanceStatus;
  pairingCode: string;
  phoneNumber: string;
}

export interface WhatsAppDiagnosticsSummary {
  providers: ['baileys'];
  activeSockets: number;
  connectedInstances: number;
  reconnectPendingCount: number;
  metrics: {
    totalConnectAttempts: number;
    totalConnectionsOpened: number;
    totalReconnectsScheduled: number;
    totalMessagesSent: number;
    totalMessagesFailed: number;
    totalMessagesDeliveryUnknown: number;
    totalReceiptsProcessed: number;
  };
}

export interface IWhatsAppProvider {
  start(): Promise<void>;
  stop(): Promise<void>;
  connect(instanceId: string, options?: { forceQr?: boolean }): Promise<ConnectionAttemptResult>;
  requestPairingCode(instanceId: string, phoneNumber: string): Promise<PairingCodeResult>;
  disconnect(instanceId: string): Promise<InstanceStateSnapshot>;
  restart(instanceId: string): Promise<ConnectionAttemptResult>;
  removeInstance(instanceId: string): Promise<void>;
  sendMessage(input: WhatsAppOutboundMessageInput): Promise<ChatMessage>;
  getInstanceState(instanceId: string): InstanceStateSnapshot;
  getAllInstanceStates(): InstanceStateSnapshot[];
  getActiveSessionCount(): number;
  getDiagnostics(): WhatsAppDiagnosticsSummary;
  isConnected(instanceId: string): boolean;
  on<K extends keyof WhatsAppProviderEventMap>(
    event: K,
    listener: (payload: WhatsAppProviderEventMap[K]) => void
  ): void;
  off<K extends keyof WhatsAppProviderEventMap>(
    event: K,
    listener: (payload: WhatsAppProviderEventMap[K]) => void
  ): void;
}

export type PartialConnectionUpdate = Partial<ConnectionState>;
export type BaileysLogger = NonNullable<UserFacingSocketConfig['logger']>;
