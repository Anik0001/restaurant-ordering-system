import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import {
  DEFAULT_PAYMENT_TIMEOUT_MINUTES,
  evaluateSessionAcceptance,
  type CreateCheckoutResult,
  type OrderItemSnapshot,
  type OrderReservation,
} from '@ro/shared-types';
import { createCheckoutSchema, multiplySen, sumSen } from '@ro/validation';
import { refs } from '../shared/firebase';
import { randomToken, sha256Hex } from '../shared/crypto';
import { fail } from '../shared/errors';
import {
  applyStockDelta,
  readStock,
  stockUpdatePayload,
  writeInventoryLog,
} from '../inventory/stock';
import type { PaymentGateway } from '../payments/gateways/types';
import { paymentRecordId, releaseUnpaidOrder } from './lifecycle';

export interface CheckoutDeps {
  store: Firestore;
  restaurantId: string;
  gateway: PaymentGateway;
  callbackUrl: string;
  customerBaseUrl: string;
  nowMs?: () => number;
}

/** Minimum chargeable total accepted by Malaysian gateways (RM1.00). */
export const MINIMUM_TOTAL_SEN = 100;

const SESSION_REASONS: Record<string, string> = {
  cancelled: 'This ordering session was cancelled.',
  completed: 'This ordering session has ended.',
  closed: 'Ordering is currently closed.',
  not_yet_open: 'Ordering for this session has not opened yet.',
  ended: 'Ordering for this session has closed.',
  full: 'This session has reached its maximum number of orders.',
};

/**
 * Validates the cart against authoritative server data, reserves inventory atomically,
 * creates a pending order and starts a hosted payment. Client prices are never read.
 */
