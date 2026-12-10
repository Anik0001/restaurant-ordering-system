import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { dispatchAdminAction, type AdminDeps } from '../../functions/src/admin/dispatcher';
import { createCheckout } from '../../functions/src/orders/checkout';
import { applyGatewayStatus } from '../../functions/src/orders/lifecycle';
import { AppError } from '../../functions/src/shared/errors';
import { FakeGateway } from '../helpers/fakeGateway';
import {
  RID,
  adminAuth,
  auditLogs,
  clearFirestore,
  itemRef,
  orderRef,
  seedRestaurant,
  sessionRef,
  storageBucket,
  testApp,
} from '../helpers/emulator';

const { app, db, close } = testApp();
let gateway: FakeGateway;
let deps: AdminDeps;

const as = (role: 'owner' | 'manager' | 'staff', overrides: Record<string, unknown> = {}) => ({
  uid: `admin-${role}`,
  token: { restaurantId: RID, role, email: `admin-${role}@test.local`, ...overrides },
});
const call = (authCtx: ReturnType<typeof as> | undefined, action: string, payload: unknown) =>
  dispatchAdminAction(deps, authCtx, {
    action,
    payload,
    requestId: randomUUID().replace(/-/g, ''),
  });

async function code(p: Promise<unknown>) {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof AppError ? e.code : (e as Error).name;
  }
}

async function paidOrder(buildingId = 'ly5', quantity = 1) {
  const res = await createCheckout(
    { store: db, restaurantId: RID, gateway, callbackUrl: 'x', customerBaseUrl: 'https://o.test' },
    {
      sessionId: 'lunch',
      customer: { name: 'Ali', phone: '0123456789', buildingId },
      items: [{ itemId: 'chicken-rice', quantity }],
      idempotencyKey: randomUUID().replace(/-/g, ''),
    },
  );
  const billId = gateway.billFor(res.orderId);
  gateway.bills.get(billId)!.state = 'paid';
  await applyGatewayStatus(db, RID, 'mock', gateway.status(billId));
  return res.orderId;
}

beforeEach(async () => {
  await clearFirestore();
  await seedRestaurant(db);
  gateway = new FakeGateway();
  deps = {
    store: db,
    restaurantId: RID,
    gateway: () => gateway,
    bucket: () => storageBucket(app),
    auth: () => adminAuth(app),
  };
});
afterAll(close);

describe('authorization', () => {
  it('rejects unauthenticated callers', async () => {
    expect(await code(call(undefined, 'menu.reorder', { orderedIds: ['x'] }))).toBe(
      'unauthenticated',
    );
  });
  it('rejects administrators of another restaurant', async () => {
    expect(await code(call(as('owner', { restaurantId: 'other' }), 'settings.update', {}))).toBe(
      'permission-denied',
    );
  });
  it('rejects deactivated administrators', async () => {
    await db.doc(`restaurants/${RID}/admin_users/admin-manager`).update({ active: false });
    expect(await code(call(as('manager'), 'menu.archive', { itemId: 'teh' }))).toBe(
      'permission-denied',
    );
  });
  it('rejects a forged/stale role claim that disagrees with the admin record', async () => {
    const forged = {
      uid: 'admin-staff',
      token: { restaurantId: RID, role: 'owner' as const, email: 'admin-staff@test.local' },
    };
    expect(await code(call(forged, 'menu.archive', { itemId: 'teh' }))).toBe('permission-denied');
  });
  it('enforces minimum roles', async () => {
    expect(await code(call(as('staff'), 'menu.archive', { itemId: 'teh' }))).toBe(
      'permission-denied',
    );
    expect(
      await code(
        call(as('manager'), 'order.recordRefund', {
          orderId: 'x',
          reference: 'abc',
          reason: 'abc',
        }),
      ),
    ).toBe('permission-denied');
    expect(await code(call(as('manager'), 'adminUser.create', {}))).toBe('permission-denied');
  });
  it('rejects unknown actions and invalid payloads', async () => {
    expect(await code(call(as('owner'), 'orders.deleteAll', {}))).toBe('invalid-argument');
    expect(await code(call(as('owner'), 'menu.create', { name: 'x', price: 'free' }))).toBe(
      'ZodError',
    );
  });
});

