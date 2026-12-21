import { push, ref, runTransaction, serverTimestamp, update } from 'firebase/database';
import type { Database } from 'firebase/database';

interface Reply {
  text: string;
  status: string;
  author: string;
  createdAt: string | number;
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  status: string;
  createdAt: string | number;
  updatedAt?: string | number;
  creatorUid: string;
  revision?: number;
  statusRevision?: number;
  comments?: Reply[] | Record<string, Reply>;
}

export function replies(ticket: Ticket) {
  // Existing records use numeric keys. New comments use Firebase push IDs.
  return Object.entries(ticket.comments ?? {}).filter(([, item]) => item != null)
    .sort(([, a], [, b]) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export function replyToTicket(db: Database, ticket: Ticket, uid: string, text: string,
  selection?: { status: string; revision: number }) {
  const target = ref(db, 'tickets/' + ticket.id);
  const key = push(target).key;
  const status = selection?.status ?? ticket.status;
  const statusChange = selection && status !== ticket.status;
  if (!text.trim() && !statusChange) throw new Error('Enter a reply or change the status.');
  return update(target, {
    ['comments/' + key]: { author: uid, text: text.trim(), status, createdAt: serverTimestamp() },
    updatedAt: serverTimestamp(),
    ...(statusChange ? { status, statusRevision: selection.revision + 1 } : {}),
  });
}

export function validKey(key: string) {
  return key.length > 0 && !/[.#$[\]/]/.test(key) &&
    Array.from(key).every(ch => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127) &&
    !['__proto__', 'constructor', 'prototype'].includes(key) &&
    new TextEncoder().encode(key).length <= 768;
}

export type AssetVersion = number | null;
export const systemFields = new Set(['createdAt', 'createdManually', 'updatedBy', 'updatedAt', 'archivedAt', 'revision']);

export async function saveAsset(db: Database, id: string, uid: string, expected: AssetVersion,
  changes: Record<string, unknown>) {
  if (!validKey(id)) throw new Error('Invalid asset ID.');
  const result = await runTransaction(ref(db, 'monitoring/info/' + id), current => {
    // The initial local cache may be empty. Firebase retries with the server value.
    if (current && (expected === null || (current.revision ?? 0) !== expected || current.archivedAt)) {
      return;
    }
    return {
      ...current, ...changes,
      revision: (expected ?? 0) + 1,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    };
  }, { applyLocally: false });
  if (!result.committed) throw new Error('Asset already exists or changed. Reopen it before saving.');
}

export interface Field { key: string; value: string }

export function assetChanges(original: Record<string, unknown>, fields: Field[]) {
  const changes: Record<string, string | null> = {};
  const seen = new Set<string>();
  for (const field of fields) {
    const key = field.key.trim();
    if (!validKey(key) || systemFields.has(key) || seen.has(key) ||
        (Object.prototype.hasOwnProperty.call(original, key) && typeof original[key] !== 'string')) {
      throw new Error('Use distinct field names without reserved names or Firebase path characters.');
    }
    seen.add(key);
    if (field.value !== (original[key] ?? '')) changes[key] = field.value || null;
  }
  for (const [key, value] of Object.entries(original)) {
    if (!seen.has(key) && typeof value === 'string' && !systemFields.has(key) && validKey(key)) {
      changes[key] = null;
    }
  }
  return changes;
}
