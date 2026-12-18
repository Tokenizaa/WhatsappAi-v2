import { EventEmitter } from 'events';
import type { ChatMessage } from '../../types';
import { AuthStorage, type RemoteAuthStateBackend } from './auth-storage';
import { ConnectionManager, type ConnectionManagerOptions } from './connection-manager';
import { DeliveryTracker } from './delivery-tracker';
import { EventProcessor, type InboundMediaStorage } from './event-processor';
import { MediaService } from './media-service';
import { MessageService, type MessageServiceOptions } from './message-service';
import { WhatsAppObservability } from './observability';
import { RecipientResolver } from './recipient-resolver';
import { ReconnectionManager, type ReconnectionPolicyConfig } from './reconnection-manager';
import { SessionManager } from './session-manager';
import type {
  ConnectionAttemptResult,
  InstanceStateSnapshot,
  IWhatsAppProvider,
  OutboundMessageRecordStore,
  PairingCodeResult,
  ProviderMessagePersistence,
  WhatsAppDiagnosticsSummary,
  WhatsAppOutboundMessageInput,
  WhatsAppProviderEventMap
} from './types';

export interface WhatsAppProviderOptions {
  authDir?: string;
  authBackend?: RemoteAuthStateBackend;
  mediaStorage?: InboundMediaStorage;
  outboundStore: OutboundMessageRecordStore;
  providerMessageStore: ProviderMessagePersistence;
  connectionOptions?: Omit<ConnectionManagerOptions, 'onStateChange'>;
  reconnectionPolicy?: Partial<ReconnectionPolicyConfig>;
  messageOptions?: MessageServiceOptions;
}

export class WhatsAppProvider extends EventEmitter implements IWhatsAppProvider {
  public readonly observability: WhatsAppObservability;
  public readonly authStorage: AuthStorage;
  public readonly recipientResolver: RecipientResolver;
  public readonly sessionManager: SessionManager;
  public readonly reconnectionManager: ReconnectionManager;
  public readonly mediaService: MediaService;
  public readonly deliveryTracker: DeliveryTracker;
  public readonly connectionManager: ConnectionManager;
  public readonly eventProcessor: EventProcessor;
  public readonly messageService: MessageService;

  constructor(options: WhatsAppProviderOptions) {
    super();

    this.observability = new WhatsAppObservability();
    this.observability.on('log', (entry) => this.emit('log', entry));

    this.authStorage = new AuthStorage({
      baseDir: options.authDir,
      remoteBackend: options.authBackend
    });
    this.recipientResolver = new RecipientResolver();
    this.sessionManager = new SessionManager();
    this.reconnectionManager = new ReconnectionManager(options.reconnectionPolicy);
    this.mediaService = new MediaService();

    this.deliveryTracker = new DeliveryTracker(
      options.outboundStore,
      options.providerMessageStore,
      this.recipientResolver,
      this.observability
    );
    this.deliveryTracker.onStatusUpdate((receipt) => {
      this.emit('message.status', receipt);
    });

    this.connectionManager = new ConnectionManager(
      this.authStorage,
      this.sessionManager,
      this.reconnectionManager,
      this.deliveryTracker,
      this.observability,
      {
        ...options.connectionOptions,
        onStateChange: (snapshot) => {
          this.emit('instance.state', snapshot);
        }
      }
    );

    this.eventProcessor = new EventProcessor(
      this.sessionManager,
      this.connectionManager,
      this.deliveryTracker,
      this.recipientResolver,
      this.mediaService,
      this.observability,
      {
        onInboundMessage: (inbound) => this.emit('message.inbound', inbound),
        onLidMapped: (mapping) => this.emit('lid.mapped', mapping)
      },
      options.mediaStorage
    );

    this.connectionManager.setEventProcessor(this.eventProcessor);

    this.messageService = new MessageService(
      this.connectionManager,
      this.sessionManager,
      this.recipientResolver,
      this.mediaService,
      this.deliveryTracker,
      options.outboundStore,
      this.observability,
      options.messageOptions
    );
  }

  async start(): Promise<void> {
    const recovered = await this.connectionManager.recoverPersistedSessions();
    if (recovered.length > 0) {
      this.observability.log(
        'info',
        'provider',
        `Recuperação automática iniciada para ${recovered.length} sessão(ões) persistida(s)`
      );
    }
  }

  async stop(): Promise<void> {
    await this.connectionManager.shutdownAll();
  }

  connect(instanceId: string, options?: { forceQr?: boolean }): Promise<ConnectionAttemptResult> {
    return this.connectionManager.connect(instanceId, options);
  }

  requestPairingCode(instanceId: string, phoneNumber: string): Promise<PairingCodeResult> {
    return this.connectionManager.requestPairingCode(instanceId, phoneNumber);
  }

  disconnect(instanceId: string): Promise<InstanceStateSnapshot> {
    return this.connectionManager.disconnect(instanceId);
  }

  restart(instanceId: string): Promise<ConnectionAttemptResult> {
    return this.connectionManager.restart(instanceId);
  }

  removeInstance(instanceId: string): Promise<void> {
    return this.connectionManager.removeInstance(instanceId);
  }

  sendMessage(input: WhatsAppOutboundMessageInput): Promise<ChatMessage> {
    return this.messageService.sendMessage(input);
  }

  getInstanceState(instanceId: string): InstanceStateSnapshot {
    return this.connectionManager.getState(instanceId);
  }

  getAllInstanceStates(): InstanceStateSnapshot[] {
    return this.connectionManager.getAllStates();
  }

  getActiveSessionCount(): number {
    return this.sessionManager.getActiveCount();
  }

  isConnected(instanceId: string): boolean {
    return this.connectionManager.getState(instanceId).status === 'connected';
  }

  getDiagnostics(): WhatsAppDiagnosticsSummary {
    return {
      providers: ['baileys'],
      activeSockets: this.sessionManager.getActiveCount(),
      connectedInstances: this.sessionManager.getConnectedCount(),
      reconnectPendingCount: this.reconnectionManager.getPendingCount(),
      metrics: { ...this.observability.metrics }
    };
  }

  override on<K extends keyof WhatsAppProviderEventMap>(
    event: K,
    listener: (payload: WhatsAppProviderEventMap[K]) => void
  ): this;
  override on(event: string | symbol, listener: (...args: any[]) => void): this {
    return super.on(event, listener);
  }

  override off<K extends keyof WhatsAppProviderEventMap>(
    event: K,
    listener: (payload: WhatsAppProviderEventMap[K]) => void
  ): this;
  override off(event: string | symbol, listener: (...args: any[]) => void): this {
    return super.off(event, listener);
  }
}