describe('menu management', () => {
  it('creates and edits items with audit logs; orders keep historical snapshots', async () => {
    const { itemId } = (await call(as('manager'), 'menu.create', {
      name: 'Laksa',
      description: 'Spicy',
      price: 1200,
      categoryId: 'rice',
      availableQuantity: 10,
    })) as { itemId: string };
    const created = (await itemRef(db, itemId).get()).data()!;
    expect(created).toMatchObject({
      name: 'Laksa',
      price: 1200,
      availabilityStatus: 'available',
      createdBy: 'admin-manager',
    });

    const orderId = await paidOrder();
    await call(as('manager'), 'menu.update', {
      itemId: 'chicken-rice',
      fields: { price: 1500, name: 'Hainanese Chicken Rice', description: 'New' },
    });
    const item = (await itemRef(db, 'chicken-rice').get()).data()!;
    expect(item).toMatchObject({ price: 1500, name: 'Hainanese Chicken Rice' });
    const order = (await orderRef(db, orderId).get()).data()!;
    expect(order['items'][0]).toMatchObject({
      name: 'Chicken Rice',
      unitPrice: 1000,
      description: 'Tasty',
    });

    const priceLog = await auditLogs(db).where('action', '==', 'menu.price_changed').get();
    expect(priceLog.docs[0]!.data()).toMatchObject({
      administratorId: 'admin-manager',
      targetDocumentId: 'chicken-rice',
      previousValues: { price: 1000 },
      newValues: { price: 1500 },
    });
    expect((await auditLogs(db).where('action', '==', 'menu.name_changed').get()).size).toBe(1);
  });

  it('rejects items in archived categories', async () => {
    await call(as('manager'), 'category.archive', { categoryId: 'rice' });
    expect(
      await code(
        call(as('manager'), 'menu.create', { name: 'XY', price: 100, categoryId: 'rice' }),
      ),
    ).toBe('invalid-argument');
  });

  it('archives and restores items', async () => {
    await call(as('manager'), 'menu.archive', { itemId: 'teh' });
    expect((await itemRef(db, 'teh').get()).get('visibility')).toBe('archived');
    expect(await code(call(as('manager'), 'menu.archive', { itemId: 'teh' }))).toBe(
      'failed-precondition',
    );
    await call(as('manager'), 'menu.restore', { itemId: 'teh' });
    expect((await itemRef(db, 'teh').get()).get('visibility')).toBe('hidden');
  });

  it('toggles availability (temporarily unavailable) and reorders', async () => {
    await call(as('manager'), 'menu.update', {
      itemId: 'chicken-rice',
      fields: { available: false },
    });
    expect((await itemRef(db, 'chicken-rice').get()).get('availabilityStatus')).toBe('unavailable');
    await call(as('manager'), 'menu.reorder', { orderedIds: ['teh', 'chicken-rice'] });
    expect((await itemRef(db, 'teh').get()).get('displayOrder')).toBe(0);
    expect((await itemRef(db, 'chicken-rice').get()).get('displayOrder')).toBe(1);
  });
});

describe('inventory', () => {
  it('adjusts stock with inventory and audit history', async () => {
    const inc = await call(as('staff'), 'inventory.adjust', {
      itemId: 'fried-rice',
      type: 'increase',
      amount: 7,
      reason: 'Morning prep',
    });
    expect(inc).toEqual({ previousQuantity: 3, newQuantity: 10 });
    expect((await itemRef(db, 'fried-rice').get()).get('availabilityStatus')).toBe('available');
    expect(
      await code(
        call(as('staff'), 'inventory.adjust', {
          itemId: 'fried-rice',
          type: 'decrease',
          amount: 11,
          reason: 'Spoiled',
        }),
      ),
    ).toBe('failed-precondition');
    await call(as('staff'), 'inventory.adjust', {
      itemId: 'fried-rice',
      type: 'mark_sold_out',
      reason: 'Finished',
    });
    expect((await itemRef(db, 'fried-rice').get()).data()).toMatchObject({
      availableQuantity: 0,
      availabilityStatus: 'out_of_stock',
    });
    await call(as('staff'), 'inventory.adjust', {
      itemId: 'fried-rice',
      type: 'set',
      amount: 4,
      reason: 'Restored',
    });
    expect((await itemRef(db, 'fried-rice').get()).get('availabilityStatus')).toBe('limited');

    const logs = await db
      .collection(`restaurants/${RID}/inventory_logs`)
      .where('itemId', '==', 'fried-rice')
      .get();
    const types = logs.docs.map((d) => d.get('adjustmentType')).sort();
    expect(types).toEqual(['increase', 'mark_sold_out', 'set']);
    expect(logs.docs.every((d) => d.get('administratorId') === 'admin-staff')).toBe(true);
    expect(
      (await auditLogs(db).where('action', '==', 'inventory.marked_sold_out').get()).size,
    ).toBe(1);
  });
});

