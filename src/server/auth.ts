import crypto from 'crypto';
import { db } from './db';
import { AuthUser, AuthSession, JWTPayload, UserRole, AuthResponse } from '../types';

let cachedRuntimeJwtSecret: string | null = null;
function getJwtSecret(): string {
  const envSecret = process.env.JWT_SECRET?.trim();
  if (envSecret) return envSecret;
  if (!cachedRuntimeJwtSecret) {
    cachedRuntimeJwtSecret = db.getOrCreateRuntimeJwtSecret();
  }
  return cachedRuntimeJwtSecret;
}

const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_EXPIRY = '7d';

const SALT_LENGTH = 32;
const HASH_LENGTH = 64;
const ITERATIONS = 100000;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const hash = crypto.pbkdf2Sync(password, salt, ITERATIONS, HASH_LENGTH, 'sha256');
  return `${ITERATIONS}:${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function verifyPassword(password: string, hashedPassword: string): boolean {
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

export function generateAccessToken(payload: Omit<JWTPayload, 'iat' | 'exp'>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 15 * 60; // 15 minutes
  const claims = Buffer.from(JSON.stringify({ ...payload, iat: now, exp })).toString('base64url');
  const signature = crypto.createHmac('sha256', getJwtSecret()).update(`${header}.${claims}`).digest('base64url');
  return `${header}.${claims}.${signature}`;
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function verifyToken(token: string): JWTPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, claims, signature] = parts;
    const parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString());
    if (parsedHeader.alg !== 'HS256' || parsedHeader.typ !== 'JWT') return null;

    const expectedSignature = crypto.createHmac('sha256', getJwtSecret()).update(`${header}.${claims}`).digest();
    const providedSignature = Buffer.from(signature, 'base64url');
    if (
      providedSignature.length !== expectedSignature.length ||
      !crypto.timingSafeEqual(providedSignature, expectedSignature)
    ) return null;

    const payload = JSON.parse(Buffer.from(claims, 'base64url').toString()) as JWTPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.sid || !Number.isFinite(payload.exp) || payload.exp <= now) return null;
    if (!Number.isFinite(payload.iat) || payload.iat > now + 60) return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractTokenFromHeader(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7);
}

export interface AuthenticatedRequest {
  user: AuthUser;
  session: AuthSession;
}

export async function authenticateRequest(req: any): Promise<AuthenticatedRequest | null> {
  const token = extractTokenFromHeader(req.headers.authorization);
  if (!token) return null;

  const payload = verifyToken(token);
  if (!payload) return null;

  // The JWT must belong to the exact still-active session that issued it.
  const session = db.getAuthSessionsByUserId(payload.sub).find(s => s.id === payload.sid);
  if (!session) return null;

  const user = db.getAuthUser(payload.sub);
  if (!user || user.status !== 'active') return null;

  return { user, session };
}

export function requireAuth(allowedRoles?: UserRole[]) {
  return async (req: any, res: any, next: any) => {
    const auth = await authenticateRequest(req);
    if (!auth) {
      return res.status(401).json({ error: 'Não autenticado', code: 'UNAUTHORIZED' });
    }
    if (allowedRoles && !allowedRoles.includes(auth.user.role)) {
      return res.status(403).json({ error: 'Acesso negado', code: 'FORBIDDEN' });
    }
    (req as any).auth = auth;
    next();
  };
}

export function requirePermission(resource: string, action: string) {
  return async (req: any, res: any, next: any) => {
    const auth = (req as any).auth;
    if (!auth) {
      return res.status(401).json({ error: 'Não autenticado', code: 'UNAUTHORIZED' });
    }
    // Simple role-based permission check
    const permissions: Record<UserRole, string[]> = {
      super_admin: ['*'],
      admin: ['instances:*', 'contacts:*', 'leads:*', 'campaigns:*', 'automations:*', 'chatbot:*', 'webhooks:*', 'catalog:*', 'templates:*', 'flows:*', 'users:*', 'apikeys:*', 'analytics:*', 'settings:*'],
      supervisor: ['instances:read', 'contacts:*', 'leads:*', 'campaigns:read', 'automations:read', 'chatbot:read', 'webhooks:read', 'catalog:read', 'templates:read', 'flows:read', 'analytics:read'],
      agent: ['instances:read', 'contacts:read', 'contacts:write', 'leads:read', 'leads:write', 'campaigns:read', 'chatbot:read', 'catalog:read', 'analytics:read']
    };
    const userRole = auth.user.role as UserRole;
    const userPerms = permissions[userRole] || [];
    const hasPermission = userPerms.includes('*') || userPerms.includes(`${resource}:*`) || userPerms.includes(`${resource}:${action}`);
    if (!hasPermission) {
      return res.status(403).json({ error: 'Permissão insuficiente', code: 'FORBIDDEN', required: `${resource}:${action}` });
    }
    next();
  };
}

// Rate limiting
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: any, res: any, next: any) => {
    const key = req.ip || req.connection?.remoteAddress || 'unknown';
    const now = Date.now();
    const record = rateLimitMap.get(key);

    if (!record || now > record.resetAt) {
      rateLimitMap.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (record.count >= maxRequests) {
      return res.status(429).json({ error: 'Muitas requisições', code: 'RATE_LIMITED', retryAfter: Math.ceil((record.resetAt - now) / 1000) });
    }

    record.count++;
    next();
  };
}

export { hashPassword as authHashPassword, verifyPassword as authVerifyPassword };