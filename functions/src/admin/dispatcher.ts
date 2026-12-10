import type { Firestore } from 'firebase-admin/firestore';
import type { Auth } from 'firebase-admin/auth';
import {
  ADMIN_ACTION_ROLES,
  adminActionSchemas,
  adminRequestSchema,
  type AdminActionName,
  type AdminActionOutput,
  type AdminActionParsed,
} from '@ro/validation';
import { requireAdmin, type AdminContext } from '../auth/adminAuth';
import { fail } from '../shared/errors';
import { refs, type Bucket } from '../shared/firebase';
import { RATE_LIMITS, enforceRateLimits } from '../security/rateLimit';
import { applyGatewayStatus } from '../orders/lifecycle';
import { recordRefund, updateOrderStatus } from '../orders/adminOrders';
import { adjustInventory } from '../inventory/adjust';
import { createSession, setSessionState, updateSession } from '../sessions/sessions';
import {
  generateDeliveryBatches,
  markBatchDelivered,
  updateDeliveryStatus,
} from '../deliveries/deliveries';
import {
  createMenuItem,
  removeMenuItemImage,
  reorderCollection,
  setMenuItemImage,
  setMenuItemVisibility,
  updateMenuItem,
} from './menu';
import {
  createBuilding,
  createCategory,
  removeCategoryImage,
  setCategoryArchived,
  setCategoryImage,
  updateBuilding,
  updateCategory,
  updateSettings,
} from './catalog';
import { createAdminUser, updateAdminUser } from './adminUsers';
import { writeAudit } from './audit';
import type { PaymentGateway } from '../payments/gateways/types';

export interface AdminDeps {
  store: Firestore;
  bucket: () => Bucket;
  auth: () => Auth;
  gateway: () => PaymentGateway;
  restaurantId: string;
}

type Handler<A extends AdminActionName> = (
  deps: AdminDeps,
  ctx: AdminContext,
  input: AdminActionParsed<A>,
) => Promise<AdminActionOutput<A>>;

const handlers: { [A in AdminActionName]: Handler<A> } = {
  'menu.create': (d, c, i) => createMenuItem(d.store, c, i),
  'menu.update': (d, c, i) => updateMenuItem(d.store, c, i),
  'menu.archive': (d, c, i) => setMenuItemVisibility(d.store, c, i.itemId, 'archived'),
  'menu.restore': (d, c, i) => setMenuItemVisibility(d.store, c, i.itemId, 'hidden'),
  'menu.reorder': (d, c, i) => reorderCollection(d.store, c, 'items', i.orderedIds),
  'menu.setImage': (d, c, i) => setMenuItemImage(d.store, d.bucket(), c, i),
  'menu.removeImage': (d, c, i) => removeMenuItemImage(d.store, d.bucket(), c, i),
  'inventory.adjust': (d, c, i) => adjustInventory(d.store, c, i),
  'category.create': (d, c, i) => createCategory(d.store, c, i),
  'category.update': (d, c, i) => updateCategory(d.store, c, i),
  'category.archive': (d, c, i) => setCategoryArchived(d.store, c, i.categoryId, true),
  'category.restore': (d, c, i) => setCategoryArchived(d.store, c, i.categoryId, false),
  'category.reorder': (d, c, i) => reorderCollection(d.store, c, 'categories', i.orderedIds),
  'category.setImage': (d, c, i) => setCategoryImage(d.store, d.bucket(), c, i),
  'category.removeImage': (d, c, i) => removeCategoryImage(d.store, d.bucket(), c, i.categoryId),
  'building.create': (d, c, i) => createBuilding(d.store, c, i),
  'building.update': (d, c, i) => updateBuilding(d.store, c, i),
  'building.reorder': (d, c, i) => reorderCollection(d.store, c, 'buildings', i.orderedIds),
  'session.create': (d, c, i) => createSession(d.store, c, i),
  'session.update': (d, c, i) => updateSession(d.store, c, i),
  'session.setState': (d, c, i) => setSessionState(d.store, c, i),
  'order.updateStatus': (d, c, i) => updateOrderStatus(d.store, c, i),
  'order.recordRefund': (d, c, i) => recordRefund(d.store, c, i),
  'payment.reconcile': (d, c, i) => reconcilePayment(d, c, i.orderId),
  'delivery.generateBatches': (d, c, i) => generateDeliveryBatches(d.store, c, i),
  'delivery.updateStatus': (d, c, i) => updateDeliveryStatus(d.store, c, i),
  'delivery.markDelivered': (d, c, i) => markBatchDelivered(d.store, c, i),
  'settings.update': (d, c, i) => updateSettings(d.store, c, i),
  'adminUser.create': (d, c, i) => createAdminUser(d.store, d.auth(), c, i),
  'adminUser.update': (d, c, i) => updateAdminUser(d.store, d.auth(), c, i),
};

/** Re-queries the gateway for an order and applies the authoritative result. */
async function reconcilePayment(deps: AdminDeps, ctx: AdminContext, orderId: string) {
  const r = refs(deps.store, ctx.restaurantId);
  const order = await r.orders.doc(orderId).get();
  if (!order.exists) throw fail('not-found', 'Order not found.');
  const recordId = order.get('paymentRecordId') as string | null;
  if (!recordId) throw fail('failed-precondition', 'This order has no payment record.');
  const record = await r.payments.doc(recordId).get();
  const gateway = deps.gateway();
  if (record.get('gateway') !== gateway.id) {
    throw fail('failed-precondition', 'The order was paid through a different gateway.');
  }
  const status = await gateway.fetchStatus(record.get('gatewayBillId') as string);
  const outcome = await applyGatewayStatus(deps.store, ctx.restaurantId, gateway.id, status);
  const batch = deps.store.batch();
  writeAudit(batch, r, ctx, {
    action: 'payment.reconciled',
    targetCollection: 'orders',
    targetDocumentId: orderId,
    newValues: { gatewayState: status.state, outcome },
  });
  await batch.commit();
  const after = await r.orders.doc(orderId).get();
  return {
    paymentStatus: String(after.get('paymentStatus')),
    orderStatus: String(after.get('orderStatus')),
  };
}

export function isAdminAction(name: string): name is AdminActionName {
  return Object.prototype.hasOwnProperty.call(adminActionSchemas, name);
}

/**
 * Single entry point for privileged operations: authenticates, authorises by role,
 * rate-limits, validates with the shared Zod schema and dispatches.
 */
export async function dispatchAdminAction(
  deps: AdminDeps,
  authCtx: { uid: string; token: Record<string, unknown> } | undefined,
  raw: unknown,
): Promise<unknown> {
  const req = adminRequestSchema.parse(raw);
  if (!isAdminAction(req.action)) throw fail('invalid-argument', 'Unknown action.');
  const action = req.action;
  const ctx = await requireAdmin(
    deps.store,
    authCtx,
    deps.restaurantId,
    ADMIN_ACTION_ROLES[action],
    req.requestId,
  );
  await enforceRateLimits(deps.store, [{ rule: RATE_LIMITS.adminUser, key: ctx.uid }]);
  const input = adminActionSchemas[action].parse(req.payload);
  const handler = handlers[action] as Handler<typeof action>;
  return handler(deps, ctx, input as AdminActionParsed<typeof action>);
}