describe('sessions', () => {
  it('creates, opens and closes sessions; closing keeps pending payments intact', async () => {
    const now = Date.now();
    const { sessionId } = (await call(as('manager'), 'session.create', {
      name: 'Dinner',
      meal: 'dinner',
      openingAt: now + 3600_000,
      closingAt: now + 7200_000,
      deliveryAt: now + 9000_000,
    })) as { sessionId: string };
    expect((await sessionRef(db, sessionId).get()).get('status')).toBe('scheduled');
    await call(as('manager'), 'session.setState', { sessionId, action: 'open' });
    expect((await sessionRef(db, sessionId).get()).data()).toMatchObject({
      status: 'open',
      manualOverride: 'open',
    });

    const pending = await createCheckout(
      {
        store: db,
        restaurantId: RID,
        gateway,
        callbackUrl: 'x',
        customerBaseUrl: 'https://o.test',
      },
      {
        sessionId,
        customer: { name: 'Ali', phone: '0123456789', buildingId: 'ly5' },
        items: [{ itemId: 'chicken-rice', quantity: 1 }],
        idempotencyKey: randomUUID().replace(/-/g, ''),
      },
    );
    await call(as('manager'), 'session.setState', { sessionId, action: 'close' });
    const order = (await orderRef(db, pending.orderId).get()).data()!;
    expect(order['paymentStatus']).toBe('pending');
    expect(order['reservation']['state']).toBe('reserved');
    // Payment still confirms after the session closed.
    const billId = gateway.billFor(pending.orderId);
    gateway.bills.get(billId)!.state = 'paid';
    expect(await applyGatewayStatus(db, RID, 'mock', gateway.status(billId))).toBe('confirmed');
    expect((await auditLogs(db).where('action', '==', 'session.closed').get()).size).toBe(1);
  });
});

describe('orders', () => {
  it('prevents invalid transitions', async () => {
    const res = await createCheckout(
      {
        store: db,
        restaurantId: RID,
        gateway,
        callbackUrl: 'x',
        customerBaseUrl: 'https://o.test',
      },
      {
        sessionId: 'lunch',
        customer: { name: 'Ali', phone: '0123456789', buildingId: 'ly5' },
        items: [{ itemId: 'chicken-rice', quantity: 1 }],
        idempotencyKey: randomUUID().replace(/-/g, ''),
      },
    );
    expect(
      await code(
        call(as('staff'), 'order.updateStatus', { orderId: res.orderId, status: 'delivered' }),
      ),
    ).toBe('failed-precondition');
    expect(
      await code(
        call(as('staff'), 'order.updateStatus', { orderId: res.orderId, status: 'confirmed' }),
      ),
    ).toBe('failed-precondition');
    await call(as('staff'), 'order.updateStatus', {
      orderId: res.orderId,
      status: 'cancelled',
      reason: 'Duplicate',
    });
    expect((await itemRef(db, 'chicken-rice').get()).get('availableQuantity')).toBe(20);

    const paid = await paidOrder();
    await call(as('staff'), 'order.updateStatus', { orderId: paid, status: 'preparing' });
    await call(as('staff'), 'order.updateStatus', { orderId: paid, status: 'ready' });
    expect((await orderRef(db, paid).get()).get('orderStatus')).toBe('ready');
  });
});

describe('buildings', () => {
  it('creates, deactivates and rejects duplicate codes', async () => {
    const { buildingId } = (await call(as('manager'), 'building.create', {
      name: 'LY7',
      code: 'ly7',
    })) as {
      buildingId: string;
    };
    expect((await db.doc(`restaurants/${RID}/buildings/${buildingId}`).get()).get('code')).toBe(
      'LY7',
    );
    expect(await code(call(as('manager'), 'building.create', { name: 'Dup', code: 'LY7' }))).toBe(
      'already-exists',
    );
    await call(as('manager'), 'building.update', { buildingId, fields: { active: false } });
    expect((await auditLogs(db).where('action', '==', 'building.deactivated').get()).size).toBe(1);
  });
});

