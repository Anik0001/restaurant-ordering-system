import type {
  AvailabilityStatus,
  DeliveryStatus,
  OrderStatus,
  PaymentStatus,
  SessionStatus,
} from './constants';
import type { ManualOverride } from './models';

/**
 * Order status transitions an administrator may perform manually.
 * awaiting_payment -> confirmed is performed exclusively by verified payment processing.
 */
const ADMIN_ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  awaiting_payment: ['cancelled'],
  confirmed: ['preparing', 'ready', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['out_for_delivery', 'preparing', 'cancelled'],
  out_for_delivery: ['delivered', 'ready'],
  delivered: [],
  cancelled: [],
};

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

export function canAdminTransitionOrder(
  from: OrderStatus,
  to: OrderStatus,
  paymentStatus: PaymentStatus,
): TransitionCheck {
  if (from === to) return { ok: false, reason: `Order is already ${to}.` };
  if (!ADMIN_ORDER_TRANSITIONS[from].includes(to)) {
    return { ok: false, reason: `Cannot change order from ${from} to ${to}.` };
  }
  const fulfilmentStates: OrderStatus[] = ['preparing', 'ready', 'out_for_delivery', 'delivered'];
  if (fulfilmentStates.includes(to) && paymentStatus !== 'paid') {
    return { ok: false, reason: 'Only paid orders can be prepared or delivered.' };
  }
  return { ok: true };
}

export function allowedAdminOrderTransitions(
  from: OrderStatus,
  paymentStatus: PaymentStatus,
): OrderStatus[] {
  return ADMIN_ORDER_TRANSITIONS[from].filter(
    (to) => canAdminTransitionOrder(from, to, paymentStatus).ok,
  );
}

const DELIVERY_TRANSITIONS: Record<DeliveryStatus, readonly DeliveryStatus[]> = {
  pending: ['preparing', 'ready', 'out_for_delivery'],
  preparing: ['ready', 'out_for_delivery', 'pending'],
  ready: ['out_for_delivery', 'preparing'],
  out_for_delivery: ['delivered', 'ready'],
  delivered: [],
};

export function canTransitionDelivery(from: DeliveryStatus, to: DeliveryStatus): TransitionCheck {
  if (from === to) return { ok: false, reason: `Batch is already ${to}.` };
  if (!DELIVERY_TRANSITIONS[from].includes(to)) {
    return { ok: false, reason: `Cannot change batch from ${from} to ${to}.` };
  }
  return { ok: true };
}

/** Order status mirrored onto every order of a batch when the batch status changes. */
export const DELIVERY_TO_ORDER_STATUS: Record<DeliveryStatus, OrderStatus> = {
  pending: 'confirmed',
  preparing: 'preparing',
  ready: 'ready',
  out_for_delivery: 'out_for_delivery',
  delivered: 'delivered',
};

/** Orders that may be grouped into a delivery batch. */
export function isOrderBatchEligible(orderStatus: OrderStatus, paymentStatus: PaymentStatus) {
  return (
    paymentStatus === 'paid' &&
    (orderStatus === 'confirmed' || orderStatus === 'preparing' || orderStatus === 'ready')
  );
}

export interface AvailabilityInput {
  available: boolean;
  trackInventory: boolean;
  availableQuantity: number;
  lowStockThreshold: number;
}

export function deriveAvailabilityStatus(item: AvailabilityInput): AvailabilityStatus {
  if (!item.available) return 'unavailable';
  if (!item.trackInventory) return 'available';
  if (item.availableQuantity <= 0) return 'out_of_stock';
  if (item.availableQuantity <= item.lowStockThreshold) return 'limited';
  return 'available';
}

export interface SessionTimingInput {
  status: SessionStatus;
  manualOverride: ManualOverride;
  openingAtMs: number;
  closingAtMs: number;
  maximumOrders: number;
  currentOrderCount: number;
}

export type SessionAcceptance =
  | { accepting: true }
  | {
      accepting: false;
      reason: 'cancelled' | 'completed' | 'closed' | 'not_yet_open' | 'ended' | 'full';
    };

/**
 * Authoritative rule for whether a session accepts new checkouts at server time `nowMs`.
 * Manual override wins over the schedule; capacity is always enforced.
 */
export function evaluateSessionAcceptance(s: SessionTimingInput, nowMs: number): SessionAcceptance {
  if (s.status === 'cancelled') return { accepting: false, reason: 'cancelled' };
  if (s.status === 'completed') return { accepting: false, reason: 'completed' };
  if (s.manualOverride === 'closed') return { accepting: false, reason: 'closed' };
  if (s.manualOverride !== 'open') {
    if (nowMs < s.openingAtMs) return { accepting: false, reason: 'not_yet_open' };
    if (nowMs >= s.closingAtMs) return { accepting: false, reason: 'ended' };
  }
  if (s.maximumOrders > 0 && s.currentOrderCount >= s.maximumOrders) {
    return { accepting: false, reason: 'full' };
  }
  return { accepting: true };
}

/** Status the scheduler should store for display purposes. */
export function computeScheduledSessionStatus(s: SessionTimingInput, nowMs: number): SessionStatus {
  if (s.status === 'cancelled' || s.status === 'completed') return s.status;
  if (s.manualOverride === 'open') return 'open';
  if (s.manualOverride === 'closed') return 'closed';
  if (nowMs < s.openingAtMs) return 'scheduled';
  if (nowMs < s.closingAtMs) return 'open';
  return 'closed';
}
