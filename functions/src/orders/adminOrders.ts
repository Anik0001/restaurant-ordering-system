import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { canAdminTransitionOrder, type Order } from '@ro/shared-types';
import { klDateKey, type AdminActionParsed } from '@ro/validation';
import type { AdminContext } from '../auth/adminAuth';
import { writeAudit } from '../admin/audit';
import { refs, type Refs } from '../shared/firebase';
import { fail } from '../shared/errors';
import { readStock, stockUpdatePayload, writeInventoryLog } from '../inventory/stock';
import { releaseUnpaidOrder } from './lifecycle';

/** Removes an order from its delivery batch (on cancellation/refund). */
async function detachFromBatch(
  tx: FirebaseFirestore.Transaction,
  r: Refs,
  order: Order,
  orderId: string,
) {
  if (!order.deliveryBatchId) return null;
  const batchRef = r.batches.doc(order.deliveryBatchId);
  const batchSnap = await tx.get(batchRef);
  if (!batchSnap.exists) return null;
  return () =>
    tx.update(batchRef, {
      orderIds: FieldValue.arrayRemove(orderId),
      orderNumbers: FieldValue.arrayRemove(order.orderNumber),
      orderCount: FieldValue.increment(-1),
      totalItemCount: FieldValue.increment(-order.totalItemCount),
      updatedAt: FieldValue.serverTimestamp(),
    });
}

function sessionRelease(tx: FirebaseFirestore.Transaction, r: Refs, order: Order) {
  const update: Record<string, unknown> = {
    currentOrderCount: FieldValue.increment(-1),
    updatedAt: FieldValue.serverTimestamp(),
  };
  for (const l of order.reservation.items) {
    update[`itemCounts.${l.itemId}`] = FieldValue.increment(-l.quantity);
  }
  tx.update(r.sessions.doc(order.sessionId), update);
}

/** Optional restock of committed (sold) units after a cancellation. Reads first. */
async function planRestock(tx: FirebaseFirestore.Transaction, r: Refs, order: Order) {
  const tracked = order.reservation.items.filter((l) => l.tracked);
  if (tracked.length === 0) return () => undefined;
  const snaps = await tx.getAll(...tracked.map((l) => r.items.doc(l.itemId)));
  return (ctx: AdminContext, orderId: string) => {
    tracked.forEach((line, i) => {
      const s = snaps[i];
      if (!s?.exists) return;
      const stock = readStock(s.data()!);
      const next = {
        ...stock,
        availableQuantity: stock.availableQuantity + line.quantity,
        soldQuantity: Math.max(0, stock.soldQuantity - line.quantity),
      };
      tx.update(s.ref, stockUpdatePayload(next, ctx.uid));
      writeInventoryLog(tx, r, {
        itemId: line.itemId,
        itemName: stock.name,
        previousQuantity: stock.availableQuantity,
        newQuantity: next.availableQuantity,
        type: 'restock_after_cancel',
        reason: `Order #${order.orderNumber} cancelled`,
        administratorId: ctx.uid,
        orderId,
      });
    });
  };
}

