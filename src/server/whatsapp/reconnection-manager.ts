import { DisconnectReason } from '@whiskeysockets/baileys';
import type { InstanceStatus } from '../../types';

export type DisconnectAction =
  | 'logged_out'
  | 'reconnect_immediate'
  | 'reconnect_backoff'
  | 'qr_expired'
  | 'stop'
  | 'error';

export interface DisconnectClassification {
  action: DisconnectAction;
  nextStatus: InstanceStatus;
  clearAuth: boolean;
  reason: string;
  errorCode?: string;
}

export interface ReconnectionPolicyConfig {
  baseDelayMs: number;
  maxDelayMs: number;
  maxAttempts: number;
  jitterRatio: number;
}

const DEFAULT_POLICY: ReconnectionPolicyConfig = {
  baseDelayMs: 1500,
  maxDelayMs: 60000,
  maxAttempts: 12,
  jitterRatio: 0.2
};

export function extractBoomStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const errObj = error as {
    output?: { statusCode?: unknown };
    statusCode?: unknown;
  };
  if (typeof errObj.output?.statusCode === 'number') {
    return errObj.output.statusCode;
  }
  if (typeof errObj.statusCode === 'number') {
    return errObj.statusCode;
  }
  return undefined;
}

export function classifyDisconnectReason(params: {
  statusCode?: number;
  hasRegisteredCreds: boolean;
  errorMessage?: string;
}): DisconnectClassification {
  const { statusCode, hasRegisteredCreds, errorMessage } = params;

  if (statusCode === DisconnectReason.loggedOut || statusCode === 516) {
    return {
      action: 'logged_out',
      nextStatus: 'logged_out',
      clearAuth: true,
      errorCode: `WA_${statusCode}`,
      reason: 'Sessão encerrada pelo WhatsApp ou aparelho desconectado.'
    };
  }

  if (statusCode === DisconnectReason.connectionReplaced) {
    return {
      action: 'stop',
      nextStatus: 'disconnected',
      clearAuth: false,
      errorCode: 'WA_CONNECTION_REPLACED',
      reason: 'Conexão substituída por outra sessão com as mesmas credenciais.'
    };
  }

  if (statusCode === DisconnectReason.multideviceMismatch) {
    return {
      action: 'error',
      nextStatus: 'error',
      clearAuth: false,
      errorCode: 'WA_MULTIDEVICE_MISMATCH',
      reason: 'Incompatibilidade multi-dispositivo reportada pelo servidor WhatsApp.'
    };
  }

  if (statusCode === DisconnectReason.forbidden) {
    return {
      action: 'error',
      nextStatus: 'error',
      clearAuth: false,
      errorCode: 'WA_FORBIDDEN',
      reason: 'Acesso proibido pelo servidor WhatsApp (403).'
    };
  }

  if (statusCode === DisconnectReason.restartRequired) {
    return {
      action: 'reconnect_immediate',
      nextStatus: 'reconnecting',
      clearAuth: false,
      errorCode: 'WA_RESTART_REQUIRED',
      reason: 'Reinício de stream solicitado pelo servidor WhatsApp (515).'
    };
  }

  if (statusCode === DisconnectReason.timedOut && !hasRegisteredCreds) {
    return {
      action: 'qr_expired',
      nextStatus: 'disconnected',
      clearAuth: false,
      errorCode: 'WA_QR_TIMEOUT',
      reason: 'QR Code expirado sem leitura; gere um novo QR Code para conectar.'
    };
  }

  if (!hasRegisteredCreds && statusCode === DisconnectReason.connectionClosed) {
    return {
      action: 'reconnect_backoff',
      nextStatus: 'reconnecting',
      clearAuth: false,
      errorCode: 'WA_CONNECTION_CLOSED',
      reason: errorMessage || 'Conexão fechada antes da conclusão do pareamento.'
    };
  }

  return {
    action: 'reconnect_backoff',
    nextStatus: 'reconnecting',
    clearAuth: false,
    errorCode: statusCode ? `WA_${statusCode}` : 'WA_TRANSPORT_LOST',
    reason: errorMessage || 'Conexão perdida com o WhatsApp; agendando reconexão automática.'
  };
}

export class ReconnectionManager {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly attempts = new Map<string, number>();
  private readonly policy: ReconnectionPolicyConfig;

  constructor(policy: Partial<ReconnectionPolicyConfig> = {}) {
    this.policy = { ...DEFAULT_POLICY, ...policy };
  }

  computeDelayMs(attempt: number, immediate = false, randomFn: () => number = Math.random): number {
    if (immediate) return 250;
    const exp = Math.min(
      this.policy.maxDelayMs,
      this.policy.baseDelayMs * Math.pow(2, Math.max(0, attempt - 1))
    );
    const spread = exp * this.policy.jitterRatio;
    const offset = (randomFn() * 2 - 1) * spread;
    return Math.max(100, Math.round(exp + offset));
  }

  getAttemptCount(instanceId: string): number {
    return this.attempts.get(instanceId) || 0;
  }

  hasPendingTimer(instanceId: string): boolean {
    return this.timers.has(instanceId);
  }

  getPendingCount(): number {
    return this.timers.size;
  }

  cancel(instanceId: string): void {
    const existing = this.timers.get(instanceId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(instanceId);
    }
  }

  reset(instanceId: string): void {
    this.cancel(instanceId);
    this.attempts.delete(instanceId);
  }

  schedule(params: {
    instanceId: string;
    immediate?: boolean;
    onTrigger: () => Promise<void> | void;
    onExhausted: (attemptCount: number) => void;
  }): { scheduled: boolean; attempt: number; delayMs: number } {
    const { instanceId, immediate = false, onTrigger, onExhausted } = params;
    this.cancel(instanceId);

    const nextAttempt = (this.attempts.get(instanceId) || 0) + 1;
    if (nextAttempt > this.policy.maxAttempts) {
      onExhausted(nextAttempt - 1);
      return { scheduled: false, attempt: nextAttempt - 1, delayMs: 0 };
    }

    this.attempts.set(instanceId, nextAttempt);
    const useImmediateDelay = immediate && nextAttempt <= 3;
    const delayMs = this.computeDelayMs(nextAttempt, useImmediateDelay);

    const timer = setTimeout(() => {
      this.timers.delete(instanceId);
      void Promise.resolve(onTrigger()).catch(() => {
        // Handler reports error via provider state/observability
      });
    }, delayMs);

    if (typeof (timer as any).unref === 'function') {
      (timer as any).unref();
    }

    this.timers.set(instanceId, timer);
    return { scheduled: true, attempt: nextAttempt, delayMs };
  }

  cancelAll(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }
}
