import {
  FieldValue,
  Timestamp,
  type DocumentReference,
  type Firestore,
  type Transaction,
} from 'firebase-admin/firestore';
import { klDateKey } from '@ro/validation';
import type { Order, OrderReservation, PaymentGatewayId } from '@ro/shared-types';
import { refs, type Refs } from '../shared/firebase';
import { readStock, transitionReservation, type StockFields } from '../inventory/stock';
import type { GatewayBillStatus } from '../payments/gateways/types';

type ItemMap = Map<string, { ref: DocumentReference; stock: StockFields }>;

async function readReservationItems(
  tx: Transaction,
  r: Refs,
  reservation: OrderReservation,
): Promise<ItemMap> {
  const ids = [...new Set(reservation.items.map((l) => l.itemId))];
  const map: ItemMap = new Map();
  if (ids.length === 0) return map;
  const snaps = await tx.getAll(...ids.map((id) => r.items.doc(id)));
  for (const s of snaps) if (s.exists) map.set(s.id, { ref: s.ref, stock: readStock(s.data()!) });
  return map;
}

function sessionCountDelta(reservation: OrderReservation, sign: 1 | -1) {
  const update: Record<string, FieldValue> = {
    currentOrderCount: FieldValue.increment(sign),
    updatedAt: FieldValue.serverTimestamp(),
  };
  for (const l of reservation.items) {
    update[`itemCounts.${l.itemId}`] = FieldValue.increment(sign * l.quantity);
  }
  return update;
}

function historyEntry(status: Order['orderStatus'], by: string) {
  return FieldValue.arrayUnion({ status, at: Timestamp.now(), by });
}

/**
 * Releases the reservation of an unpaid order and marks it failed/cancelled.
 * Idempotent: does nothing unless the order is still awaiting payment.
 */