export async function createCheckout(
  deps: CheckoutDeps,
  rawInput: unknown,
): Promise<CreateCheckoutResult> {
  const input = createCheckoutSchema.parse(rawInput);
  const { store, restaurantId } = deps;
  const now = deps.nowMs ?? Date.now;
  const r = refs(store, restaurantId);

  const requestId = sha256Hex(`checkout|${input.idempotencyKey}`);
  const requestRef = r.checkoutRequests.doc(requestId);
  const fingerprint = sha256Hex(
    JSON.stringify([
      input.sessionId,
      input.customer,
      [...input.items].sort((a, b) => a.itemId.localeCompare(b.itemId)),
    ]),
  );
  const accessToken = randomToken();
  const orderRef = r.orders.doc();

  type TxResult =
    | { kind: 'existing'; result: CreateCheckoutResult }
    | {
        kind: 'created';
        orderNumber: number;
        totalAmount: number;
        expiresAtMs: number;
        description: string;
      };

  const txResult = await store.runTransaction<TxResult>(async (tx) => {
    const existing = await tx.get(requestRef);
    if (existing.exists) {
      const d = existing.data()!;
      if (d['fingerprint'] !== fingerprint) {
        throw fail(
          'invalid-argument',
          'This checkout was already submitted with different details.',
        );
      }
      if (d['state'] === 'ready' && typeof d['accessToken'] === 'string') {
        return {
          kind: 'existing',
          result: {
            orderId: d['orderId'] as string,
            orderNumber: d['orderNumber'] as number,
            accessToken: d['accessToken'],
            paymentUrl: d['paymentUrl'] as string,
            totalAmount: d['totalAmount'] as number,
          },
        };
      }
      if (d['state'] === 'creating') {
        throw fail('aborted', 'Your order is being processed. Please wait a moment.');
      }
      throw fail('failed-precondition', 'This checkout has already been completed.');
    }

    const nowMs = now();
    const sessionRef = r.sessions.doc(input.sessionId);
    const buildingRef = r.buildings.doc(input.customer.buildingId);
    const counterRef = r.counters.doc('orders');
    const itemRefs = input.items.map((l) => r.items.doc(l.itemId));
    const [settingsSnap, sessionSnap, buildingSnap, counterSnap, ...itemSnaps] = await tx.getAll(
      r.settings,
      sessionRef,
      buildingRef,
      counterRef,
      ...itemRefs,
    );
    if (!settingsSnap || !sessionSnap || !buildingSnap || !counterSnap) {
      throw fail('internal', 'Unexpected read failure');
    }
    const settings = settingsSnap.data();
    if (!settings || settings['acceptingOrders'] !== true) {
      throw fail('failed-precondition', 'The restaurant is not accepting orders right now.');
    }
    if (!sessionSnap.exists) throw fail('not-found', 'Ordering session not found.');
    const session = sessionSnap.data()!;
    const acceptance = evaluateSessionAcceptance(
      {
        status: session['status'],
        manualOverride: session['manualOverride'] ?? null,
        openingAtMs: (session['openingAt'] as Timestamp).toMillis(),
        closingAtMs: (session['closingAt'] as Timestamp).toMillis(),
        maximumOrders: session['maximumOrders'] ?? 0,
        currentOrderCount: session['currentOrderCount'] ?? 0,
      },
      nowMs,
    );
    if (!acceptance.accepting) {
      throw fail(
        'failed-precondition',
        SESSION_REASONS[acceptance.reason] ?? 'Ordering is closed.',
        {
          reason: acceptance.reason,
        },
      );
    }
    if (!buildingSnap.exists || buildingSnap.get('active') !== true) {
      throw fail('invalid-argument', 'Please choose a valid delivery building.');
    }

    // Categories of the ordered items must also be visible.
    const categoryIds = [
      ...new Set(itemSnaps.filter((s) => s.exists).map((s) => String(s.get('categoryId')))),
    ];
    const categorySnaps = categoryIds.length
      ? await tx.getAll(...categoryIds.map((id) => r.categories.doc(id)))
      : [];
    const categories = new Map(categorySnaps.map((s) => [s.id, s]));

    const itemLimits = (session['itemLimits'] ?? {}) as Record<string, number>;
    const itemCounts = (session['itemCounts'] ?? {}) as Record<string, number>;
    const snapshots: OrderItemSnapshot[] = [];
    const reservation: OrderReservation = { state: 'reserved', items: [] };
    const stockWrites: {
      ref: FirebaseFirestore.DocumentReference;
      payload: object;
      log?: Parameters<typeof writeInventoryLog>[2];
    }[] = [];

    input.items.forEach((line, idx) => {
      const snap = itemSnaps[idx];
      if (!snap?.exists)
        throw fail('failed-precondition', 'An item in your cart is no longer on the menu.');
      const item = snap.data()!;
      const name = String(item['name']);
      const category = categories.get(String(item['categoryId']));
      if (
        item['visibility'] !== 'visible' ||
        !category?.exists ||
        category.get('visibility') !== 'visible'
      ) {
        throw fail('failed-precondition', `${name} is no longer on the menu.`, { itemId: snap.id });
      }
      if (item['available'] !== true) {
        throw fail('failed-precondition', `${name} is currently unavailable.`, { itemId: snap.id });
      }
      const maxPerOrder = Number(item['maximumQuantityPerOrder'] ?? 10);
      if (line.quantity > maxPerOrder) {
        throw fail('failed-precondition', `You can order at most ${maxPerOrder} × ${name}.`, {
          itemId: snap.id,
        });
      }
      const limit = itemLimits[snap.id];
      if (limit !== undefined && (itemCounts[snap.id] ?? 0) + line.quantity > limit) {
        const left = Math.max(0, limit - (itemCounts[snap.id] ?? 0));
        throw fail('failed-precondition', `Only ${left} ${name} left for this session.`, {
          itemId: snap.id,
        });
      }
      const stock = readStock(item);
      const applied = applyStockDelta(stock, {
        available: stock.trackInventory ? -line.quantity : 0,
        reserved: line.quantity,
      });
      if (!applied.ok) {
        throw fail(
          'failed-precondition',
          stock.availableQuantity <= 0 ? `${name} is sold out.` : applied.reason,
          { itemId: snap.id, availableQuantity: Math.max(0, stock.availableQuantity) },
        );
      }
      stockWrites.push({
        ref: snap.ref,
        payload: stockUpdatePayload(applied.next, 'system'),
        ...(stock.trackInventory
          ? {
              log: {
                itemId: snap.id,
                itemName: name,
                previousQuantity: stock.availableQuantity,
                newQuantity: applied.next.availableQuantity,
                type: 'reservation' as const,
                reason: 'Checkout reservation',
                administratorId: null,
                orderId: orderRef.id,
              },
            }
          : {}),
      });
      const unitPrice = Number(item['price']);
      if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) {
        throw fail('failed-precondition', `${name} cannot be ordered right now.`);
      }
      snapshots.push({
        itemId: snap.id,
        name,
        description: String(item['description'] ?? ''),
        categoryName: String(category.get('name') ?? ''),
        unitPrice,
        quantity: line.quantity,
        lineTotal: multiplySen(unitPrice, line.quantity),
      });
      reservation.items.push({
        itemId: snap.id,
        quantity: line.quantity,
        tracked: stock.trackInventory,
      });
    });

    const subtotal = sumSen(snapshots.map((s) => s.lineTotal));
    const deliveryFee = Number(settings['deliveryFee'] ?? 0);
    const totalAmount = sumSen([subtotal, deliveryFee]);
    if (totalAmount < MINIMUM_TOTAL_SEN) {
      throw fail('failed-precondition', 'The minimum order total is RM1.00.');
    }
    const orderNumber = (counterSnap.exists ? Number(counterSnap.get('next')) : 1001) || 1001;
    const timeoutMin = Number(settings['paymentTimeoutMinutes'] ?? DEFAULT_PAYMENT_TIMEOUT_MINUTES);
    const expiresAtMs = nowMs + timeoutMin * 60_000;

    // ---- writes ----
    for (const w of stockWrites) {
      tx.update(w.ref, w.payload);
      if (w.log) writeInventoryLog(tx, r, w.log);
    }
    const sessionUpdate: Record<string, unknown> = {
      currentOrderCount: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    };
    for (const l of input.items)
      sessionUpdate[`itemCounts.${l.itemId}`] = FieldValue.increment(l.quantity);
    tx.update(sessionRef, sessionUpdate);
    tx.set(counterRef, { next: orderNumber + 1 }, { merge: true });

    const createdAt = Timestamp.fromMillis(nowMs);
    tx.create(orderRef, {
      orderNumber,
      sessionId: sessionRef.id,
      sessionNameSnapshot: String(session['name']),
      sessionDeliveryAt: session['deliveryAt'],
      customerName: input.customer.name,
      customerPhone: input.customer.phone,
      buildingId: buildingRef.id,
      buildingNameSnapshot: String(buildingSnap.get('name')),
      roomOrFloor: input.customer.roomOrFloor,
      deliveryInstructions: input.customer.deliveryInstructions,
      preparationNotes: input.customer.preparationNotes,
      items: snapshots,
      totalItemCount: snapshots.reduce((n, s) => n + s.quantity, 0),
      subtotal,
      deliveryFee,
      totalAmount,
      currency: 'MYR',
      paymentStatus: 'pending',
      orderStatus: 'awaiting_payment',
      paymentGateway: deps.gateway.id,
      paymentRecordId: null,
      paymentUrl: null,
      paymentExpiresAt: Timestamp.fromMillis(expiresAtMs),
      paidAt: null,
      reservation,
      deliveryBatchId: null,
      secureAccessTokenHash: sha256Hex(accessToken),
      checkoutRequestId: requestId,
      requiresRefund: false,
      cancellationReason: '',
      refund: null,
      statusHistory: [{ status: 'awaiting_payment', at: createdAt, by: 'customer' }],
      deliveredAt: null,
      deliveredBy: null,
      createdAt,
      updatedAt: createdAt,
    });
    tx.create(requestRef, {
      state: 'creating',
      fingerprint,
      orderId: orderRef.id,
      orderNumber,
      totalAmount,
      accessToken,
      createdAt,
      expiresAt: Timestamp.fromMillis(nowMs + 24 * 3600_000),
    });
    return {
      kind: 'created',
      orderNumber,
      totalAmount,
      expiresAtMs,
      description: snapshots.map((s) => `${s.quantity}x ${s.name}`).join(', '),
    };
  });

  if (txResult.kind === 'existing') return txResult.result;

  let created: { billId: string; paymentUrl: string };
  try {
    created = await deps.gateway.createPayment({
      orderId: orderRef.id,
      orderNumber: txResult.orderNumber,
      amount: txResult.totalAmount,
      description: `Order #${txResult.orderNumber}: ${txResult.description}`,
      customerName: input.customer.name,
      customerPhone: input.customer.phone,
      callbackUrl: deps.callbackUrl,
      redirectUrl: `${deps.customerBaseUrl}/payment/result?ref=${orderRef.id}`,
      expiresAtMs: txResult.expiresAtMs,
    });
  } catch (err) {
    logger.error('Payment initiation failed', { orderId: orderRef.id, err: String(err) });
    await releaseUnpaidOrder(store, restaurantId, orderRef.id, 'payment_initiation_failed');
    await requestRef.delete().catch(() => undefined);
    throw fail('unavailable', 'The payment service is temporarily unavailable. Please try again.');
  }

  const recordId = paymentRecordId(deps.gateway.id, created.billId);
  const batch = store.batch();
  batch.create(r.payments.doc(recordId), {
    restaurantId,
    orderId: orderRef.id,
    orderNumber: txResult.orderNumber,
    gateway: deps.gateway.id,
    gatewayBillId: created.billId,
    gatewayTransactionId: null,
    amount: txResult.totalAmount,
    currency: 'MYR',
    status: 'pending',
    flagReason: null,
    paidAt: null,
    refundedAt: null,
    refundReference: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.update(orderRef, {
    paymentRecordId: recordId,
    paymentUrl: created.paymentUrl,
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.update(requestRef, { state: 'ready', paymentUrl: created.paymentUrl });
  await batch.commit();

  return {
    orderId: orderRef.id,
    orderNumber: txResult.orderNumber,
    accessToken,
    paymentUrl: created.paymentUrl,
    totalAmount: txResult.totalAmount,
  };
}
