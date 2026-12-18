import makeWASocket, {
  Browsers,
  isJidBroadcast,
  isJidNewsletter,
  type ConnectionState,
  type UserFacingSocketConfig
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { AuthStorage, CorruptAuthStateError, type OpenedAuthSession } from './auth-storage';
import { DeliveryTracker } from './delivery-tracker';
import { EventProcessor } from './event-processor';
import { createBaileysLogger, type WhatsAppObservability } from './observability';
import { extractOwnPhoneFromJid } from './recipient-resolver';
import {
  classifyDisconnectReason,
  extractBoomStatusCode,
  ReconnectionManager
} from './reconnection-manager';
import { SessionManager } from './session-manager';
import type {
  BaileysSocketAdapter,
  BaileysSocketFactory,
  ConnectionAttemptResult,
  InstanceStateSnapshot,
  PairingCodeResult
} from './types';

export interface ConnectionManagerOptions {
  socketFactory?: BaileysSocketFactory;
  qrTtlMs?: number;
  knownInstanceIdsProvider?: () => string[] | Promise<string[]>;
  onStateChange?: (snapshot: InstanceStateSnapshot) => void;
}

const DEFAULT_QR_TTL_MS = 60_000;

export class ConnectionManager {
  private readonly states = new Map<string, InstanceStateSnapshot>();
  private readonly inFlightConnects = new Map<string, Promise<ConnectionAttemptResult>>();
  private readonly socketFactory: BaileysSocketFactory;
  private readonly qrTtlMs: number;
  private readonly knownInstanceIdsProvider?: () => string[] | Promise<string[]>;
  private readonly onStateChange?: (snapshot: InstanceStateSnapshot) => void;
  private eventProcessor?: EventProcessor;
  private isShuttingDown = false;

  constructor(
    private readonly authStorage: AuthStorage,
    private readonly sessionManager: SessionManager,
    private readonly reconnectionManager: ReconnectionManager,
    private readonly deliveryTracker: DeliveryTracker,
    private readonly observability: WhatsAppObservability,
    options: ConnectionManagerOptions = {}
  ) {
    this.socketFactory =
      options.socketFactory ||
      ((config: UserFacingSocketConfig) => makeWASocket(config) as unknown as BaileysSocketAdapter);
    this.qrTtlMs = options.qrTtlMs ?? DEFAULT_QR_TTL_MS;
    this.knownInstanceIdsProvider = options.knownInstanceIdsProvider;
    this.onStateChange = options.onStateChange;
  }

  setEventProcessor(processor: EventProcessor): void {
    this.eventProcessor = processor;
  }

  getState(instanceId: string): InstanceStateSnapshot {
    const existing = this.states.get(instanceId);
    if (existing) {
      return { ...existing };
    }
    return {
      instanceId,
      status: 'disconnected',
      attemptId: this.sessionManager.getCurrentAttemptId(instanceId),
      updatedAt: new Date().toISOString()
    };
  }

  getAllStates(): InstanceStateSnapshot[] {
    return Array.from(this.states.values()).map((s) => ({ ...s }));
  }

  private setState(
    instanceId: string,
    patch: Partial<InstanceStateSnapshot> & { status: InstanceStateSnapshot['status'] }
  ): InstanceStateSnapshot {
    const prev = this.getState(instanceId);
    const shouldClearTransientAuthArtifacts =
      patch.status === 'authenticating' ||
      patch.status === 'connected' ||
      patch.status === 'logged_out' ||
      patch.status === 'disconnected' ||
      patch.status === 'disconnecting' ||
      patch.status === 'error';

    const next: InstanceStateSnapshot = {
      ...prev,
      ...patch,
      instanceId,
      updatedAt: new Date().toISOString()
    };

    if (shouldClearTransientAuthArtifacts) {
      if (patch.qrCode === undefined) next.qrCode = undefined;
      if (patch.qrExpiresAt === undefined) next.qrExpiresAt = undefined;
      if (patch.status !== 'pairing' && patch.pairingCode === undefined) {
        next.pairingCode = undefined;
      }
    }

    this.states.set(instanceId, next);
    this.onStateChange?.({ ...next });
    return { ...next };
  }

  async recoverPersistedSessions(): Promise<string[]> {
    const persistedIds = await this.authStorage.listPersistedInstanceIdsAsync();
    const knownList = this.knownInstanceIdsProvider
      ? await this.knownInstanceIdsProvider()
      : null;
    const knownSet = knownList ? new Set(knownList) : null;

    const recovered: string[] = [];
    for (const instanceId of persistedIds) {
      if (knownSet && !knownSet.has(instanceId)) {
        continue;
      }
      this.setState(instanceId, {
        status: 'initializing',
        failureReason: undefined,
        errorCode: undefined
      });
      recovered.push(instanceId);
      void this.connect(instanceId).catch((err) => {
        this.observability.log(
          'error',
          'recovery',
          `Falha ao recuperar sessão persistida: ${err instanceof Error ? err.message : String(err)}`,
          instanceId
        );
      });
    }
    return recovered;
  }

  async connect(
    instanceId: string,
    options: { forceQr?: boolean } = {}
  ): Promise<ConnectionAttemptResult> {
    if (this.isShuttingDown) {
      throw new Error('Servidor em encerramento; novas conexões bloqueadas.');
    }

    const current = this.getState(instanceId);
    const activeOwner = this.sessionManager.getOwner(instanceId);
    if (current.status === 'connected' && activeOwner) {
      return {
        instanceId,
        status: 'connected',
        attemptId: activeOwner.attemptId
      };
    }

    const existingFlight = this.inFlightConnects.get(instanceId);
    if (existingFlight && !options.forceQr) {
      return existingFlight;
    }

    const shouldForceFreshQr =
      Boolean(options.forceQr) && (current.status === 'pairing' || current.status === 'qrcode');

    // If a live socket already owns an active pairing/connecting attempt, return its snapshot instead of spawning a parallel socket
    if (
      !shouldForceFreshQr &&
      activeOwner &&
      ['initializing', 'connecting', 'qrcode', 'pairing', 'authenticating'].includes(current.status)
    ) {
      return {
        instanceId,
        status: current.status,
        attemptId: activeOwner.attemptId
      };
    }

    return this.launchAttempt(instanceId, { preserveAttemptCount: false });
  }

  private launchAttempt(
    instanceId: string,
    opts: { preserveAttemptCount: boolean }
  ): Promise<ConnectionAttemptResult> {
    const existingFlight = this.inFlightConnects.get(instanceId);
    if (existingFlight) {
      return existingFlight;
    }

    const promise = this.startNewAttempt(instanceId, opts).finally(() => {
      if (this.inFlightConnects.get(instanceId) === promise) {
        this.inFlightConnects.delete(instanceId);
      }
    });

    this.inFlightConnects.set(instanceId, promise);
    return promise;
  }

  private async startNewAttempt(
    instanceId: string,
    opts: { preserveAttemptCount: boolean }
  ): Promise<ConnectionAttemptResult> {
    this.reconnectionManager.cancel(instanceId);
    if (!opts.preserveAttemptCount) {
      this.reconnectionManager.reset(instanceId);
    }

    // Cleanly retire any previous owner without logging out
    await this.sessionManager.retireOwner(instanceId, 'Substituído por nova tentativa de conexão', {
      callLogout: false
    });

    const attemptId = this.sessionManager.allocateAttemptId(instanceId);
    this.observability.metrics.totalConnectAttempts++;

    this.setState(instanceId, {
      status: 'initializing',
      attemptId,
      qrCode: undefined,
      qrExpiresAt: undefined,
      pairingCode: undefined,
      failureReason: undefined,
      errorCode: undefined,
      reconnectAttempt: this.reconnectionManager.getAttemptCount(instanceId)
    });

    const retiredRef = { retired: false };
    let registeredAsOwner = false;
    const logger = createBaileysLogger(
      this.observability,
      instanceId,
      {},
      process.env.BAILEYS_LOG_LEVEL || 'warn',
      {
        isAttemptRetired: () =>
          retiredRef.retired ||
          (registeredAsOwner && !this.sessionManager.isCurrentOwner(instanceId, attemptId))
      }
    );
    let authHandle: OpenedAuthSession;
    try {
      authHandle = await this.authStorage.openSession(instanceId, logger);
    } catch (err) {
      const isCorrupt = err instanceof CorruptAuthStateError;
      const message = err instanceof Error ? err.message : String(err);
      this.setState(instanceId, {
        status: 'error',
        attemptId,
        errorCode: isCorrupt ? 'CORRUPT_AUTH_STATE' : 'AUTH_INIT_FAILED',
        failureReason: message
      });
      this.observability.log('error', 'auth-storage', message, instanceId);
      throw err;
    }

    // Never pass npm package version to makeWASocket({ version }); rely on Baileys default.
    const socket = this.socketFactory({
      auth: authHandle.socketAuthState,
      logger,
      browser: Browsers.ubuntu('Chrome'),
      keepAliveIntervalMs: 45_000,
      connectTimeoutMs: 30_000,
      defaultQueryTimeoutMs: 60_000,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldIgnoreJid: (jid: string) => Boolean(isJidBroadcast(jid) || isJidNewsletter(jid)),
      getMessage: (key) => this.deliveryTracker.getMessage(instanceId, key)
    });

    // Baileys 7.2.2 end() calls ws.removeAllListeners('close') before ws.close(), which orphans
    // pending waitForMessage() keep-alive queries until timeout (35s+ later). Abort them immediately.
    const originalEnd = socket.end.bind(socket);
    socket.end = (error?: Error) => {
      retiredRef.retired = true;
      return originalEnd(error);
    };

    const ws = socket.ws;
    if (
      ws &&
      typeof ws.removeAllListeners === 'function' &&
      typeof ws.emit === 'function' &&
      typeof ws.listenerCount === 'function'
    ) {
      const originalRemoveAllListeners = ws.removeAllListeners.bind(ws);
      let abortedWaiters = false;
      ws.removeAllListeners = (event?: string | symbol) => {
        if ((event === 'close' || event === undefined) && !abortedWaiters) {
          abortedWaiters = true;
          retiredRef.retired = true;
          if (ws.listenerCount!('error') > 0) {
            ws.emit!('error', new Error('Connection Closed'));
          }
        }
        return originalRemoveAllListeners(event);
      };
    }

    this.sessionManager.setOwner({
      instanceId,
      attemptId,
      socket,
      authHandle,
      startedAt: Date.now(),
      isPairingPending: false,
      waiters: [],
      socketReadyWaiters: [],
      isSocketOpenForPairing: Boolean(socket.ws?.isOpen)
    });
    registeredAsOwner = true;

    if (!this.eventProcessor) {
      throw new Error('EventProcessor não inicializado no ConnectionManager.');
    }
    this.eventProcessor.attach(instanceId, attemptId, socket, authHandle);

    const nextState = this.setState(instanceId, {
      status: 'connecting',
      attemptId,
      qrCode: undefined,
      qrExpiresAt: undefined,
      pairingCode: undefined,
      failureReason: undefined,
      errorCode: undefined
    });

    this.observability.log('info', 'connection', `Tentativa de conexão iniciada (attemptId=${attemptId})`, instanceId);

    return {
      instanceId,
      status: nextState.status,
      attemptId
    };
  }

  async requestPairingCode(instanceId: string, rawPhoneNumber: string): Promise<PairingCodeResult> {
    if (this.isShuttingDown) {
      throw new Error('Servidor em encerramento; novas conexões bloqueadas.');
    }

    const digits = String(rawPhoneNumber || '').replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) {
      throw new Error('Informe um número de telefone válido com DDI e DDD (apenas dígitos).');
    }

    const state = this.getState(instanceId);
    if (state.status === 'connected') {
      throw new Error('Esta instância já está conectada.');
    }

    if (await this.authStorage.hasRegisteredSessionAsync(instanceId)) {
      throw new Error('Esta instância já possui credenciais pareadas. Desconecte antes de parear novamente.');
    }

    // Ensure an active connecting socket exists
    let owner = this.sessionManager.getOwner(instanceId);
    if (!owner) {
      await this.connect(instanceId);
      owner = this.sessionManager.getOwner(instanceId);
    }

    if (!owner) {
      throw new Error('Não foi possível inicializar o socket para pareamento.');
    }

    owner.isPairingPending = true;
    const targetAttemptId = owner.attemptId;

    let code: string;
    try {
      await this.sessionManager.waitForSocketReady(instanceId, targetAttemptId, 15000);

      if (!this.sessionManager.isCurrentOwner(instanceId, targetAttemptId)) {
        throw new Error('Tentativa de conexão foi encerrada durante o pareamento.');
      }

      code = await owner.socket.requestPairingCode(digits);

      if (!this.sessionManager.isCurrentOwner(instanceId, targetAttemptId)) {
        throw new Error('Tentativa de conexão expirou após solicitação do código.');
      }
    } catch (err) {
      owner.isPairingPending = false;
      throw err;
    }

    this.setState(instanceId, {
      status: 'pairing',
      attemptId: targetAttemptId,
      pairingCode: code,
      pairingMethod: 'pairing_code',
      qrCode: undefined,
      qrExpiresAt: undefined,
      phone: digits,
      failureReason: undefined,
      errorCode: undefined
    });

    this.observability.log('info', 'connection', 'Código de pareamento emitido para o telefone informado', instanceId);

    return {
      instanceId,
      status: 'pairing',
      pairingCode: code,
      phoneNumber: digits
    };
  }

  async handleConnectionUpdate(
    instanceId: string,
    attemptId: number,
    update: Partial<ConnectionState>
  ): Promise<void> {
    if (!this.sessionManager.isCurrentOwner(instanceId, attemptId)) {
      return;
    }

    const owner = this.sessionManager.getOwner(instanceId);
    if (!owner) return;

    const currentSnapshot = this.getState(instanceId);

    if (update.qr) {
      this.sessionManager.markSocketReadyForPairing(instanceId, attemptId);

      // If pairing by phone code is active, keep pairing state instead of overwriting with QR code
      if (!owner.isPairingPending && currentSnapshot.status !== 'connected') {
        const dataUrl = await QRCode.toDataURL(update.qr);
        if (!this.sessionManager.isCurrentOwner(instanceId, attemptId)) return;

        this.setState(instanceId, {
          status: 'qrcode',
          attemptId,
          qrCode: dataUrl,
          qrExpiresAt: new Date(Date.now() + this.qrTtlMs).toISOString(),
          pairingCode: undefined,
          pairingMethod: 'qr',
          failureReason: undefined,
          errorCode: undefined
        });
        this.observability.log('info', 'connection', 'QR Code gerado e aguardando leitura', instanceId);
      }
    }

    if (
      update.isNewLogin ||
      (update.connection === 'connecting' &&
        (currentSnapshot.status === 'qrcode' || currentSnapshot.status === 'pairing'))
    ) {
      this.setState(instanceId, {
        status: 'authenticating',
        attemptId,
        qrCode: undefined,
        qrExpiresAt: undefined,
        failureReason: undefined,
        errorCode: undefined
      });
      this.observability.log('info', 'connection', 'Pareamento detectado; concluindo autenticação com WhatsApp', instanceId);
    }

    if (update.connection === 'open') {
      this.reconnectionManager.reset(instanceId);
      this.sessionManager.markConnected(instanceId, attemptId);
      this.observability.metrics.totalConnectionsOpened++;

      const userJid = owner.socket.user?.id || owner.authHandle.state.creds.me?.id;
      const profileName = owner.socket.user?.name || owner.authHandle.state.creds.me?.name;
      const ownPhone = extractOwnPhoneFromJid(userJid);

      this.setState(instanceId, {
        status: 'connected',
        attemptId,
        qrCode: undefined,
        qrExpiresAt: undefined,
        pairingCode: undefined,
        phone: ownPhone || currentSnapshot.phone,
        whatsappJid: userJid,
        profileName: profileName || currentSnapshot.profileName,
        lastConnectedAt: new Date().toISOString(),
        failureReason: undefined,
        errorCode: undefined,
        reconnectAttempt: 0
      });

      this.observability.log('info', 'connection', 'Instância WhatsApp conectada e autenticada via Baileys', instanceId);
      return;
    }

    if (update.connection === 'close') {
      const statusCode = extractBoomStatusCode(update.lastDisconnect?.error);
      const errMessage = update.lastDisconnect?.error?.message;
      const hasRegisteredCreds = Boolean(
        owner.authHandle.state.creds.me?.id || owner.authHandle.state.creds.registered
      );

      // Retire this closed socket first without logging out
      await this.sessionManager.retireOwner(instanceId, errMessage || 'Conexão fechada', {
        callLogout: false
      });

      if (this.isShuttingDown) {
        this.setState(instanceId, {
          status: 'disconnected',
          attemptId,
          failureReason: undefined,
          errorCode: undefined
        });
        return;
      }

      const decision = classifyDisconnectReason({
        statusCode,
        hasRegisteredCreds,
        errorMessage: errMessage
      });

      if (decision.action === 'logged_out') {
        this.reconnectionManager.reset(instanceId);
        await this.authStorage.clearAuthState(instanceId);
        this.setState(instanceId, {
          status: 'logged_out',
          attemptId,
          qrCode: undefined,
          qrExpiresAt: undefined,
          pairingCode: undefined,
          pairingMethod: undefined,
          errorCode: decision.errorCode,
          failureReason: decision.reason
        });
        this.observability.log('warn', 'connection', decision.reason, instanceId, { statusCode });
        return;
      }

      if (decision.action === 'reconnect_immediate' || decision.action === 'reconnect_backoff') {
        const immediate = decision.action === 'reconnect_immediate';
        const scheduled = this.reconnectionManager.schedule({
          instanceId,
          immediate,
          onTrigger: async () => {
            if (this.isShuttingDown) return;
            await this.launchAttempt(instanceId, { preserveAttemptCount: true });
          },
          onExhausted: (attempts) => {
            this.setState(instanceId, {
              status: 'error',
              attemptId,
              errorCode: 'RECONNECT_EXHAUSTED',
              failureReason: `Limite de ${attempts} tentativas de reconexão atingido. Reconecte manualmente.`,
              reconnectAttempt: attempts
            });
            this.observability.log(
              'error',
              'reconnection',
              `Reconexão esgotada após ${attempts} tentativas`,
              instanceId
            );
          }
        });

        if (scheduled.scheduled) {
          this.observability.metrics.totalReconnectsScheduled++;
          this.setState(instanceId, {
            status: 'reconnecting',
            attemptId,
            qrCode: undefined,
            qrExpiresAt: undefined,
            errorCode: decision.errorCode,
            failureReason: decision.reason,
            reconnectAttempt: scheduled.attempt
          });
          this.observability.log(
            'warn',
            'reconnection',
            `Reconexão #${scheduled.attempt} agendada em ${scheduled.delayMs}ms (${decision.errorCode || 'UNKNOWN'})`,
            instanceId
          );
        }
        return;
      }

      // qr_expired, stop, error: preserve credentials (clearAuth is false)
      this.reconnectionManager.cancel(instanceId);
      this.setState(instanceId, {
        status: decision.nextStatus,
        attemptId,
        qrCode: undefined,
        qrExpiresAt: undefined,
        pairingCode: undefined,
        errorCode: decision.errorCode,
        failureReason: decision.reason
      });
      this.observability.log(
        decision.nextStatus === 'error' ? 'error' : 'warn',
        'connection',
        decision.reason,
        instanceId,
        { statusCode }
      );
    }
  }

  /**
   * Explicit user disconnect: calls sock.logout() and removes stored credentials.
   */
  async disconnect(instanceId: string): Promise<InstanceStateSnapshot> {
    this.reconnectionManager.reset(instanceId);
    const attemptId = this.sessionManager.getCurrentAttemptId(instanceId);

    this.setState(instanceId, {
      status: 'disconnecting',
      attemptId,
      qrCode: undefined,
      qrExpiresAt: undefined,
      pairingCode: undefined
    });

    await this.sessionManager.retireOwner(instanceId, 'Desconexão explícita solicitada pelo usuário', {
      callLogout: true
    });
    await this.authStorage.clearAuthState(instanceId);

    const snapshot = this.setState(instanceId, {
      status: 'logged_out',
      attemptId: this.sessionManager.getCurrentAttemptId(instanceId),
      qrCode: undefined,
      qrExpiresAt: undefined,
      pairingCode: undefined,
      pairingMethod: undefined,
      errorCode: undefined,
      failureReason: undefined,
      reconnectAttempt: 0
    });

    this.observability.log('info', 'connection', 'Instância desconectada e credenciais removidas', instanceId);
    return snapshot;
  }

  /**
   * Technical restart: closes socket cleanly WITHOUT logout() or deleting credentials, then reconnects.
   */
  async restart(instanceId: string): Promise<ConnectionAttemptResult> {
    this.reconnectionManager.reset(instanceId);
    this.setState(instanceId, {
      status: 'reconnecting',
      attemptId: this.sessionManager.getCurrentAttemptId(instanceId),
      qrCode: undefined,
      qrExpiresAt: undefined,
      pairingCode: undefined,
      failureReason: 'Reinício técnico solicitado'
    });

    await this.sessionManager.retireOwner(instanceId, 'Reinício técnico da conexão', {
      callLogout: false
    });

    return this.connect(instanceId);
  }

  async removeInstance(instanceId: string): Promise<void> {
    this.reconnectionManager.reset(instanceId);
    await this.sessionManager.retireOwner(instanceId, 'Instância removida', { callLogout: true });
    await this.authStorage.clearAuthState(instanceId);
    this.states.delete(instanceId);
  }

  /**
   * Graceful shutdown (SIGTERM/SIGINT): closes sockets and SQLite auth handles WITHOUT calling logout() or deleting credentials.
   */
  async shutdownAll(): Promise<void> {
    this.isShuttingDown = true;
    this.reconnectionManager.cancelAll();
    const ids = this.sessionManager.getAllInstanceIds();
    await Promise.all(
      ids.map(async (id) => {
        await this.sessionManager.retireOwner(id, 'Encerramento gracioso do servidor', {
          callLogout: false
        });
        this.setState(id, {
          status: 'disconnected',
          attemptId: this.sessionManager.getCurrentAttemptId(id)
        });
      })
    );
    await this.authStorage.closeAll();
  }
}
