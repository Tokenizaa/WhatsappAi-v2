import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser, getUserByUid, mapDbUserToSystemUser, type DbUserRecord } from '../db/users.ts';
import { pgRepo } from '../db/repository.ts';
import {
  SseTicketStore,
  hashApiKey,
  permissionsGrant,
  roleHasPermission,
} from '../server/auth-helpers.ts';
import type { SystemUser, UserRole } from '../types/index.ts';

export const sseTicketStore = new SseTicketStore(60_000);

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  auth?: {
    user: SystemUser;
    dbUser?: DbUserRecord;
    uid: string;
    apiKeyPermissions?: string[];
  };
}

export async function verifyAndSyncFirebaseToken(token: string): Promise<{
  decoded: DecodedIdToken;
  dbUser: DbUserRecord;
  systemUser: SystemUser;
}> {
  const decoded = await adminAuth.verifyIdToken(token);
  let dbUser = await getUserByUid(decoded.uid);
  if (!dbUser) {
    dbUser = await getOrCreateUser({
      uid: decoded.uid,
      email: decoded.email ?? '',
      name: typeof decoded.name === 'string' ? decoded.name : undefined,
      avatar: typeof decoded.picture === 'string' ? decoded.picture : undefined,
    });
  }
  return {
    decoded,
    dbUser,
    systemUser: mapDbUserToSystemUser(dbUser),
  };
}

export function requireAuth(allowedRoles?: UserRole[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Missing token' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Empty token' });
      return;
    }

    // Support scoped API Keys (wbk_...) stored as SHA-256 hashes in PostgreSQL
    if (token.startsWith('wbk_')) {
      // Privileged role-only routes must never accept API keys. API keys are
      // authorized exclusively through requirePermission() and their scopes.
      if (allowedRoles && allowedRoles.length > 0) {
        res.status(403).json({ error: 'Esta rota exige autenticação de usuário Firebase.', code: 'FIREBASE_USER_REQUIRED' });
        return;
      }
      try {
        const keyRecord = await pgRepo.verifyAndTouchApiKey(hashApiKey(token));
        if (!keyRecord) {
          res.status(401).json({ error: 'Unauthorized: Invalid API key' });
          return;
        }
        const apiUser: SystemUser = {
          id: `apikey:${keyRecord.id}`,
          name: `API Key (${keyRecord.name})`,
          email: `${keyRecord.id}@apikey.local`,
          role: 'admin',
          status: 'active',
        };
        if (allowedRoles && !allowedRoles.includes('admin')) {
          res.status(403).json({ error: 'Acesso negado para API key', code: 'FORBIDDEN' });
          return;
        }
        req.auth = {
          user: apiUser,
          uid: apiUser.id,
          apiKeyPermissions: keyRecord.permissions,
        };
        next();
        return;
      } catch (err) {
        console.error('API key verification error:', err);
        res.status(500).json({ error: 'Erro ao validar chave de API' });
        return;
      }
    }

    try {
      const { decoded, dbUser, systemUser } = await verifyAndSyncFirebaseToken(token);
      if (systemUser.status === 'pending') {
        res.status(403).json({
          error: 'Sua conta está aguardando aprovação de um administrador.',
          code: 'PENDING_APPROVAL',
        });
        return;
      }
      if (systemUser.status !== 'active') {
        res.status(403).json({ error: 'Usuário inativo', code: 'FORBIDDEN' });
        return;
      }
      if (allowedRoles && !allowedRoles.includes(systemUser.role)) {
        res.status(403).json({ error: 'Acesso negado', code: 'FORBIDDEN' });
        return;
      }
      req.user = decoded;
      req.auth = { user: systemUser, dbUser, uid: decoded.uid };
      next();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('Database query failed')) {
        console.error('Database error during auth sync:', error);
        res.status(500).json({ error: message });
        return;
      }
      console.error('Error verifying Firebase ID token:', error);
      res.status(401).json({ error: 'Unauthorized: Invalid token' });
      return;
    }
  };
}

export function requirePermission(resource: string, action: string) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'Não autenticado', code: 'UNAUTHORIZED' });
      return;
    }

    const hasPermission = auth.apiKeyPermissions
      ? permissionsGrant(auth.apiKeyPermissions, resource, action)
      : roleHasPermission(auth.user.role, resource, action);

    if (!hasPermission) {
      res.status(403).json({
        error: 'Permissão insuficiente',
        code: 'FORBIDDEN',
        required: `${resource}:${action}`,
      });
      return;
    }
    next();
  };
}
