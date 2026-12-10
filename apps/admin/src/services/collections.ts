import { collection, doc } from 'firebase/firestore';
import { db, RESTAURANT_ID } from './firebase';

const root = `restaurants/${RESTAURANT_ID}`;
export const col = {
  items: () => collection(db, `${root}/menu_items`),
  categories: () => collection(db, `${root}/menu_categories`),
  buildings: () => collection(db, `${root}/buildings`),
  sessions: () => collection(db, `${root}/ordering_sessions`),
  orders: () => collection(db, `${root}/orders`),
  batches: () => collection(db, `${root}/delivery_batches`),
  inventoryLogs: () => collection(db, `${root}/inventory_logs`),
  auditLogs: () => collection(db, `${root}/audit_logs`),
  salesSummaries: () => collection(db, `${root}/sales_summaries`),
  adminUsers: () => collection(db, `${root}/admin_users`),
  payments: () => collection(db, 'payment_records'),
};
export const settingsRef = () => doc(db, `${root}/settings/general`);
