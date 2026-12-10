import { FieldValue, type Transaction, type WriteBatch } from 'firebase-admin/firestore';
import type { AdminContext } from '../auth/adminAuth';
import type { Refs } from '../shared/firebase';

const REDACTED_KEYS = new Set(['password', 'temporaryPassword', 'token', 'accessToken', 'secret']);

function redact(values: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!values) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (REDACTED_KEYS.has(k)) continue;
    out[k] = v === undefined ? null : v;
  }
  return out;
}

export interface AuditEntry {
  action: string;
  targetCollection: string;
  targetDocumentId: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
}

/** Writes an immutable audit-log entry in the same transaction/batch as the change. */
export function writeAudit(
  writer: Transaction | WriteBatch,
  r: Refs,
  ctx: AdminContext,
  entry: AuditEntry,
): void {
  const ref = r.auditLogs.doc();
  const data = {
    administratorId: ctx.uid,
    administratorEmail: ctx.email,
    action: entry.action,
    targetCollection: entry.targetCollection,
    targetDocumentId: entry.targetDocumentId,
    previousValues: redact(entry.previousValues ?? null),
    newValues: redact(entry.newValues ?? null),
    timestamp: FieldValue.serverTimestamp(),
    requestId: ctx.requestId,
  };
  // Transaction.set and WriteBatch.set share the same call signature.
  (writer as WriteBatch).set(ref, data);
}

/** Returns only the keys whose values differ, as {previous, next} maps. */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { previous: Record<string, unknown>; next: Record<string, unknown> } {
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(after)) {
    if (JSON.stringify(before[k]) !== JSON.stringify(v)) {
      previous[k] = before[k] ?? null;
      next[k] = v;
    }
  }
  return { previous, next };
}
