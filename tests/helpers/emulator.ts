import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { FieldValue, Timestamp, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { getAuth } from 'firebase-admin/auth';
import type { AdminRole } from '@ro/shared-types';
import type { AdminContext } from '../../functions/src/auth/adminAuth';

export const PROJECT_ID = 'demo-restaurant';
export const RID = 'main';
export const BUCKET = `${PROJECT_ID}.appspot.com`;

export function requireEmulators() {
  for (const v of [
    'FIRESTORE_EMULATOR_HOST',
    'FIREBASE_AUTH_EMULATOR_HOST',
    'FIREBASE_STORAGE_EMULATOR_HOST',
  ]) {
    process.env[v] ??=
      v === 'FIRESTORE_EMULATOR_HOST'
        ? '127.0.0.1:8080'
        : v === 'FIREBASE_AUTH_EMULATOR_HOST'
          ? '127.0.0.1:9099'
          : '127.0.0.1:9199';
  }
}

let counter = 0;
export function testApp(): { app: App; db: Firestore; close: () => Promise<void> } {
  requireEmulators();
  const app = initializeApp({ projectId: PROJECT_ID, storageBucket: BUCKET }, `test-${++counter}`);
  const db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });
  return { app, db, close: () => deleteApp(app) };
}

export const storageBucket = (app: App) => getStorage(app).bucket(BUCKET);
export const adminAuth = (app: App) => getAuth(app);

export async function clearFirestore() {
  requireEmulators();
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error(`Failed to clear Firestore emulator: ${res.status}`);
}

export function adminCtx(role: AdminRole = 'owner', uid = `admin-${role}`): AdminContext {
  return { uid, email: `${uid}@test.local`, role, restaurantId: RID, requestId: 'test-request-id' };
}

const HOUR = 3600_000;

export interface SeedResult {
  sessionId: string;
  buildingId: string;
  categoryId: string;
  items: { chickenRice: string; friedRice: string; nasiLemak: string; teh: string; hidden: string };
}

/** Seeds a minimal restaurant with an open session. */
export async function seedRestaurant(db: Firestore, nowMs = Date.now()): Promise<SeedResult> {
  const root = db.collection('restaurants').doc(RID);
  const ts = FieldValue.serverTimestamp();
  await root
    .collection('settings')
    .doc('general')
    .set({
      restaurantName: 'Test Kitchen',
      tagline: '',
      currency: 'MYR',
      timezone: 'Asia/Kuala_Lumpur',
      acceptingOrders: true,
      deliveryFee: 100,
      paymentTimeoutMinutes: 15,
      announcement: '',
      contactInformation: { phone: '', email: '', whatsapp: '', address: '' },
      createdAt: ts,
      updatedAt: ts,
    });
  for (const [uid, role] of [
    ['admin-owner', 'owner'],
    ['admin-manager', 'manager'],
    ['admin-staff', 'staff'],
  ] as const) {
    await root
      .collection('admin_users')
      .doc(uid)
      .set({
        email: `${uid}@test.local`,
        displayName: uid,
        role,
        active: true,
        createdAt: ts,
        updatedAt: ts,
        createdBy: 'seed',
      });
  }
  await root.collection('buildings').doc('ly5').set({
    name: 'LY5',
    code: 'LY5',
    active: true,
    displayOrder: 0,
    createdAt: ts,
    updatedAt: ts,
  });
  await root.collection('buildings').doc('ly6').set({
    name: 'LY6',
    code: 'LY6',
    active: true,
    displayOrder: 1,
    createdAt: ts,
    updatedAt: ts,
  });
  await root.collection('buildings').doc('old').set({
    name: 'Old Block',
    code: 'OLD',
    active: false,
    displayOrder: 2,
    createdAt: ts,
    updatedAt: ts,
  });
  await root.collection('menu_categories').doc('rice').set({
    name: 'Rice Meals',
    description: '',
    image: null,
    displayOrder: 0,
    visibility: 'visible',
    active: true,
    createdAt: ts,
    updatedAt: ts,
  });
  const item = (over: Record<string, unknown>) => ({
    description: 'Tasty',
    categoryId: 'rice',
    image: null,
    additionalImages: [],
    available: true,
    visibility: 'visible',
    trackInventory: true,
    availableQuantity: 20,
    reservedQuantity: 0,
    soldQuantity: 0,
    lowStockThreshold: 5,
    maximumQuantityPerOrder: 10,
    availabilityStatus: 'available',
    displayOrder: 0,
    createdAt: ts,
    updatedAt: ts,
    createdBy: 'seed',
    updatedBy: 'seed',
    ...over,
  });
  const items = root.collection('menu_items');
  await items.doc('chicken-rice').set(item({ name: 'Chicken Rice', price: 1000 }));
  await items
    .doc('fried-rice')
    .set(
      item({ name: 'Fried Rice', price: 900, availableQuantity: 3, availabilityStatus: 'limited' }),
    );
  await items.doc('nasi-lemak').set(
    item({
      name: 'Nasi Lemak',
      price: 800,
      availableQuantity: 0,
      availabilityStatus: 'out_of_stock',
    }),
  );
  await items
    .doc('teh')
    .set(item({ name: 'Teh Tarik', price: 250, trackInventory: false, availableQuantity: 0 }));
  await items.doc('hidden').set(item({ name: 'Secret Dish', price: 500, visibility: 'hidden' }));
  await root
    .collection('ordering_sessions')
    .doc('lunch')
    .set({
      name: 'Lunch',
      meal: 'lunch',
      openingAt: Timestamp.fromMillis(nowMs - HOUR),
      closingAt: Timestamp.fromMillis(nowMs + HOUR),
      deliveryAt: Timestamp.fromMillis(nowMs + 2 * HOUR),
      status: 'open',
      manualOverride: null,
      maximumOrders: 0,
      currentOrderCount: 0,
      itemLimits: {},
      itemCounts: {},
      notes: '',
      createdAt: ts,
      updatedAt: ts,
    });
  return {
    sessionId: 'lunch',
    buildingId: 'ly5',
    categoryId: 'rice',
    items: {
      chickenRice: 'chicken-rice',
      friedRice: 'fried-rice',
      nasiLemak: 'nasi-lemak',
      teh: 'teh',
      hidden: 'hidden',
    },
  };
}

export const itemRef = (db: Firestore, id: string) =>
  db.collection('restaurants').doc(RID).collection('menu_items').doc(id);
export const orderRef = (db: Firestore, id: string) =>
  db.collection('restaurants').doc(RID).collection('orders').doc(id);
export const sessionRef = (db: Firestore, id: string) =>
  db.collection('restaurants').doc(RID).collection('ordering_sessions').doc(id);
export const auditLogs = (db: Firestore) =>
  db.collection('restaurants').doc(RID).collection('audit_logs');
