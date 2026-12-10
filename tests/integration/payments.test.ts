import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createCheckout, type CheckoutDeps } from '../../functions/src/orders/checkout';
import { applyGatewayStatus } from '../../functions/src/orders/lifecycle';
import { expireStaleOrders } from '../../functions/src/payments/expiry';
import { handlePaymentNotification } from '../../functions/src/payments/webhook';
import { recordRefund } from '../../functions/src/orders/adminOrders';
import { FakeGateway } from '../helpers/fakeGateway';
import {
  RID,
  adminCtx,
  auditLogs,
  clearFirestore,
  itemRef,
  orderRef,
  seedRestaurant,
  sessionRef,
  testApp,
} from '../helpers/emulator';

const { db, close } = testApp();
let gateway: FakeGateway;
let deps: CheckoutDeps;

beforeEach(async () => {
  await clearFirestore();
  await seedRestaurant(db);
  gateway = new FakeGateway();
  deps = {
    store: db,
    restaurantId: RID,
    gateway,
    callbackUrl: 'https://functions.test/cb',
    customerBaseUrl: 'https://order.test',
  };
});
afterAll(close);

async function placeOrder(quantity = 2, itemId = 'chicken-rice') {
  const res = await createCheckout(deps, {
    sessionId: 'lunch',
    customer: { name: 'Ali', phone: '0123456789', buildingId: 'ly5' },
    items: [{ itemId, quantity }],
    idempotencyKey: randomUUID().replace(/-/g, ''),
  });
  return { ...res, billId: gateway.billFor(res.orderId) };
}

const notify = (billId: string, state: string, signature = 'valid') => {
  const body = { bill: billId, state };
  return handlePaymentNotification(db, RID, gateway, {
    headers: { 'x-test-signature': signature },
    body,
    rawBody: Buffer.from(new URLSearchParams(body).toString()),
  });
};

describe('payment notifications', () => {
  it('confirms a successful payment and converts reservation into sale', async () => {
    const o = await placeOrder();
    gateway.bills.get(o.billId)!.state = 'paid';
    const res = await notify(o.billId, 'paid');
    expect(res).toMatchObject({ httpStatus: 200, outcome: 'confirmed' });
    const order = (await orderRef(db, o.orderId).get()).data()!;
    expect(order['paymentStatus']).toBe('paid');
    expect(order['orderStatus']).toBe('confirmed');
    expect(order['paidAt']).not.toBeNull();
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item).toMatchObject({ availableQuantity: 18, reservedQuantity: 0, soldQuantity: 2 });
    const pay = await db.collection('payment_records').doc(`mock_${o.billId}`).get();
    expect(pay.get('status')).toBe('paid');
    // Idempotency record no longer holds the plaintext token.
    const req = await db.collection(`restaurants/${RID}/checkout_requests`).get();
    expect(req.docs[0]!.get('accessToken')).toBeUndefined();
  });

  it('rejects an invalid signature without touching the order', async () => {
    const o = await placeOrder();
    gateway.bills.get(o.billId)!.state = 'paid';
    const res = await notify(o.billId, 'paid', 'forged');
    expect(res.httpStatus).toBe(401);
    expect((await orderRef(db, o.orderId).get()).get('paymentStatus')).toBe('pending');
  });

  it('ignores replayed notifications', async () => {
    const o = await placeOrder();
    gateway.bills.get(o.billId)!.state = 'paid';
    expect((await notify(o.billId, 'paid')).outcome).toBe('confirmed');
    expect((await notify(o.billId, 'paid')).outcome).toBe('replay');
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item['soldQuantity']).toBe(2);
  });

  it('leaves pending payments untouched', async () => {
    const o = await placeOrder();
    expect((await notify(o.billId, 'pending')).outcome).toBe('pending');
    expect((await orderRef(db, o.orderId).get()).get('paymentStatus')).toBe('pending');
  });

  it('releases stock when the payment fails', async () => {
    const o = await placeOrder();
    gateway.bills.get(o.billId)!.state = 'failed';
    expect((await notify(o.billId, 'failed')).outcome).toBe('failed');
    const order = (await orderRef(db, o.orderId).get()).data()!;
    expect(order).toMatchObject({ paymentStatus: 'failed', orderStatus: 'cancelled' });
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item).toMatchObject({ availableQuantity: 20, reservedQuantity: 0 });
    expect((await sessionRef(db, 'lunch').get()).get('currentOrderCount')).toBe(0);
  });

  it('flags an amount mismatch and does not confirm', async () => {
    const o = await placeOrder();
    gateway.bills.get(o.billId)!.state = 'paid';
    const outcome = await applyGatewayStatus(
      db,
      RID,
      'mock',
      gateway.status(o.billId, { amount: 1 }),
    );
    expect(outcome).toBe('flagged');
    expect((await orderRef(db, o.orderId).get()).get('paymentStatus')).toBe('pending');
    const pay = await db.collection('payment_records').doc(`mock_${o.billId}`).get();
    expect(pay.get('status')).toBe('flagged');
    expect(pay.get('flagReason')).toBe('amount_mismatch');
    const audit = await auditLogs(db).where('action', '==', 'payment.flagged').get();
    expect(audit.size).toBe(1);
  });

  it('flags an order reference mismatch', async () => {
    const a = await placeOrder();
    const b = await placeOrder(1);
    gateway.bills.get(a.billId)!.state = 'paid';
    const outcome = await applyGatewayStatus(
      db,
      RID,
      'mock',
      gateway.status(a.billId, { orderReference: b.orderId }),
    );
    expect(outcome).toBe('flagged');
    expect((await orderRef(db, a.orderId).get()).get('paymentStatus')).toBe('pending');
  });

  it('flags a currency mismatch and ignores unknown bills', async () => {
    const o = await placeOrder();
    gateway.bills.get(o.billId)!.state = 'paid';
    const flagged = await applyGatewayStatus(db, RID, 'mock', {
      ...gateway.status(o.billId),
      currency: 'USD' as 'MYR',
    });
    expect(flagged).toBe('flagged');
    expect(
      await applyGatewayStatus(db, RID, 'mock', { ...gateway.status(o.billId), billId: 'nope' }),
    ).toBe('unknown_bill');
  });
});