export async function updateOrderStatus(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'order.updateStatus'>,
) {
  const r = refs(store, ctx.restaurantId);
  const orderRef = r.orders.doc(input.orderId);

  // Unpaid orders are cancelled through the reservation-release path.
  const pre = await orderRef.get();
  if (!pre.exists) throw fail('not-found', 'Order not found.');
  const preOrder = pre.data() as Order;
  if (preOrder.orderStatus === 'awaiting_payment' && input.status === 'cancelled') {
    const released = await releaseUnpaidOrder(
      store,
      ctx.restaurantId,
      input.orderId,
      input.reason || 'cancelled_by_admin',
      ctx.uid,
    );
    if (!released) throw fail('aborted', 'The order changed. Refresh and try again.');
    const batch = store.batch();
    writeAudit(batch, r, ctx, {
      action: 'order.status_changed',
      targetCollection: 'orders',
      targetDocumentId: input.orderId,
      previousValues: { orderStatus: 'awaiting_payment' },
      newValues: { orderStatus: 'cancelled', reason: input.reason },
    });
    await batch.commit();
    return { ok: true as const };
  }

  await store.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw fail('not-found', 'Order not found.');
    const order = snap.data() as Order;
    const check = canAdminTransitionOrder(order.orderStatus, input.status, order.paymentStatus);
    if (!check.ok) throw fail('failed-precondition', check.reason);
    if (input.status === 'delivered' && order.deliveryBatchId) {
      throw fail(
        'failed-precondition',
        'This order belongs to a delivery batch. Mark the batch delivered instead.',
      );
    }
    const cancelling = input.status === 'cancelled';
    if (cancelling && order.paymentStatus === 'paid' && !input.reason) {
      throw fail('invalid-argument', 'A reason is required to cancel a paid order.');
    }
    const detach = cancelling ? await detachFromBatch(tx, r, order, orderRef.id) : null;
    const restock = cancelling && input.restock ? await planRestock(tx, r, order) : null;

    const at = Timestamp.now();
    tx.update(orderRef, {
      orderStatus: input.status,
      ...(cancelling ? { cancellationReason: input.reason, deliveryBatchId: null } : {}),
      ...(restock ? { 'reservation.state': 'released' } : {}),
      ...(input.status === 'delivered' ? { deliveredAt: at, deliveredBy: ctx.uid } : {}),
      statusHistory: FieldValue.arrayUnion({ status: input.status, at, by: ctx.uid }),
      updatedAt: FieldValue.serverTimestamp(),
    });
    detach?.();
    restock?.(ctx, orderRef.id);
    if (cancelling && order.reservation.state === 'committed') sessionRelease(tx, r, order);
    writeAudit(tx, r, ctx, {
      action: 'order.status_changed',
      targetCollection: 'orders',
      targetDocumentId: orderRef.id,
      previousValues: { orderStatus: order.orderStatus },
      newValues: {
        orderStatus: input.status,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(cancelling ? { restocked: input.restock } : {}),
      },
    });
  });
  return { ok: true as const };
}

/**
 * Records a refund performed in the payment gateway's merchant portal (neither Billplz
 * nor toyyibPay exposes a refund API). Marks the payment refunded and cancels the order.
 */
export async function recordRefund(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'order.recordRefund'>,
) {
  const r = refs(store, ctx.restaurantId);
  const orderRef = r.orders.doc(input.orderId);
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw fail('not-found', 'Order not found.');
    const order = snap.data() as Order;
    if (order.paymentStatus !== 'paid') {
      throw fail('failed-precondition', 'Only paid orders can be refunded.');
    }
    if (order.orderStatus === 'delivered' && !input.reason) {
      throw fail('invalid-argument', 'A reason is required.');
    }
    const detach = await detachFromBatch(tx, r, order, orderRef.id);
    const alreadyReleased = order.reservation.state === 'released';
    const restock = input.restock && !alreadyReleased ? await planRestock(tx, r, order) : null;
    const at = Timestamp.now();
    tx.update(orderRef, {
      paymentStatus: 'refunded',
      orderStatus: order.orderStatus === 'delivered' ? 'delivered' : 'cancelled',
      requiresRefund: false,
      ...(restock ? { 'reservation.state': 'released' } : {}),
      deliveryBatchId: order.orderStatus === 'delivered' ? order.deliveryBatchId : null,
      refund: {
        reference: input.reference,
        reason: input.reason,
        refundedAt: at,
        refundedBy: ctx.uid,
      },
      ...(order.orderStatus !== 'delivered'
        ? { statusHistory: FieldValue.arrayUnion({ status: 'cancelled', at, by: ctx.uid }) }
        : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (order.orderStatus !== 'delivered') detach?.();
    restock?.(ctx, orderRef.id);
    if (order.orderStatus !== 'delivered' && order.orderStatus !== 'cancelled') {
      sessionRelease(tx, r, order);
    }
    if (order.paymentRecordId) {
      tx.set(
        r.payments.doc(order.paymentRecordId),
        {
          status: 'refunded',
          refundedAt: at,
          refundReference: input.reference,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
    tx.set(
      r.salesSummaries.doc(klDateKey(order.createdAt.toMillis())),
      {
        date: klDateKey(order.createdAt.toMillis()),
        refundedAmount: FieldValue.increment(order.totalAmount),
        refundCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    writeAudit(tx, r, ctx, {
      action: 'payment.refund_recorded',
      targetCollection: 'orders',
      targetDocumentId: orderRef.id,
      previousValues: { paymentStatus: 'paid', orderStatus: order.orderStatus },
      newValues: { paymentStatus: 'refunded', reference: input.reference, reason: input.reason },
    });
  });
  return { ok: true as const };
}
