import { EventEmitter } from 'events';
import type { BaileysLogger, ProviderLogEvent, WhatsAppDiagnosticsSummary } from './types';

const SENSITIVE_KEY_PATTERN =
  /^(qr|qrcode|creds|credentials|secret|token|password|apikey|api_key|pairingcode|noisekey|signedidentitykey|signedprekey|advsecretkey|signalidentities|session|private|auth)$/i;

const SENSITIVE_SUBSTRING_PATTERN = /(secret|token|password|pairingcode|privatekey|qrcode|signalkey)/i;

export class EventBus extends EventEmitter {
  broadcast(event: string, data: unknown): void {
    this.emit('event', {
      event,
      data,
      timestamp: new Date().toISOString()
    });
  }
}

export function redactSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    if (value.startsWith('data:image/')) {
      return `[REDACTED_DATA_URI:${value.length}chars]`;
    }
    if (value.length > 512) {
      return `${value.slice(0, 120)}...[TRUNCATED:${value.length}chars]`;
    }
    return value;
  }

  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return `[BINARY:${value.byteLength}bytes]`;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message
    };
  }

  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactSensitiveValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k) || SENSITIVE_SUBSTRING_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveValue(v, depth + 1);
      }
    }
    return out;
  }

  return value;
}

export class WhatsAppObservability extends EventEmitter {
  public readonly metrics: WhatsAppDiagnosticsSummary['metrics'] = {
    totalConnectAttempts: 0,
    totalConnectionsOpened: 0,
    totalReconnectsScheduled: 0,
    totalMessagesSent: 0,
    totalMessagesFailed: 0,
    totalMessagesDeliveryUnknown: 0,
    totalReceiptsProcessed: 0
  };

  log(
    level: ProviderLogEvent['level'],
    component: string,
    message: string,
    instanceId?: string,
    details?: Record<string, unknown>
  ): void {
    const sanitizedDetails = details
      ? (redactSensitiveValue(details) as Record<string, unknown>)
      : undefined;

    const entry: ProviderLogEvent = {
      level,
      instanceId,
      component,
      message,
      details: sanitizedDetails,
      timestamp: new Date().toISOString()
    };

    const prefix = instanceId ? `[Baileys:${component}:${instanceId}]` : `[Baileys:${component}]`;
    if (level === 'error') {
      console.error(prefix, message, sanitizedDetails ?? '');
    } else if (level === 'warn') {
      console.warn(prefix, message, sanitizedDetails ?? '');
    } else {
      console.log(prefix, message);
    }

    this.emit('log', entry);
  }
}

export interface BaileysLoggerOptions {
  isAttemptRetired?: () => boolean;
}

export function createBaileysLogger(
  observability: WhatsAppObservability,
  instanceId: string,
  baseContext: Record<string, unknown> = {},
  level: string = process.env.BAILEYS_LOG_LEVEL || 'warn',
  options: BaileysLoggerOptions = {}
): BaileysLogger {
  const rank: Record<string, number> = {
    trace: 10,
    debug: 20,
    info: 30,
    warn: 40,
    error: 50,
    silent: 100
  };

  const shouldLog = (target: string): boolean => {
    const current = rank[level] ?? 40;
    const needed = rank[target] ?? 40;
    return needed >= current;
  };

  const emitLog = (lvl: ProviderLogEvent['level'], obj: unknown, msg?: string) => {
    const payload = typeof obj === 'string' ? { detail: obj } : (obj as Record<string, unknown> | undefined);
    const text = msg || (typeof obj === 'string' ? obj : 'Evento interno Baileys');

    let effectiveLevel = lvl;
    let effectiveText = text;

    if (effectiveLevel === 'error') {
      const fullErrorNode = payload?.fullErrorNode as { attrs?: { code?: unknown } } | undefined;
      const streamErrorCode = fullErrorNode?.attrs?.code !== undefined ? String(fullErrorNode.attrs.code) : undefined;
      const isRetired = Boolean(options.isAttemptRetired?.());

      if (text === 'stream errored out' && streamErrorCode === '515') {
        effectiveLevel = 'warn';
        effectiveText = 'Reinício de stream solicitado pelo servidor WhatsApp (515)';
      } else if (text === 'error in sending keep alive') {
        if (isRetired) {
          effectiveLevel = 'info';
          effectiveText = 'Keep-alive encerrado após fechamento do socket';
        } else {
          effectiveLevel = 'warn';
          effectiveText = 'Keep-alive do socket sem resposta; reconectando sessão';
        }
      } else if (isRetired && (text === 'connection errored' || text.includes('timed out waiting for message'))) {
        effectiveLevel = 'info';
      }
    }

    observability.log(effectiveLevel, 'socket', effectiveText, instanceId, {
      ...baseContext,
      ...(payload || {})
    });
  };

  const logger: BaileysLogger = {
    level,
    child(obj: Record<string, unknown>): BaileysLogger {
      return createBaileysLogger(observability, instanceId, { ...baseContext, ...obj }, level, options);
    },
    trace(obj: unknown, msg?: string) {
      if (shouldLog('trace')) emitLog('info', obj, msg);
    },
    debug(obj: unknown, msg?: string) {
      if (shouldLog('debug')) emitLog('info', obj, msg);
    },
    info(obj: unknown, msg?: string) {
      if (shouldLog('info')) emitLog('info', obj, msg);
    },
    warn(obj: unknown, msg?: string) {
      if (shouldLog('warn')) emitLog('warn', obj, msg);
    },
    error(obj: unknown, msg?: string) {
      if (shouldLog('error')) emitLog('error', obj, msg);
    }
  };

  return logger;
}
