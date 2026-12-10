/**
 * Seeds the LOCAL EMULATOR with demo data. Refuses to run against a real project.
 *   pnpm seed            (while `pnpm emulators` is running)
 */
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';

const PROJECT = 'demo-restaurant';
const RID = 'main';
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= '127.0.0.1:9199';
if (!PROJECT.startsWith('demo-')) throw new Error('Seed only runs against demo- projects');

export const OWNER = { email: 'owner@example.test', password: 'Owner-Password-123!' };
export const STAFF = { email: 'staff@example.test', password: 'Staff-Password-123!' };

const app = initializeApp({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` });
const db = getFirestore(app);
const auth = getAuth(app);
const bucket = getStorage(app).bucket();
const root = db.collection('restaurants').doc(RID);
const ts = FieldValue.serverTimestamp();

async function wipe() {
  await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/accounts`,
    { method: 'DELETE' },
  );
}

async function admin(
  email: string,
  password: string,
  displayName: string,
  role: 'owner' | 'staff',
) {
  const user = await auth.createUser({ email, password, displayName });
  await auth.setCustomUserClaims(user.uid, { restaurantId: RID, role });
  await root.collection('admin_users').doc(user.uid).set({
    email,
    displayName,
    role,
    active: true,
    createdAt: ts,
    updatedAt: ts,
    createdBy: 'seed',
  });
}

async function photo(itemId: string, hue: [number, number, number]) {
  const buf = await sharp({
    create: {
      width: 800,
      height: 600,
      channels: 3,
      background: { r: hue[0], g: hue[1], b: hue[2] },
    },
  })
    .webp()
    .toBuffer();
  const paths = {
    path: `restaurants/${RID}/menu/${itemId}/main-seed.webp`,
    thumbnailPath: `restaurants/${RID}/menu/${itemId}/main-seed-thumb.webp`,
  };
  const urls: string[] = [];
  for (const p of [paths.path, paths.thumbnailPath]) {
    const token = randomUUID();
    await bucket.file(p).save(buf, {
      contentType: 'image/webp',
      metadata: { metadata: { firebaseStorageDownloadTokens: token } },
    });
    urls.push(
      `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}/v0/b/${bucket.name}/o/${encodeURIComponent(p)}?alt=media&token=${token}`,
    );
  }
  return { url: urls[0]!, thumbnailUrl: urls[1]!, ...paths };
}

async function main() {
  await wipe();
  await root
    .collection('settings')
    .doc('general')
    .set({
      restaurantName: 'Kedai Makan Demo',
      tagline: 'Home-style Malaysian food, delivered to your hostel',
      currency: 'MYR',
      timezone: 'Asia/Kuala_Lumpur',
      acceptingOrders: true,
      deliveryFee: 100,
      paymentTimeoutMinutes: 15,
      announcement: '',
      contactInformation: { phone: '', email: '', whatsapp: '012-345 6789', address: '' },
      createdAt: ts,
      updatedAt: ts,
    });
  await admin(OWNER.email, OWNER.password, 'Demo Owner', 'owner');
  await admin(STAFF.email, STAFF.password, 'Demo Staff', 'staff');

  const buildings = ['LY5', 'LY6', 'LY7', 'LY8'];
  for (const [i, code] of buildings.entries()) {
    await root
      .collection('buildings')
      .doc(code.toLowerCase())
      .set({ name: code, code, active: true, displayOrder: i, createdAt: ts, updatedAt: ts });
  }
  const categories = [
    ['rice', 'Rice Meals'],
    ['noodles', 'Noodles'],
    ['drinks', 'Drinks'],
  ] as const;
  for (const [i, [id, name]] of categories.entries()) {
    await root.collection('menu_categories').doc(id).set({
      name,
      description: '',
      image: null,
      displayOrder: i,
      visibility: 'visible',
      active: true,
      createdAt: ts,
      updatedAt: ts,
    });
  }
  const items: {
    id: string;
    name: string;
    price: number;
    cat: string;
    qty: number;
    track?: boolean;
    status: string;
    desc: string;
    color: [number, number, number];
  }[] = [
    {
      id: 'chicken-rice',
      name: 'Chicken Rice',
      price: 1000,
      cat: 'rice',
      qty: 20,
      status: 'available',
      desc: 'Steamed chicken, fragrant rice, chilli sauce',
      color: [230, 190, 120],
    },
    {
      id: 'fried-rice',
      name: 'Fried Rice',
      price: 900,
      cat: 'rice',
      qty: 3,
      status: 'limited',
      desc: 'Wok-fried rice with egg',
      color: [200, 150, 60],
    },
    {
      id: 'nasi-lemak',
      name: 'Nasi Lemak',
      price: 800,
      cat: 'rice',
      qty: 0,
      status: 'out_of_stock',
      desc: 'Coconut rice, sambal, anchovies',
      color: [120, 160, 90],
    },
    {
      id: 'mee-goreng',
      name: 'Mee Goreng',
      price: 900,
      cat: 'noodles',
      qty: 15,
      status: 'available',
      desc: 'Spicy fried yellow noodles',
      color: [210, 110, 60],
    },
    {
      id: 'teh-tarik',
      name: 'Teh Tarik',
      price: 250,
      cat: 'drinks',
      qty: 0,
      track: false,
      status: 'available',
      desc: 'Pulled milk tea',
      color: [190, 140, 100],
    },
  ];
  for (const [i, it] of items.entries()) {
    await root
      .collection('menu_items')
      .doc(it.id)
      .set({
        name: it.name,
        description: it.desc,
        price: it.price,
        categoryId: it.cat,
        image: await photo(it.id, it.color),
        additionalImages: [],
        available: true,
        visibility: 'visible',
        trackInventory: it.track ?? true,
        availableQuantity: it.qty,
        reservedQuantity: 0,
        soldQuantity: 0,
        lowStockThreshold: 5,
        maximumQuantityPerOrder: 10,
        availabilityStatus: it.status,
        displayOrder: i,
        createdAt: ts,
        updatedAt: ts,
        createdBy: 'seed',
        updatedBy: 'seed',
      });
  }
  const now = Date.now();
  const H = 3600_000;
  await root
    .collection('ordering_sessions')
    .doc('lunch-today')
    .set({
      name: 'Lunch',
      meal: 'lunch',
      openingAt: Timestamp.fromMillis(now - H),
      closingAt: Timestamp.fromMillis(now + 2 * H),
      deliveryAt: Timestamp.fromMillis(now + 2.5 * H),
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
  await root
    .collection('ordering_sessions')
    .doc('dinner-today')
    .set({
      name: 'Dinner',
      meal: 'dinner',
      openingAt: Timestamp.fromMillis(now + 5 * H),
      closingAt: Timestamp.fromMillis(now + 7 * H),
      deliveryAt: Timestamp.fromMillis(now + 7.5 * H),
      status: 'scheduled',
      manualOverride: null,
      maximumOrders: 50,
      currentOrderCount: 0,
      itemLimits: {},
      itemCounts: {},
      notes: '',
      createdAt: ts,
      updatedAt: ts,
    });
  console.info(`Seeded emulator. Admin login: ${OWNER.email} / ${OWNER.password}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