describe('payment expiry', () => {
  it('releases stock for expired unpaid orders after checking the gateway', async () => {
    const o = await placeOrder();
    const results = await expireStaleOrders(db, RID, gateway, Date.now() + 60 * 60_000);
    expect(results[o.orderId]).toBe('expired');
    expect(gateway.cancelled).toContain(o.billId);
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item).toMatchObject({ availableQuantity: 20, reservedQuantity: 0 });
    expect((await orderRef(db, o.orderId).get()).get('cancellationReason')).toBe('payment_expired');
  });

  it('does not expire orders still inside the payment window', async () => {
    const o = await placeOrder();
    const results = await expireStaleOrders(db, RID, gateway, Date.now());
    expect(results[o.orderId]).toBeUndefined();
  });

  it('confirms instead of expiring when the gateway reports paid', async () => {
    const o = await placeOrder();
    gateway.bills.get(o.billId)!.state = 'paid';
    const results = await expireStaleOrders(db, RID, gateway, Date.now() + 60 * 60_000);
    expect(results[o.orderId]).toBe('confirmed');
  });

  it('confirms a late payment when stock is still available', async () => {
    const o = await placeOrder();
    await expireStaleOrders(db, RID, gateway, Date.now() + 60 * 60_000);
    gateway.bills.get(o.billId)!.state = 'paid';
    expect(await applyGatewayStatus(db, RID, 'mock', gateway.status(o.billId))).toBe(
      'late_confirmed',
    );
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item).toMatchObject({ availableQuantity: 18, reservedQuantity: 0, soldQuantity: 2 });
    expect((await orderRef(db, o.orderId).get()).get('orderStatus')).toBe('confirmed');
  });

  it('flags a late payment for refund when stock is gone', async () => {
    const o = await placeOrder(2, 'fried-rice');
    await expireStaleOrders(db, RID, gateway, Date.now() + 60 * 60_000);
    await itemRef(db, 'fried-rice').update({ availableQuantity: 1 });
    gateway.bills.get(o.billId)!.state = 'paid';
    expect(await applyGatewayStatus(db, RID, 'mock', gateway.status(o.billId))).toBe(
      'late_refund_required',
    );
    const order = (await orderRef(db, o.orderId).get()).data()!;
    expect(order).toMatchObject({
      paymentStatus: 'paid',
      orderStatus: 'cancelled',
      requiresRefund: true,
    });
    expect((await itemRef(db, 'fried-rice').get()).get('availableQuantity')).toBe(1);
  });
});

describe('refunds', () => {
  it('records a refund, cancels the order and optionally restocks', async () => {
    const o = await placeOrder();
    gateway.bills.get(o.billId)!.state = 'paid';
    await notify(o.billId, 'paid');
    await recordRefund(db, adminCtx('owner'), {
      orderId: o.orderId,
      reference: 'BPZ-REF-1',
      reason: 'Customer request',
      restock: true,
    });
    const order = (await orderRef(db, o.orderId).get()).data()!;
    expect(order).toMatchObject({ paymentStatus: 'refunded', orderStatus: 'cancelled' });
    expect((await itemRef(db, 'chicken-rice').get()).get('availableQuantity')).toBe(20);
    const pay = await db.collection('payment_records').doc(`mock_${o.billId}`).get();
    expect(pay.get('status')).toBe('refunded');
    await expect(
      recordRefund(db, adminCtx('owner'), {
        orderId: o.orderId,
        reference: 'X-2',
        reason: 'again',
        restock: false,
      }),
    ).rejects.toThrow(/Only paid/);
  });
});
