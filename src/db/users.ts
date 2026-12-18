import { and, desc, eq, ilike } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';
import { resolveNewUserPolicy } from '../server/auth-helpers.ts';
import type { SystemUser, UserRole } from '../types/index.ts';

export type DbUserRecord = typeof users.$inferSelect;

function normalizeStatus(status: string | null | undefined): SystemUser['status'] {
  if (status === 'inactive') return 'inactive';
  if (status === 'pending') return 'pending';
  return 'active';
}

function toSystemUser(row: DbUserRecord): SystemUser {
  const validRole: UserRole =
    row.role === 'super_admin' ||
    row.role === 'admin' ||
    row.role === 'supervisor' ||
    row.role === 'agent'
      ? row.role
      : 'agent';
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    role: validRole,
    avatar: row.avatar ?? undefined,
    status: normalizeStatus(row.status),
    invited: row.uid.startsWith('invited:'),
  };
}

export async function getOrCreateUser(params: {
  uid: string;
  email: string;
  name?: string;
  avatar?: string;
}): Promise<DbUserRecord> {
  try {
    const normalizedEmail = (params.email || '').trim().toLowerCase();
    const existingByUid = await db
      .select()
      .from(users)
      .where(eq(users.uid, params.uid))
      .limit(1);

    const displayName =
      params.name?.trim() ||
      (normalizedEmail ? normalizedEmail.split('@')[0] : 'Usuário');

    if (existingByUid.length > 0) {
      const updated = await db
        .update(users)
        .set({
          email: normalizedEmail || existingByUid[0].email,
          name: existingByUid[0].name || displayName,
          avatar: params.avatar ?? existingByUid[0].avatar,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.uid, params.uid))
        .returning();
      return updated[0];
    }

    if (normalizedEmail) {
      const invitedRows = await db
        .select()
        .from(users)
        .where(and(ilike(users.email, normalizedEmail), eq(users.uid, `invited:${normalizedEmail}`)))
        .limit(1);

      if (invitedRows.length > 0) {
        const claimed = await db
          .update(users)
          .set({
            uid: params.uid,
            email: normalizedEmail,
            name: invitedRows[0].name || displayName,
            avatar: params.avatar ?? invitedRows[0].avatar,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(users.id, invitedRows[0].id))
          .returning();
        return claimed[0];
      }
    }

    const existingAny = await db.select({ id: users.id }).from(users).limit(1);
    const policy = resolveNewUserPolicy({
      email: normalizedEmail,
      existingUsersCount: existingAny.length,
      allowedEmailsEnv: process.env.ALLOWED_EMAILS,
    });

    const result = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: normalizedEmail,
        name: displayName,
        role: policy.role,
        status: policy.status,
        avatar: params.avatar ?? null,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          lastLoginAt: new Date(),
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createInvitedUser(params: {
  email: string;
  name: string;
  role: UserRole;
}): Promise<SystemUser> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const displayName = params.name.trim() || normalizedEmail.split('@')[0] || 'Convidado';
  const invitedUid = `invited:${normalizedEmail}`;

  try {
    const existing = await db
      .select()
      .from(users)
      .where(ilike(users.email, normalizedEmail))
      .limit(1);

    if (existing.length > 0) {
      throw new Error('Já existe um usuário ou convite cadastrado para este e-mail.');
    }

    const rows = await db
      .insert(users)
      .values({
        uid: invitedUid,
        email: normalizedEmail,
        name: displayName,
        role: params.role,
        status: 'active',
        avatar: null,
      })
      .returning();

    return toSystemUser(rows[0]);
  } catch (error) {
    if (error instanceof Error && error.message.includes('Já existe um usuário')) {
      throw error;
    }
    console.error('Database user invite failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserByUid(uid: string): Promise<DbUserRecord | null> {
  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database user lookup failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserById(id: number): Promise<DbUserRecord | null> {
  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database user lookup by id failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listSystemUsers(): Promise<SystemUser[]> {
  try {
    const rows = await db.select().from(users).orderBy(desc(users.createdAt));
    return rows.map(toSystemUser);
  } catch (error) {
    console.error('Database user listing failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateUserById(
  id: number,
  updates: { name?: string; email?: string; role?: UserRole; status?: 'active' | 'inactive' | 'pending'; avatar?: string },
): Promise<SystemUser | null> {
  try {
    const rows = await db
      .update(users)
      .set({
        ...(updates.name !== undefined ? { name: updates.name } : {}),
        ...(updates.email !== undefined ? { email: updates.email } : {}),
        ...(updates.role !== undefined ? { role: updates.role } : {}),
        ...(updates.status !== undefined ? { status: updates.status } : {}),
        ...(updates.avatar !== undefined ? { avatar: updates.avatar } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return rows[0] ? toSystemUser(rows[0]) : null;
  } catch (error) {
    console.error('Database user update failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteUserById(id: number): Promise<boolean> {
  try {
    const deleted = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database user deletion failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export function mapDbUserToSystemUser(row: DbUserRecord): SystemUser {
  return toSystemUser(row);
}
