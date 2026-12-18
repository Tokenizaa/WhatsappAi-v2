import type { OpenedAuthSession } from './auth-storage';
import type { BaileysSocketAdapter } from './types';

export class ConnectionAttemptConflictError extends Error {
  public readonly code = 'CONNECTION_ATTEMPT_IN_PROGRESS';
  constructor(instanceId: string) {
    super(`Já existe uma tentativa de conexão em andamento para a instância ${instanceId}.`);
    this.name = 'ConnectionAttemptConflictError';
  }
}

export interface SessionOwner {
  instanceId: string;
  attemptId: number;
  socket: BaileysSocketAdapter;
  authHandle: OpenedAuthSession;
  startedAt: number;
  connectedAt?: number;
  isPairingPending: boolean;
  waiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
  }>;
  socketReadyWaiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
  }>;
  isSocketOpenForPairing: boolean;
}

export class SessionManager {
  private readonly owners = new Map<string, SessionOwner>();
  private readonly attemptCounters = new Map<string, number>();
  private readonly transitioning = new Set<string>();

  allocateAttemptId(instanceId: string): number {
    const next = (this.attemptCounters.get(instanceId) || 0) + 1;
    this.attemptCounters.set(instanceId, next);
    return next;
  }

  getCurrentAttemptId(instanceId: string): number {
    return this.attemptCounters.get(instanceId) || 0;
  }

  isTransitioning(instanceId: string): boolean {
    return this.transitioning.has(instanceId);
  }

  setTransitioning(instanceId: string, active: boolean): void {
    if (active) {
      this.transitioning.add(instanceId);
    } else {
      this.transitioning.delete(instanceId);
    }
  }

  getOwner(instanceId: string): SessionOwner | undefined {
    return this.owners.get(instanceId);
  }

  isCurrentOwner(instanceId: string, attemptId: number): boolean {
    const owner = this.owners.get(instanceId);
    return Boolean(owner && owner.attemptId === attemptId);
  }

  setOwner(owner: SessionOwner): void {
    this.owners.set(owner.instanceId, owner);
  }

  markSocketReadyForPairing(instanceId: string, attemptId: number): void {
    const owner = this.owners.get(instanceId);
    if (!owner || owner.attemptId !== attemptId) return;
    owner.isSocketOpenForPairing = true;
    const waiters = owner.socketReadyWaiters.splice(0);
    for (const w of waiters) {
      w.resolve();
    }
  }

  waitForSocketReady(instanceId: string, attemptId: number, timeoutMs = 15000): Promise<void> {
    const owner = this.owners.get(instanceId);
    if (!owner || owner.attemptId !== attemptId) {
      return Promise.reject(new Error('Sessão encerrada antes de abrir conexão para pareamento.'));
    }
    if (owner.isSocketOpenForPairing || owner.socket.ws?.isOpen) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const current = this.owners.get(instanceId);
        if (current) {
          current.socketReadyWaiters = current.socketReadyWaiters.filter((w) => w !== waiter);
        }
        reject(new Error('Tempo limite aguardando abertura do socket para gerar código de pareamento.'));
      }, timeoutMs);

      const waiter = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        }
      };

      owner.socketReadyWaiters.push(waiter);
    });
  }

  markConnected(instanceId: string, attemptId: number): void {
    const owner = this.owners.get(instanceId);
    if (!owner || owner.attemptId !== attemptId) return;
    owner.connectedAt = Date.now();
    owner.isPairingPending = false;
    const waiters = owner.waiters.splice(0);
    for (const w of waiters) {
      w.resolve();
    }
  }

  async retireOwner(
    instanceId: string,
    reason = 'Sessão encerrada ou substituída',
    options: { callLogout?: boolean } = {}
  ): Promise<void> {
    const owner = this.owners.get(instanceId);
    if (!owner) return;

    this.owners.delete(instanceId);
    // Bump attempt counter so any asynchronous callbacks from retired socket are rejected immediately
    this.allocateAttemptId(instanceId);

    const err = new Error(reason);
    for (const waiter of owner.waiters.splice(0)) {
      waiter.reject(err);
    }
    for (const waiter of owner.socketReadyWaiters.splice(0)) {
      waiter.reject(err);
    }

    try {
      if (options.callLogout) {
        await Promise.race([
          owner.socket.logout(reason),
          new Promise<void>((resolve) => setTimeout(resolve, 4000))
        ]);
      }
    } catch {
      // Fall through to end socket cleanly
    }

    try {
      owner.socket.end(undefined);
    } catch {
      // Ignore already closed socket
    }

    try {
      await owner.authHandle.close();
    } catch {
      // Ignore close errors during cleanup
    }
  }

  getActiveCount(): number {
    return this.owners.size;
  }

  getConnectedCount(): number {
    let count = 0;
    for (const owner of this.owners.values()) {
      if (owner.connectedAt) count++;
    }
    return count;
  }

  getAllInstanceIds(): string[] {
    return Array.from(this.owners.keys());
  }
}
