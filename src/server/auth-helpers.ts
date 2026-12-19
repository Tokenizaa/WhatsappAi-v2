import crypto from 'crypto';
import type { SystemUser, UserRole } from '../types/index.ts';

export const ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  super_admin: ['*'],
  admin: [
    'instances:*',
    'contacts:*',
    'leads:*',
    'campaigns:*',
    'automations:*',
    'chatbot:*',
    'webhooks:*',
    'catalog:*',
    'templates:*',
    'flows:*',
    'users:*',
    'apikeys:*',
    'analytics:*',
    'settings:*',
    'database:*',
    'logs:read',
  ],
  supervisor: [
    'instances:read',
    'contacts:*',
    'leads:*',
    'campaigns:read',
    'automations:read',
    'chatbot:read',
    'webhooks:read',
    'catalog:read',
    'templates:read',
    'flows:read',
    'analytics:read',
    'logs:read',
  ],
  agent: [
    'instances:read',
    'contacts:read',
    'contacts:write',
    'leads:read',
    'leads:write',
    'campaigns:read',
    'chatbot:read',
    'catalog:read',
    'analytics:read',
  ],
};

export function permissionsGrant(perms: string[], resource: string, action: string): boolean {
  return (
    perms.includes('*') ||
    perms.includes(`${resource}:*`) ||
    perms.includes(`${resource}:${action}`)
  );
}

export function roleHasPermission(role: UserRole, resource: string, action: string): boolean {
  return permissionsGrant(ROLE_PERMISSIONS[role] || [], resource, action);
}

export function isPrivilegedRole(role: UserRole): boolean {
  return role === 'super_admin' || role === 'admin' || role === 'supervisor';
}

export function canAccessAssignedRecord(
  user: Pick<SystemUser, 'id' | 'role'>,
  assignedAgentId?: string | null,
): boolean {
  if (isPrivilegedRole(user.role)) return true;
  if (!assignedAgentId || assignedAgentId === '') return true;
  return String(assignedAgentId) === String(user.id);
}

export function canAccessInstanceRecord(
  user: Pick<SystemUser, 'id' | 'role'>,
  ownerUserId?: number | string | null,
): boolean {
  if (isPrivilegedRole(user.role)) return true;
  if (ownerUserId === null || ownerUserId === undefined || ownerUserId === '') return true;
  return String(ownerUserId) === String(user.id);
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function generateApiKeyPair(): {
  rawKey: string;
  prefix: string;
  keyMasked: string;
  keyHash: string;
} {
  const tokenPart = crypto.randomBytes(24).toString('hex');
  const rawKey = `wbk_${tokenPart}`;
  const prefix = rawKey.slice(0, 12);
  const keyMasked = `${rawKey.slice(0, 8)}...${rawKey.slice(-4)}`;
  const keyHash = hashApiKey(rawKey);
  return { rawKey, prefix, keyMasked, keyHash };
}

export function parseAllowedEmails(rawEnv?: string): Set<string> {
  if (!rawEnv) return new Set();
  return new Set(
    rawEnv
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function resolveNewUserPolicy(params: {
  email: string;
  existingUsersCount: number;
  allowedEmailsEnv?: string;
}): { role: UserRole; status: 'active' | 'pending' } {
  if (params.existingUsersCount === 0) {
    return { role: 'super_admin', status: 'active' };
  }
  const allowlist = parseAllowedEmails(params.allowedEmailsEnv);
  if (params.email && allowlist.has(params.email.trim().toLowerCase())) {
    return { role: 'agent', status: 'active' };
  }
  return { role: 'agent', status: 'pending' };
}

export interface SseTicketEntry {
  user: SystemUser;
  uid: string;
  expiresAt: number;
}

export class SseTicketStore {
  private readonly tickets = new Map<string, SseTicketEntry>();

  constructor(private readonly ttlMs = 60_000) {}

  issue(user: SystemUser, uid: string): { ticket: string; expiresInMs: number } {
    this.pruneExpired();
    const ticket = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(ticket, {
      user,
      uid,
      expiresAt: Date.now() + this.ttlMs,
    });
    return { ticket, expiresInMs: this.ttlMs };
  }

  consume(ticket: string): SseTicketEntry | null {
    this.pruneExpired();
    if (!ticket) return null;
    const entry = this.tickets.get(ticket);
    if (!entry) return null;
    this.tickets.delete(ticket);
    if (entry.expiresAt < Date.now()) {
      return null;
    }
    return entry;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [k, v] of this.tickets.entries()) {
      if (v.expiresAt < now) {
        this.tickets.delete(k);
      }
    }
  }
}
