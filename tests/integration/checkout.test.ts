import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createCheckout, type CheckoutDeps } from '../../functions/src/orders/checkout';
import { getOrderByToken } from '../../functions/src/orders/lookup';
import { AppError } from '../../functions/src/shared/errors';
import { FakeGateway } from '../helpers/fakeGateway';
import {
  RID,
  clearFirestore,
  itemRef,
  orderRef,
  seedRestaurant,
  sessionRef,
  testApp,
  type SeedResult,
} from '../helpers/emulator';

const { db, close } = testApp();
let seed: SeedResult;
let gateway: FakeGateway;
let deps: CheckoutDeps;

const key = () => randomUUID().replace(/-/g, '');
const input = (over: Record<string, unknown> = {}) => ({
  sessionId: seed.sessionId,
  customer: { name: 'Ali Ahmad', phone: '0123456789', buildingId: seed.buildingId },
  items: [{ itemId: seed.items.chickenRice, quantity: 2 }],
  idempotencyKey: key(),
  ...over,
});

async function expectAppError(p: Promise<unknown>, code: string, message?: RegExp) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, 'expected an error').toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
  if (message) expect((err as AppError).message).toMatch(message);
}

beforeEach(async () => {
  await clearFirestore();
  seed = await seedRestaurant(db);
  gateway = new FakeGateway();
  deps = {
    store: db,
    restaurantId: RID,
    gateway,
    callbackUrl: 'https://functions.test/paymentWebhook',
    customerBaseUrl: 'https://order.test',
  };
});
afterAll(close);