export async function releaseUnpaidOrder(
  store: Firestore,
  restaurantId: string,
  orderId: string,
  reason: string,
  by = 'system',
): Promise<boolean> {
  const r = refs(store, restaurantId);
  const orderRef = r.orders.doc(orderId);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists) return false;
    const order = snap.data() as Order & { checkoutRequestId?: string };
    if (order.paymentStatus !== 'pending' || order.orderStatus !== 'awaiting_payment') return false;
    const items =
      order.reservation.state === 'reserved'
        ? await readReservationItems(tx, r, order.reservation)
        : new Map();
    if (order.reservation.state === 'reserved') {
      transitionReservation(tx, r, items, order.reservation.items, 'release', orderId);
      tx.update(r.sessions.doc(order.sessionId), sessionCountDelta(order.reservation, -1));
    }
    tx.update(orderRef, {
      paymentStatus: 'failed',
      orderStatus: 'cancelled',
      'reservation.state':
        order.reservation.state === 'reserved' ? 'released' : order.reservation.state,
      cancellationReason: reason,
      paymentUrl: null,
      statusHistory: historyEntry('cancelled', by),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (order.paymentRecordId) {
      tx.set(
        r.payments.doc(order.paymentRecordId),
        { status: 'failed', updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
    }
    if (order.checkoutRequestId) {
      tx.set(
        r.checkoutRequests.doc(order.checkoutRequestId),
        { state: 'closed', accessToken: FieldValue.delete() },
        { merge: true },
      );
    }
    return true;
  });
}

export type PaymentOutcome =
  | 'confirmed'
  | 'late_confirmed'
  | 'late_refund_required'
  | 'duplicate'
  | 'failed'
  | 'pending'
  | 'flagged'
  | 'unknown_bill';

export const paymentRecordId = (gateway: PaymentGatewayId, billId: string) =>
  `${gateway}_${billId}`;

/**
 * Applies an authenticated gateway status to the order exactly once.
 * Verifies bill -> order mapping, order reference, currency and amount before any change.
 */
export async function applyGatewayStatus(
  store: Firestore,
  restaurantId: string,
  gateway: PaymentGatewayId,
  status: GatewayBillStatus,
): Promise<PaymentOutcome> {
  const r = refs(store, restaurantId);
  const paymentRef = r.payments.doc(paymentRecordId(gateway, status.billId));

  return store.runTransaction(async (tx) => {
    const paySnap = await tx.get(paymentRef);
    if (!paySnap.exists) return 'unknown_bill';
    const record = paySnap.data()!;
    if (record['restaurantId'] !== restaurantId) return 'unknown_bill';
    const orderRef = r.orders.doc(String(record['orderId']));
    const orderSnap = await tx.get(orderRef);

    const flag = (reason: string): PaymentOutcome => {
      tx.update(paymentRef, {
        status: 'flagged',
        flagReason: reason,
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(r.auditLogs.doc(), {
        administratorId: 'system',
        administratorEmail: '',
        action: 'payment.flagged',
        targetCollection: 'payment_records',
        targetDocumentId: paymentRef.id,
        previousValues: null,
        newValues: { reason, gatewayAmount: status.amount, gatewayState: status.state },
        timestamp: FieldValue.serverTimestamp(),
        requestId: status.billId,
      });
      return 'flagged';
    };

    if (!orderSnap.exists) return flag('order_missing');
    const order = orderSnap.data() as Order & { checkoutRequestId?: string };
    if (status.orderReference !== null && status.orderReference !== orderRef.id) {
      return flag('order_reference_mismatch');
    }
    if (status.currency !== 'MYR') return flag('currency_mismatch');

    if (status.state === 'pending') return 'pending';

    if (status.state === 'failed') {
      if (order.paymentStatus !== 'pending' || order.orderStatus !== 'awaiting_payment') {
        return 'duplicate';
      }
      const items =
        order.reservation.state === 'reserved'
          ? await readReservationItems(tx, r, order.reservation)
          : new Map();
      if (order.reservation.state === 'reserved') {
        transitionReservation(tx, r, items, order.reservation.items, 'release', orderRef.id);
        tx.update(r.sessions.doc(order.sessionId), sessionCountDelta(order.reservation, -1));
      }
      tx.update(orderRef, {
        paymentStatus: 'failed',
        orderStatus: 'cancelled',
        'reservation.state': 'released',
        cancellationReason: 'payment_failed',
        paymentUrl: null,
        statusHistory: historyEntry('cancelled', 'system'),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.update(paymentRef, { status: 'failed', updatedAt: FieldValue.serverTimestamp() });
      return 'failed';
    }

    // state === 'paid'
    if (status.amount !== order.totalAmount || record['amount'] !== order.totalAmount) {
      return flag('amount_mismatch');
    }
    if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') return 'duplicate';

    const items =
      order.reservation.state === 'reserved' || order.reservation.state === 'released'
        ? await readReservationItems(tx, r, order.reservation)
        : new Map();

    let outcome: PaymentOutcome = 'confirmed';
    let orderStatus: Order['orderStatus'] = 'confirmed';
    let requiresRefund = false;
    if (order.reservation.state === 'reserved') {
      const res = transitionReservation(
        tx,
        r,
        items,
        order.reservation.items,
        'commit',
        orderRef.id,
      );
      if (!res.ok) return flag('reservation_inconsistent');
    } else {
      // Payment arrived after the reservation had already been released (expired/cancelled).
      const res = transitionReservation(
        tx,
        r,
        items,
        order.reservation.items,
        'commit_from_released',
        orderRef.id,
      );
      if (res.ok) {
        outcome = 'late_confirmed';
        tx.update(r.sessions.doc(order.sessionId), sessionCountDelta(order.reservation, 1));
      } else {
        outcome = 'late_refund_required';
        orderStatus = 'cancelled';
        requiresRefund = true;
      }
    }

    const paidAt = status.paidAtMs ? Timestamp.fromMillis(status.paidAtMs) : Timestamp.now();
    tx.update(orderRef, {
      paymentStatus: 'paid',
      orderStatus,
      paidAt,
      paymentUrl: null,
      requiresRefund,
      cancellationReason: requiresRefund ? 'paid_after_expiry_out_of_stock' : '',
      'reservation.state': requiresRefund ? 'released' : 'committed',
      statusHistory: historyEntry(orderStatus, 'payment'),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(paymentRef, {
      status: 'paid',
      paidAt,
      gatewayTransactionId: status.transactionId,
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (order.checkoutRequestId) {
      tx.set(
        r.checkoutRequests.doc(order.checkoutRequestId),
        { state: 'closed', accessToken: FieldValue.delete() },
        { merge: true },
      );
    }
    const itemsSold: Record<string, unknown> = {};
    for (const line of order.items) {
      itemsSold[line.itemId] = {
        name: line.name,
        quantity: FieldValue.increment(line.quantity),
        revenue: FieldValue.increment(line.lineTotal),
      };
    }
    tx.set(
      r.salesSummaries.doc(klDateKey(order.createdAt.toMillis())),
      {
        date: klDateKey(order.createdAt.toMillis()),
        orderCount: FieldValue.increment(1),
        grossSales: FieldValue.increment(order.totalAmount),
        itemsSold,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    if (requiresRefund) {
      tx.set(r.auditLogs.doc(), {
        administratorId: 'system',
        administratorEmail: '',
        action: 'order.paid_after_expiry_refund_required',
        targetCollection: 'orders',
        targetDocumentId: orderRef.id,
        previousValues: null,
        newValues: { orderNumber: order.orderNumber, totalAmount: order.totalAmount },
        timestamp: FieldValue.serverTimestamp(),
        requestId: status.billId,
      });
    }
    return outcome;
  });
}