describe('delivery batches', () => {
  it('groups paid orders by building and marks a batch delivered exactly once', async () => {
    const a = await paidOrder('ly5');
    const b = await paidOrder('ly5', 2);
    const c = await paidOrder('ly6');
    // An unpaid order must not be batched.
    await createCheckout(
      {
        store: db,
        restaurantId: RID,
        gateway,
        callbackUrl: 'x',
        customerBaseUrl: 'https://o.test',
      },
      {
        sessionId: 'lunch',
        customer: { name: 'Unpaid', phone: '0123456780', buildingId: 'ly5' },
        items: [{ itemId: 'chicken-rice', quantity: 1 }],
        idempotencyKey: randomUUID().replace(/-/g, ''),
      },
    );
    const gen = (await call(as('staff'), 'delivery.generateBatches', { sessionId: 'lunch' })) as {
      batchIds: string[];
      assignedOrders: number;
    };
    expect(gen.assignedOrders).toBe(3);
    expect(gen.batchIds.sort()).toEqual(['lunch_ly5_1', 'lunch_ly6_1']);
    const ly5 = (await db.doc(`restaurants/${RID}/delivery_batches/lunch_ly5_1`).get()).data()!;
    expect(ly5).toMatchObject({
      orderCount: 2,
      totalItemCount: 3,
      status: 'pending',
      buildingNameSnapshot: 'LY5',
    });
    expect(ly5['orderIds'].sort()).toEqual([a, b].sort());

    // Regenerating is idempotent.
    expect(
      (
        (await call(as('staff'), 'delivery.generateBatches', { sessionId: 'lunch' })) as {
          assignedOrders: number;
        }
      ).assignedOrders,
    ).toBe(0);

    await call(as('staff'), 'delivery.updateStatus', {
      batchId: 'lunch_ly5_1',
      status: 'out_for_delivery',
    });
    expect((await orderRef(db, a).get()).get('orderStatus')).toBe('out_for_delivery');

    const res = await call(as('staff'), 'delivery.markDelivered', { batchId: 'lunch_ly5_1' });
    expect(res).toEqual({ batchId: 'lunch_ly5_1', ordersUpdated: 2 });
    for (const id of [a, b]) {
      const o = (await orderRef(db, id).get()).data()!;
      expect(o['orderStatus']).toBe('delivered');
      expect(o['deliveredBy']).toBe('admin-staff');
      expect(o['deliveredAt']).not.toBeNull();
    }
    expect((await orderRef(db, c).get()).get('orderStatus')).toBe('confirmed');
    expect(
      await code(call(as('staff'), 'delivery.markDelivered', { batchId: 'lunch_ly5_1' })),
    ).toBe('failed-precondition');

    const audit = await auditLogs(db)
      .where('action', '==', 'delivery.batch_marked_delivered')
      .get();
    expect(audit.size).toBe(1);
    expect(audit.docs[0]!.data()).toMatchObject({
      administratorId: 'admin-staff',
      targetDocumentId: 'lunch_ly5_1',
    });

    // A new order for LY5 after delivery goes into a second batch.
    await paidOrder('ly5');
    const gen2 = (await call(as('staff'), 'delivery.generateBatches', { sessionId: 'lunch' })) as {
      batchIds: string[];
    };
    expect(gen2.batchIds).toEqual(['lunch_ly5_2']);
  });

  it('serialises concurrent MARK DELIVERED clicks', async () => {
    await paidOrder('ly5');
    await call(as('staff'), 'delivery.generateBatches', { sessionId: 'lunch' });
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        code(call(as('staff'), 'delivery.markDelivered', { batchId: 'lunch_ly5_1' })),
      ),
    );
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(
      (await auditLogs(db).where('action', '==', 'delivery.batch_marked_delivered').get()).size,
    ).toBe(1);
  });
});

describe('administrator accounts', () => {
  it('provisions staff with claims and supports deactivation', async () => {
    const email = `staff-${randomUUID().slice(0, 8)}@test.local`;
    const { adminId } = (await call(as('owner'), 'adminUser.create', {
      email,
      displayName: 'New Staff',
      role: 'staff',
      temporaryPassword: 'Temp-Password-123!',
    })) as { adminId: string };
    const user = await adminAuth(app).getUser(adminId);
    expect(user.customClaims).toEqual({ restaurantId: RID, role: 'staff' });
    await call(as('owner'), 'adminUser.update', { adminId, active: false });
    expect((await adminAuth(app).getUser(adminId)).disabled).toBe(true);
    expect((await auditLogs(db).where('action', '==', 'admin_user.deactivated').get()).size).toBe(
      1,
    );
    // Audit logs never contain the password.
    const created = await auditLogs(db).where('action', '==', 'admin_user.created').get();
    expect(JSON.stringify(created.docs[0]!.data())).not.toContain('Temp-Password');
  });
  it('prevents self-demotion', async () => {
    expect(
      await code(call(as('owner'), 'adminUser.update', { adminId: 'admin-owner', role: 'staff' })),
    ).toBe('failed-precondition');
  });
});