describe('createCheckout', () => {
  it('creates a pending order with authoritative prices and reserves stock', async () => {
    const res = await createCheckout(deps, input());
    expect(res.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.paymentUrl).toMatch(/^https:\/\/pay\.test\//);
    expect(res.totalAmount).toBe(2 * 1000 + 100);

    const order = (await orderRef(db, res.orderId).get()).data()!;
    expect(order['paymentStatus']).toBe('pending');
    expect(order['orderStatus']).toBe('awaiting_payment');
    expect(order['subtotal']).toBe(2000);
    expect(order['deliveryFee']).toBe(100);
    expect(order['items'][0]).toMatchObject({
      name: 'Chicken Rice',
      unitPrice: 1000,
      lineTotal: 2000,
    });
    expect(order['customerPhone']).toBe('+60123456789');
    expect(order['buildingNameSnapshot']).toBe('LY5');
    // Only the hash of the token is stored.
    expect(JSON.stringify(order)).not.toContain(res.accessToken);
    expect(order['secureAccessTokenHash']).toMatch(/^[a-f0-9]{64}$/);

    const item = (await itemRef(db, seed.items.chickenRice).get()).data()!;
    expect(item['availableQuantity']).toBe(18);
    expect(item['reservedQuantity']).toBe(2);
    const session = (await sessionRef(db, seed.sessionId).get()).data()!;
    expect(session['currentOrderCount']).toBe(1);
    expect(gateway.bills.get(gateway.billFor(res.orderId))!.amount).toBe(2100);
  });

  it('ignores client-supplied prices and totals', async () => {
    const res = await createCheckout(
      deps,
      input({ totalAmount: 1, items: [{ itemId: seed.items.chickenRice, quantity: 1, price: 1 }] }),
    );
    expect(res.totalAmount).toBe(1100);
  });

  it('rejects sold-out items', async () => {
    await expectAppError(
      createCheckout(deps, input({ items: [{ itemId: seed.items.nasiLemak, quantity: 1 }] })),
      'failed-precondition',
      /sold out/i,
    );
  });

  it('rejects quantities above remaining stock', async () => {
    await expectAppError(
      createCheckout(deps, input({ items: [{ itemId: seed.items.friedRice, quantity: 4 }] })),
      'failed-precondition',
      /Only 3/,
    );
  });

  it('rejects hidden and disabled items', async () => {
    await expectAppError(
      createCheckout(deps, input({ items: [{ itemId: seed.items.hidden, quantity: 1 }] })),
      'failed-precondition',
    );
    await itemRef(db, seed.items.chickenRice).update({ available: false });
    await expectAppError(createCheckout(deps, input()), 'failed-precondition', /unavailable/);
  });

  it('enforces maximum quantity per order', async () => {
    await expectAppError(
      createCheckout(deps, input({ items: [{ itemId: seed.items.chickenRice, quantity: 11 }] })),
      'failed-precondition',
      /at most 10/,
    );
  });

  it('allows untracked items without stock', async () => {
    const res = await createCheckout(
      deps,
      input({ items: [{ itemId: seed.items.teh, quantity: 3 }] }),
    );
    expect(res.totalAmount).toBe(3 * 250 + 100);
  });

  it('rejects closed sessions using server time', async () => {
    await sessionRef(db, seed.sessionId).update({ manualOverride: 'closed', status: 'closed' });
    await expectAppError(createCheckout(deps, input()), 'failed-precondition', /closed/i);
    await sessionRef(db, seed.sessionId).update({ manualOverride: null });
    const later = { ...deps, nowMs: () => Date.now() + 3 * 3600_000 };
    await expectAppError(createCheckout(later, input()), 'failed-precondition', /closed/i);
  });

  it('rejects when the restaurant is not accepting orders', async () => {
    await db.doc(`restaurants/${RID}/settings/general`).update({ acceptingOrders: false });
    await expectAppError(createCheckout(deps, input()), 'failed-precondition');
  });

  it('enforces session capacity and per-item session limits', async () => {
    await sessionRef(db, seed.sessionId).update({ maximumOrders: 1 });
    await createCheckout(deps, input());
    await expectAppError(createCheckout(deps, input()), 'failed-precondition', /maximum/);
    await sessionRef(db, seed.sessionId).update({
      maximumOrders: 0,
      itemLimits: { [seed.items.chickenRice]: 3 },
    });
    await expectAppError(createCheckout(deps, input()), 'failed-precondition', /Only 1/);
  });

  it('rejects invalid phone numbers and inactive buildings', async () => {
    await expect(
      createCheckout(deps, input({ customer: { name: 'Ali', phone: '12345', buildingId: 'ly5' } })),
    ).rejects.toThrow();
    await expectAppError(
      createCheckout(
        deps,
        input({ customer: { name: 'Ali', phone: '0123456789', buildingId: 'old' } }),
      ),
      'invalid-argument',
    );
  });

  it('is idempotent for repeated submissions', async () => {
    const payload = input();
    const a = await createCheckout(deps, payload);
    const b = await createCheckout(deps, payload);
    expect(b.orderId).toBe(a.orderId);
    expect(b.accessToken).toBe(a.accessToken);
    expect(gateway.bills.size).toBe(1);
    const item = (await itemRef(db, seed.items.chickenRice).get()).data()!;
    expect(item['reservedQuantity']).toBe(2);
    await expectAppError(
      createCheckout(deps, {
        ...payload,
        items: [{ itemId: seed.items.chickenRice, quantity: 1 }],
      }),
      'invalid-argument',
    );
  });

  it('releases the reservation when the gateway is down', async () => {
    gateway.failCreate = true;
    await expectAppError(createCheckout(deps, input()), 'unavailable');
    const item = (await itemRef(db, seed.items.chickenRice).get()).data()!;
    expect(item['availableQuantity']).toBe(20);
    expect(item['reservedQuantity']).toBe(0);
    const session = (await sessionRef(db, seed.sessionId).get()).data()!;
    expect(session['currentOrderCount']).toBe(0);
  });

  it('assigns increasing order numbers', async () => {
    const a = await createCheckout(deps, input());
    const b = await createCheckout(deps, input());
    expect(b.orderNumber).toBe(a.orderNumber + 1);
  });
});

describe('guest order lookup', () => {
  it('returns the order only for the correct token', async () => {
    const res = await createCheckout(deps, input());
    const view = await getOrderByToken(db, RID, { token: res.accessToken });
    expect(view.orderNumber).toBe(res.orderNumber);
    expect(view.customerPhoneMasked).toBe('+6012***6789');
    expect(view).not.toHaveProperty('customerPhone');
    expect(view.paymentUrl).toBe(res.paymentUrl);

    const other = await createCheckout(
      deps,
      input({ customer: { name: 'Bob', phone: '0198765432', buildingId: 'ly6' } }),
    );
    const otherView = await getOrderByToken(db, RID, { token: other.accessToken });
    expect(otherView.customerName).toBe('Bob');
    expect(otherView.orderId).not.toBe(view.orderId);

    await expectAppError(getOrderByToken(db, RID, { token: 'A'.repeat(43) }), 'not-found');
    await expect(getOrderByToken(db, RID, { token: res.orderId })).rejects.toThrow();
  });
});
