import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import {
  DELIVERY_TO_ORDER_STATUS,
  canTransitionDelivery,
  isOrderBatchEligible,
  type DeliveryBatch,
  type DeliveryStatus,
  type Order,
} from '@ro/shared-types';
import type { AdminActionParsed } from '@ro/validation';
import type { AdminContext } from '../auth/adminAuth';
import { refs } from '../shared/firebase';
import { fail } from '../shared/errors';
import { writeAudit } from '../admin/audit';

const OPEN_BATCH_STATUSES: DeliveryStatus[] = ['pending', 'preparing', 'ready'];

/**
 * Groups every paid, unbatched order of a session by building. Orders join the
 * building's open batch (pending/preparing/ready) or a new batch is created.
 * Safe to run repeatedly: already-batched orders are skipped.
 */
export async function generateDeliveryBatches(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'delivery.generateBatches'>,
) {
  const r = refs(store, ctx.restaurantId);
  return store.runTransaction(async (tx) => {
    const sessionSnap = await tx.get(r.sessions.doc(input.sessionId));
    if (!sessionSnap.exists) throw fail('not-found', 'Session not found.');
    const [ordersSnap, batchesSnap] = await Promise.all([
      tx.get(
        r.orders
          .where('sessionId', '==', input.sessionId)
          .where('paymentStatus', '==', 'paid')
          .where('deliveryBatchId', '==', null),
      ),
      tx.get(r.batches.where('sessionId', '==', input.sessionId)),
    ]);
    const eligible = ordersSnap.docs.filter((d) => {
      const o = d.data() as Order;
      return isOrderBatchEligible(o.orderStatus, o.paymentStatus);
    });
    if (eligible.length === 0) return { batchIds: [] as string[], assignedOrders: 0 };

    const byBuilding = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
    for (const d of eligible) {
      const b = d.get('buildingId') as string;
      byBuilding.set(b, [...(byBuilding.get(b) ?? []), d]);
    }
    const batches = batchesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as DeliveryBatch) }));
    const touched: string[] = [];
    const now = Timestamp.now();

    for (const [buildingId, orders] of byBuilding) {
      const forBuilding = batches.filter((b) => b.buildingId === buildingId);
      const open = forBuilding.find((b) => OPEN_BATCH_STATUSES.includes(b.status));
      const first = orders[0]!.data() as Order;
      const itemCount = orders.reduce((n, o) => n + (o.get('totalItemCount') as number), 0);
      let batchId: string;
      let batchStatus: DeliveryStatus;
      if (open) {
        batchId = open.id;
        batchStatus = open.status;
        tx.update(r.batches.doc(batchId), {
          orderIds: FieldValue.arrayUnion(...orders.map((o) => o.id)),
          orderNumbers: FieldValue.arrayUnion(...orders.map((o) => o.get('orderNumber') as number)),
          orderCount: FieldValue.increment(orders.length),
          totalItemCount: FieldValue.increment(itemCount),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        const sequence = forBuilding.length + 1;
        batchId = `${input.sessionId}_${buildingId}_${sequence}`;
        batchStatus = 'pending';
        tx.create(r.batches.doc(batchId), {
          sessionId: input.sessionId,
          sessionNameSnapshot: String(sessionSnap.get('name')),
          buildingId,
          buildingNameSnapshot: first.buildingNameSnapshot,
          sequence,
          orderIds: orders.map((o) => o.id),
          orderNumbers: orders.map((o) => o.get('orderNumber') as number),
          orderCount: orders.length,
          totalItemCount: itemCount,
          status: 'pending',
          deliveredAt: null,
          deliveredBy: null,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      for (const o of orders) {
        const mirrored = batchStatus === 'pending' ? null : DELIVERY_TO_ORDER_STATUS[batchStatus];
        tx.update(o.ref, {
          deliveryBatchId: batchId,
          ...(mirrored && mirrored !== o.get('orderStatus')
            ? {
                orderStatus: mirrored,
                statusHistory: FieldValue.arrayUnion({ status: mirrored, at: now, by: ctx.uid }),
              }
            : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      touched.push(batchId);
    }
    writeAudit(tx, r, ctx, {
      action: 'delivery.batches_generated',
      targetCollection: 'delivery_batches',
      targetDocumentId: input.sessionId,
      newValues: { batchIds: touched, orderIds: eligible.map((d) => d.id) },
    });
    return { batchIds: touched, assignedOrders: eligible.length };
  });
}

async function readBatchWithOrders(
  tx: FirebaseFirestore.Transaction,
  r: ReturnType<typeof refs>,
  batchId: string,
) {
  const batchRef = r.batches.doc(batchId);
  const snap = await tx.get(batchRef);
  if (!snap.exists) throw fail('not-found', 'Delivery batch not found.');
  const batch = snap.data() as DeliveryBatch;
  const orderSnaps = batch.orderIds.length
    ? await tx.getAll(...batch.orderIds.map((id) => r.orders.doc(id)))
    : [];
  return { batchRef, batch, orderSnaps };
}

export async function updateDeliveryStatus(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'delivery.updateStatus'>,
) {
  const r = refs(store, ctx.restaurantId);
  await store.runTransaction(async (tx) => {
    const { batchRef, batch, orderSnaps } = await readBatchWithOrders(tx, r, input.batchId);
    const check = canTransitionDelivery(batch.status, input.status);
    if (!check.ok) throw fail('failed-precondition', check.reason);
    const orderStatus = DELIVERY_TO_ORDER_STATUS[input.status];
    const now = Timestamp.now();
    tx.update(batchRef, { status: input.status, updatedAt: FieldValue.serverTimestamp() });
    for (const s of orderSnaps) {
      if (!s.exists) continue;
      const o = s.data() as Order;
      if (
        o.paymentStatus !== 'paid' ||
        o.orderStatus === 'cancelled' ||
        o.orderStatus === orderStatus
      )
        continue;
      tx.update(s.ref, {
        orderStatus,
        statusHistory: FieldValue.arrayUnion({ status: orderStatus, at: now, by: ctx.uid }),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    writeAudit(tx, r, ctx, {
      action: 'delivery.batch_status_changed',
      targetCollection: 'delivery_batches',
      targetDocumentId: batchRef.id,
      previousValues: { status: batch.status },
      newValues: { status: input.status },
    });
  });
  return { ok: true as const };
}

/**
 * MARK DELIVERED: performed by the owner after checking the delivery photo in WeChat.
 * Atomic: the batch and every associated order become delivered together, exactly once.
 */
export async function markBatchDelivered(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'delivery.markDelivered'>,
) {
  const r = refs(store, ctx.restaurantId);
  return store.runTransaction(async (tx) => {
    const { batchRef, batch, orderSnaps } = await readBatchWithOrders(tx, r, input.batchId);
    if (batch.status === 'delivered') {
      throw fail('failed-precondition', 'This batch has already been marked delivered.');
    }
    if (batch.orderIds.length === 0) {
      throw fail('failed-precondition', 'This batch has no orders.');
    }
    for (const s of orderSnaps) {
      if (!s.exists) throw fail('failed-precondition', 'An order in this batch no longer exists.');
      const o = s.data() as Order;
      if (o.deliveryBatchId !== batchRef.id) {
        throw fail('failed-precondition', `Order #${o.orderNumber} is not part of this batch.`);
      }
      if (o.paymentStatus !== 'paid') {
        throw fail('failed-precondition', `Order #${o.orderNumber} is not paid.`);
      }
      if (o.orderStatus === 'cancelled' || o.orderStatus === 'delivered') {
        throw fail('failed-precondition', `Order #${o.orderNumber} is ${o.orderStatus}.`);
      }
    }
    const now = Timestamp.now();
    tx.update(batchRef, {
      status: 'delivered',
      deliveredAt: now,
      deliveredBy: ctx.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    for (const s of orderSnaps) {
      tx.update(s.ref, {
        orderStatus: 'delivered',
        deliveredAt: now,
        deliveredBy: ctx.uid,
        statusHistory: FieldValue.arrayUnion({ status: 'delivered', at: now, by: ctx.uid }),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    writeAudit(tx, r, ctx, {
      action: 'delivery.batch_marked_delivered',
      targetCollection: 'delivery_batches',
      targetDocumentId: batchRef.id,
      previousValues: { status: batch.status },
      newValues: {
        status: 'delivered',
        building: batch.buildingNameSnapshot,
        orderIds: batch.orderIds,
        orderNumbers: batch.orderNumbers,
      },
    });
    return { batchId: batchRef.id, ordersUpdated: orderSnaps.length };
  });
}
