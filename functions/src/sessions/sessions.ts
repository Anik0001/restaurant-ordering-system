import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import {
  computeScheduledSessionStatus,
  type ManualOverride,
  type SessionStatus,
} from '@ro/shared-types';
import type { AdminActionParsed } from '@ro/validation';
import type { AdminContext } from '../auth/adminAuth';
import { refs } from '../shared/firebase';
import { fail } from '../shared/errors';
import { writeAudit } from '../admin/audit';

type SessionFields = AdminActionParsed<'session.create'>;

function toFirestore(fields: SessionFields) {
  return {
    name: fields.name,
    meal: fields.meal,
    openingAt: Timestamp.fromMillis(fields.openingAt),
    closingAt: Timestamp.fromMillis(fields.closingAt),
    deliveryAt: Timestamp.fromMillis(fields.deliveryAt),
    maximumOrders: fields.maximumOrders,
    itemLimits: fields.itemLimits,
    notes: fields.notes,
  };
}

function timing(
  status: SessionStatus,
  manualOverride: ManualOverride,
  f: SessionFields,
  count: number,
) {
  return {
    status,
    manualOverride,
    openingAtMs: f.openingAt,
    closingAtMs: f.closingAt,
    maximumOrders: f.maximumOrders,
    currentOrderCount: count,
  };
}

export async function createSession(
  store: Firestore,
  ctx: AdminContext,
  input: SessionFields,
  nowMs = Date.now(),
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.sessions.doc();
  const batch = store.batch();
  batch.create(ref, {
    ...toFirestore(input),
    status: computeScheduledSessionStatus(timing('scheduled', null, input, 0), nowMs),
    manualOverride: null,
    currentOrderCount: 0,
    itemCounts: {},
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  writeAudit(batch, r, ctx, {
    action: 'session.created',
    targetCollection: 'ordering_sessions',
    targetDocumentId: ref.id,
    newValues: { ...input },
  });
  await batch.commit();
  return { sessionId: ref.id };
}

export async function updateSession(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'session.update'>,
  nowMs = Date.now(),
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.sessions.doc(input.sessionId);
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Session not found.');
    const s = snap.data()!;
    if (s['status'] === 'completed' || s['status'] === 'cancelled') {
      throw fail('failed-precondition', 'Completed or cancelled sessions cannot be edited.');
    }
    const status = computeScheduledSessionStatus(
      timing(s['status'], s['manualOverride'] ?? null, input.fields, s['currentOrderCount'] ?? 0),
      nowMs,
    );
    tx.update(ref, {
      ...toFirestore(input.fields),
      status,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeAudit(tx, r, ctx, {
      action: 'session.updated',
      targetCollection: 'ordering_sessions',
      targetDocumentId: ref.id,
      previousValues: {
        name: s['name'],
        openingAt: (s['openingAt'] as Timestamp).toMillis(),
        closingAt: (s['closingAt'] as Timestamp).toMillis(),
        deliveryAt: (s['deliveryAt'] as Timestamp).toMillis(),
        maximumOrders: s['maximumOrders'],
      },
      newValues: { ...input.fields },
    });
  });
  return { ok: true as const };
}

/**
 * Manual open/close. Closing only blocks NEW checkouts: orders already awaiting payment
 * keep their reservation until they are paid or expire, so a payment in progress is
 * never invalidated by closing the session.
 */
export async function setSessionState(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'session.setState'>,
  nowMs = Date.now(),
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.sessions.doc(input.sessionId);
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Session not found.');
    const s = snap.data()!;
    const prevStatus = s['status'] as SessionStatus;
    if (prevStatus === 'cancelled' || prevStatus === 'completed') {
      throw fail('failed-precondition', `Session is already ${prevStatus}.`);
    }
    let manualOverride: ManualOverride = s['manualOverride'] ?? null;
    let status: SessionStatus;
    switch (input.action) {
      case 'open':
        manualOverride = 'open';
        status = 'open';
        break;
      case 'close':
        manualOverride = 'closed';
        status = 'closed';
        break;
      case 'resume_schedule':
        manualOverride = null;
        status = computeScheduledSessionStatus(
          {
            status: prevStatus,
            manualOverride: null,
            openingAtMs: (s['openingAt'] as Timestamp).toMillis(),
            closingAtMs: (s['closingAt'] as Timestamp).toMillis(),
            maximumOrders: s['maximumOrders'] ?? 0,
            currentOrderCount: s['currentOrderCount'] ?? 0,
          },
          nowMs,
        );
        break;
      case 'cancel':
        status = 'cancelled';
        manualOverride = 'closed';
        break;
      case 'complete':
        status = 'completed';
        manualOverride = 'closed';
        break;
    }
    tx.update(ref, { status, manualOverride, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(tx, r, ctx, {
      action: `session.${input.action === 'open' ? 'opened' : input.action === 'close' ? 'closed' : input.action === 'resume_schedule' ? 'schedule_resumed' : input.action === 'cancel' ? 'cancelled' : 'completed'}`,
      targetCollection: 'ordering_sessions',
      targetDocumentId: ref.id,
      previousValues: { status: prevStatus, manualOverride: s['manualOverride'] ?? null },
      newValues: { status, manualOverride },
    });
  });
  return { ok: true as const };
}

/** Scheduler: keeps the displayed status in step with the schedule (server time). */
export async function syncSessionStatuses(
  store: Firestore,
  restaurantId: string,
  nowMs = Date.now(),
) {
  const r = refs(store, restaurantId);
  const snap = await r.sessions.where('status', 'in', ['scheduled', 'open', 'closed']).get();
  const batch = store.batch();
  let changed = 0;
  for (const doc of snap.docs) {
    const s = doc.data();
    const next = computeScheduledSessionStatus(
      {
        status: s['status'],
        manualOverride: s['manualOverride'] ?? null,
        openingAtMs: (s['openingAt'] as Timestamp).toMillis(),
        closingAtMs: (s['closingAt'] as Timestamp).toMillis(),
        maximumOrders: s['maximumOrders'] ?? 0,
        currentOrderCount: s['currentOrderCount'] ?? 0,
      },
      nowMs,
    );
    if (next !== s['status']) {
      batch.update(doc.ref, { status: next, updatedAt: FieldValue.serverTimestamp() });
      changed++;
    }
  }
  if (changed) await batch.commit();
  return changed;
}
