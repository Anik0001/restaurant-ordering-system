import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { getAuth } from 'firebase-admin/auth';

export function adminApp() {
  return getApps()[0] ?? initializeApp();
}

let firestore: Firestore | undefined;
export function db(): Firestore {
  if (!firestore) {
    firestore = getFirestore(adminApp());
    firestore.settings({ ignoreUndefinedProperties: true });
  }
  return firestore;
}

export const bucket = () => getStorage(adminApp()).bucket();
export const auth = () => getAuth(adminApp());

/** Centralised Firestore paths. Every restaurant-scoped document lives under restaurants/{rid}. */
export function refs(store: Firestore, rid: string) {
  const root = store.collection('restaurants').doc(rid);
  return {
    root,
    settings: root.collection('settings').doc('general'),
    counters: root.collection('counters'),
    categories: root.collection('menu_categories'),
    items: root.collection('menu_items'),
    buildings: root.collection('buildings'),
    sessions: root.collection('ordering_sessions'),
    orders: root.collection('orders'),
    inventoryLogs: root.collection('inventory_logs'),
    batches: root.collection('delivery_batches'),
    adminUsers: root.collection('admin_users'),
    auditLogs: root.collection('audit_logs'),
    salesSummaries: root.collection('sales_summaries'),
    checkoutRequests: root.collection('checkout_requests'),
    payments: store.collection('payment_records'),
    webhookEvents: store.collection('webhook_events'),
    rateLimits: store.collection('rate_limits'),
  };
}
export type Refs = ReturnType<typeof refs>;

export type Bucket = ReturnType<typeof bucket>;
