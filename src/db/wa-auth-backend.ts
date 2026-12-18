import { and, eq, inArray, like, ne } from 'drizzle-orm';
import { BufferJSON } from '@whiskeysockets/baileys';
import { db } from './index.ts';
import { waAuthStates } from './schema.ts';
import {
  CREDS_ENTRY_KEY,
  type RemoteAuthStateBackend,
} from '../server/whatsapp/auth-storage.ts';

export class PostgresAuthStateBackend implements RemoteAuthStateBackend {
  async readEntry(instanceId: string, entryKey: string): Promise<string | null> {
    const rows = await db
      .select({ valueJson: waAuthStates.valueJson })
      .from(waAuthStates)
      .where(and(eq(waAuthStates.instanceId, instanceId), eq(waAuthStates.entryKey, entryKey)))
      .limit(1);
    return rows[0]?.valueJson ?? null;
  }

  async readEntries(instanceId: string, entryKeys: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (entryKeys.length === 0) return map;

    const rows = await db
      .select({ entryKey: waAuthStates.entryKey, valueJson: waAuthStates.valueJson })
      .from(waAuthStates)
      .where(and(eq(waAuthStates.instanceId, instanceId), inArray(waAuthStates.entryKey, entryKeys)));

    for (const row of rows) {
      map.set(row.entryKey, row.valueJson);
    }
    return map;
  }

  async writeEntries(
    instanceId: string,
    entries: Array<{ entryKey: string; valueJson: string | null }>,
  ): Promise<void> {
    if (entries.length === 0) return;

    const now = new Date().toISOString();
    const toDelete = entries.filter((e) => e.valueJson === null).map((e) => e.entryKey);
    const toUpsert = entries.filter((e): e is { entryKey: string; valueJson: string } => e.valueJson !== null);

    if (toDelete.length > 0) {
      await db
        .delete(waAuthStates)
        .where(and(eq(waAuthStates.instanceId, instanceId), inArray(waAuthStates.entryKey, toDelete)));
    }

    for (const item of toUpsert) {
      await db
        .insert(waAuthStates)
        .values({
          instanceId,
          entryKey: item.entryKey,
          valueJson: item.valueJson,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [waAuthStates.instanceId, waAuthStates.entryKey],
          set: {
            valueJson: item.valueJson,
            updatedAt: now,
          },
        });
    }
  }

  async listEntries(
    instanceId: string,
    keyPrefix?: string,
  ): Promise<Array<{ entryKey: string; valueJson: string }>> {
    const rows = keyPrefix
      ? await db
          .select({ entryKey: waAuthStates.entryKey, valueJson: waAuthStates.valueJson })
          .from(waAuthStates)
          .where(and(eq(waAuthStates.instanceId, instanceId), like(waAuthStates.entryKey, `${keyPrefix}%`)))
      : await db
          .select({ entryKey: waAuthStates.entryKey, valueJson: waAuthStates.valueJson })
          .from(waAuthStates)
          .where(eq(waAuthStates.instanceId, instanceId));

    return rows;
  }

  async clearSignalKeys(instanceId: string): Promise<void> {
    await db
      .delete(waAuthStates)
      .where(and(eq(waAuthStates.instanceId, instanceId), ne(waAuthStates.entryKey, CREDS_ENTRY_KEY)));
  }

  async clearInstance(instanceId: string): Promise<void> {
    await db.delete(waAuthStates).where(eq(waAuthStates.instanceId, instanceId));
  }

  async hasRegisteredSession(instanceId: string): Promise<boolean> {
    const raw = await this.readEntry(instanceId, CREDS_ENTRY_KEY);
    if (!raw) return false;
    try {
      const parsed = JSON.parse(raw, BufferJSON.reviver) as {
        me?: { id?: string };
        registered?: boolean;
      };
      return Boolean(parsed?.me?.id || parsed?.registered);
    } catch {
      return false;
    }
  }

  async listRegisteredInstanceIds(): Promise<string[]> {
    const rows = await db
      .select({ instanceId: waAuthStates.instanceId, valueJson: waAuthStates.valueJson })
      .from(waAuthStates)
      .where(eq(waAuthStates.entryKey, CREDS_ENTRY_KEY));

    const ids: string[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.valueJson, BufferJSON.reviver) as {
          me?: { id?: string };
          registered?: boolean;
        };
        if (parsed?.me?.id || parsed?.registered) {
          ids.push(row.instanceId);
        }
      } catch {
        // Skip corrupt entries during listing; opening will explicitly surface CorruptAuthStateError
      }
    }
    return ids;
  }
}

export const pgAuthBackend = new PostgresAuthStateBackend();
