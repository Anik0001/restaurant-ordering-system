import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createCheckout, type CheckoutDeps } from '../../functions/src/orders/checkout';
import { applyGatewayStatus } from '../../functions/src/orders/lifecycle';
import { FakeGateway } from '../helpers/fakeGateway';
import { RID, clearFirestore, itemRef, seedRestaurant, testApp } from '../helpers/emulator';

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

const attempt = (i: number, itemId: string, quantity = 1) =>
  createCheckout(deps, {
    sessionId: 'lunch',
    customer: {
      name: `Student ${i}`,
      phone: `01${String(20000000 + i).padStart(8, '0')}`,
      buildingId: 'ly5',
    },
    items: [{ itemId, quantity }],
    idempotencyKey: randomUUID().replace(/-/g, ''),
  });

describe('concurrent checkouts', () => {
  it('never oversells the final portion', async () => {
    await itemRef(db, 'chicken-rice').update({ availableQuantity: 1 });
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, (_, i) => attempt(i, 'chicken-rice')),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(1);
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item['availableQuantity']).toBe(0);
    expect(item['reservedQuantity']).toBe(1);
    expect(item['availabilityStatus']).toBe('out_of_stock');
  });

  it('sells exactly the available stock under a burst of 30 attempts', async () => {
    await itemRef(db, 'chicken-rice').update({ availableQuantity: 5 });
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, (_, i) => attempt(i, 'chicken-rice')),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok.length).toBeLessThanOrEqual(5);
    expect(ok.length).toBeGreaterThan(0);
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item['availableQuantity']).toBe(5 - ok.length);
    expect(item['reservedQuantity']).toBe(ok.length);
    expect(item['availableQuantity']).toBeGreaterThanOrEqual(0);
    const orders = await db.collection(`restaurants/${RID}/orders`).get();
    expect(orders.size).toBe(ok.length);
  });

  it('confirms a payment exactly once under duplicate concurrent notifications', async () => {
    const res = await attempt(1, 'chicken-rice', 2);
    const billId = gateway.billFor(res.orderId);
    gateway.bills.get(billId)!.state = 'paid';
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () => applyGatewayStatus(db, RID, 'mock', gateway.status(billId))),
    );
    expect(outcomes.filter((o) => o === 'confirmed')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(7);
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item['reservedQuantity']).toBe(0);
    expect(item['soldQuantity']).toBe(2);
    expect(item['availableQuantity']).toBe(18);
    const summary = await db.collection(`restaurants/${RID}/sales_summaries`).get();
    expect(summary.docs[0]!.get('orderCount')).toBe(1);
  });
});
