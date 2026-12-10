import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where,
  addDoc,
} from 'firebase/firestore';

let env: RulesTestEnvironment;
const R = 'restaurants/main';

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-rules-firestore',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `${R}/settings/general`), {
      restaurantName: 'Test',
      acceptingOrders: true,
    });
    await setDoc(doc(db, `${R}/menu_items/visible`), {
      name: 'A',
      visibility: 'visible',
      price: 100,
    });
    await setDoc(doc(db, `${R}/menu_items/hidden`), {
      name: 'B',
      visibility: 'hidden',
      price: 100,
    });
    await setDoc(doc(db, `${R}/menu_categories/c1`), { name: 'C', visibility: 'visible' });
    await setDoc(doc(db, `${R}/buildings/b1`), { name: 'LY5', active: true });
    await setDoc(doc(db, `${R}/buildings/b2`), { name: 'LY9', active: false });
    await setDoc(doc(db, `${R}/ordering_sessions/s1`), { name: 'Lunch', status: 'open' });
    await setDoc(doc(db, `${R}/ordering_sessions/s2`), { name: 'Old', status: 'cancelled' });
    await setDoc(doc(db, `${R}/orders/o1`), {
      customerName: 'Ali',
      customerPhone: '+60123456789',
      secureAccessTokenHash: 'x',
    });
    await setDoc(doc(db, `${R}/audit_logs/a1`), { action: 'x' });
    await setDoc(doc(db, `${R}/inventory_logs/i1`), { itemId: 'visible' });
    await setDoc(doc(db, `${R}/delivery_batches/d1`), { status: 'pending' });
    await setDoc(doc(db, `${R}/checkout_requests/r1`), { accessToken: 'secret' });
    await setDoc(doc(db, `${R}/counters/orders`), { next: 1001 });
    await setDoc(doc(db, 'payment_records/p1'), { restaurantId: 'main', amount: 100 });
    await setDoc(doc(db, 'webhook_events/w1'), { status: 'processed' });
    await setDoc(doc(db, 'rate_limits/x'), { count: 1 });
    for (const [uid, role, active] of [
      ['owner1', 'owner', true],
      ['manager1', 'manager', true],
      ['staff1', 'staff', true],
      ['inactive1', 'manager', false],
    ] as const) {
      await setDoc(doc(db, `${R}/admin_users/${uid}`), { role, active });
    }
  });
});

const guest = () => env.unauthenticatedContext().firestore();
const admin = (uid: string, role: string, restaurantId = 'main') =>
  env.authenticatedContext(uid, { restaurantId, role }).firestore();

describe('public (student) access', () => {
  it('can read public storefront data', async () => {
    const db = guest();
    await assertSucceeds(getDoc(doc(db, `${R}/settings/general`)));
    await assertSucceeds(getDoc(doc(db, `${R}/menu_items/visible`)));
    await assertSucceeds(
      getDocs(query(collection(db, `${R}/menu_items`), where('visibility', '==', 'visible'))),
    );
    await assertSucceeds(
      getDocs(query(collection(db, `${R}/buildings`), where('active', '==', true))),
    );
    await assertSucceeds(
      getDocs(
        query(
          collection(db, `${R}/ordering_sessions`),
          where('status', 'in', ['scheduled', 'open', 'closed']),
        ),
      ),
    );
  });
  it('cannot read hidden items, inactive buildings or unfiltered lists', async () => {
    const db = guest();
    await assertFails(getDoc(doc(db, `${R}/menu_items/hidden`)));
    await assertFails(getDoc(doc(db, `${R}/buildings/b2`)));
    await assertFails(getDoc(doc(db, `${R}/ordering_sessions/s2`)));
    await assertFails(getDocs(collection(db, `${R}/menu_items`)));
  });
  it('cannot read any private data (orders, payments, logs, tokens)', async () => {
    const db = guest();
    for (const p of [
      `${R}/orders/o1`,
      `${R}/audit_logs/a1`,
      `${R}/inventory_logs/i1`,
      `${R}/delivery_batches/d1`,
      `${R}/checkout_requests/r1`,
      `${R}/counters/orders`,
      `${R}/admin_users/owner1`,
      'payment_records/p1',
      'webhook_events/w1',
      'rate_limits/x',
    ]) {
      await assertFails(getDoc(doc(db, p)));
    }
    await assertFails(getDocs(collection(db, `${R}/orders`)));
  });
  it('cannot write anything', async () => {
    const db = guest();
    await assertFails(
      addDoc(collection(db, `${R}/orders`), { totalAmount: 1, paymentStatus: 'paid' }),
    );
    await assertFails(updateDoc(doc(db, `${R}/menu_items/visible`), { price: 1 }));
    await assertFails(setDoc(doc(db, `${R}/settings/general`), { acceptingOrders: false }));
    await assertFails(setDoc(doc(db, 'payment_records/p2'), { status: 'paid' }));
    await assertFails(deleteDoc(doc(db, `${R}/audit_logs/a1`)));
  });
});

describe('administrator access', () => {
  it('active admins read operational data but never write directly', async () => {
    const db = admin('staff1', 'staff');
    await assertSucceeds(getDoc(doc(db, `${R}/orders/o1`)));
    await assertSucceeds(getDocs(collection(db, `${R}/orders`)));
    await assertSucceeds(getDoc(doc(db, `${R}/menu_items/hidden`)));
    await assertSucceeds(getDoc(doc(db, `${R}/delivery_batches/d1`)));
    await assertFails(updateDoc(doc(db, `${R}/orders/o1`), { orderStatus: 'delivered' }));
    await assertFails(updateDoc(doc(db, `${R}/menu_items/visible`), { price: 1 }));
    await assertFails(setDoc(doc(db, `${R}/audit_logs/new`), { action: 'forged' }));
  });
  it('audit logs are immutable even for owners', async () => {
    const db = admin('owner1', 'owner');
    await assertSucceeds(getDoc(doc(db, `${R}/audit_logs/a1`)));
    await assertFails(updateDoc(doc(db, `${R}/audit_logs/a1`), { action: 'changed' }));
    await assertFails(deleteDoc(doc(db, `${R}/audit_logs/a1`)));
  });
  it('staff cannot read audit logs, payments or other admins', async () => {
    const db = admin('staff1', 'staff');
    await assertFails(getDoc(doc(db, `${R}/audit_logs/a1`)));
    await assertFails(getDoc(doc(db, 'payment_records/p1')));
    await assertFails(getDoc(doc(db, `${R}/admin_users/owner1`)));
    await assertSucceeds(getDoc(doc(db, `${R}/admin_users/staff1`)));
  });
  it('managers read payments; owners read admin users', async () => {
    await assertSucceeds(getDoc(doc(admin('manager1', 'manager'), 'payment_records/p1')));
    await assertSucceeds(getDoc(doc(admin('owner1', 'owner'), `${R}/admin_users/staff1`)));
  });
  it('rejects deactivated admins, other restaurants and escalated claims', async () => {
    await assertFails(getDoc(doc(admin('inactive1', 'manager'), `${R}/orders/o1`)));
    await assertFails(getDoc(doc(admin('owner1', 'owner', 'other'), `${R}/orders/o1`)));
    // Claims say owner but the admin record says staff: denied.
    await assertFails(getDoc(doc(admin('staff1', 'owner'), `${R}/audit_logs/a1`)));
    // Signed-in user with no admin record.
    await assertFails(getDoc(doc(admin('random', 'owner'), `${R}/orders/o1`)));
    await assertFails(
      getDoc(doc(env.authenticatedContext('nobody').firestore(), `${R}/orders/o1`)),
    );
  });
});
