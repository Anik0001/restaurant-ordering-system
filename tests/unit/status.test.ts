import { describe, expect, it } from 'vitest';
import {
  allowedAdminOrderTransitions,
  canAdminTransitionOrder,
  canTransitionDelivery,
  computeScheduledSessionStatus,
  deriveAvailabilityStatus,
  evaluateSessionAcceptance,
  isOrderBatchEligible,
} from '@ro/shared-types';

describe('order status transitions', () => {
  it('rejects marking an unpaid order delivered', () => {
    expect(canAdminTransitionOrder('awaiting_payment', 'delivered', 'pending').ok).toBe(false);
    expect(canAdminTransitionOrder('confirmed', 'preparing', 'pending').ok).toBe(false);
  });
  it('allows the normal fulfilment flow for paid orders', () => {
    expect(canAdminTransitionOrder('confirmed', 'preparing', 'paid').ok).toBe(true);
    expect(canAdminTransitionOrder('preparing', 'ready', 'paid').ok).toBe(true);
    expect(canAdminTransitionOrder('ready', 'out_for_delivery', 'paid').ok).toBe(true);
    expect(canAdminTransitionOrder('out_for_delivery', 'delivered', 'paid').ok).toBe(true);
  });
  it('never lets an admin confirm payment manually', () => {
    expect(canAdminTransitionOrder('awaiting_payment', 'confirmed', 'pending').ok).toBe(false);
    expect(allowedAdminOrderTransitions('awaiting_payment', 'pending')).toEqual(['cancelled']);
  });
  it('treats delivered and cancelled as terminal', () => {
    expect(allowedAdminOrderTransitions('delivered', 'paid')).toEqual([]);
    expect(allowedAdminOrderTransitions('cancelled', 'paid')).toEqual([]);
  });
  it('only batches paid, active orders', () => {
    expect(isOrderBatchEligible('confirmed', 'paid')).toBe(true);
    expect(isOrderBatchEligible('awaiting_payment', 'pending')).toBe(false);
    expect(isOrderBatchEligible('cancelled', 'paid')).toBe(false);
    expect(isOrderBatchEligible('delivered', 'paid')).toBe(false);
  });
});

describe('delivery batch transitions', () => {
  it('rejects a second delivery confirmation', () => {
    expect(canTransitionDelivery('delivered', 'delivered').ok).toBe(false);
  });
  it('permits forward progress', () => {
    expect(canTransitionDelivery('pending', 'preparing').ok).toBe(true);
    expect(canTransitionDelivery('out_for_delivery', 'delivered').ok).toBe(true);
    expect(canTransitionDelivery('pending', 'delivered').ok).toBe(false);
  });
});

describe('availability status', () => {
  const base = {
    available: true,
    trackInventory: true,
    availableQuantity: 20,
    lowStockThreshold: 5,
  };
  it('derives each state', () => {
    expect(deriveAvailabilityStatus(base)).toBe('available');
    expect(deriveAvailabilityStatus({ ...base, availableQuantity: 3 })).toBe('limited');
    expect(deriveAvailabilityStatus({ ...base, availableQuantity: 0 })).toBe('out_of_stock');
    expect(deriveAvailabilityStatus({ ...base, available: false })).toBe('unavailable');
    expect(deriveAvailabilityStatus({ ...base, trackInventory: false, availableQuantity: 0 })).toBe(
      'available',
    );
  });
});

describe('session acceptance (server time)', () => {
  const s = {
    status: 'scheduled' as const,
    manualOverride: null,
    openingAtMs: 1000,
    closingAtMs: 2000,
    maximumOrders: 0,
    currentOrderCount: 0,
  };
  it('follows the schedule', () => {
    expect(evaluateSessionAcceptance(s, 999)).toEqual({ accepting: false, reason: 'not_yet_open' });
    expect(evaluateSessionAcceptance(s, 1000)).toEqual({ accepting: true });
    expect(evaluateSessionAcceptance(s, 2000)).toEqual({ accepting: false, reason: 'ended' });
  });
  it('honours manual overrides', () => {
    expect(evaluateSessionAcceptance({ ...s, manualOverride: 'open' }, 5000).accepting).toBe(true);
    expect(evaluateSessionAcceptance({ ...s, manualOverride: 'closed' }, 1500).accepting).toBe(
      false,
    );
  });
  it('enforces capacity and terminal states', () => {
    expect(
      evaluateSessionAcceptance({ ...s, maximumOrders: 2, currentOrderCount: 2 }, 1500),
    ).toEqual({ accepting: false, reason: 'full' });
    expect(
      evaluateSessionAcceptance({ ...s, status: 'cancelled', manualOverride: 'open' }, 1500)
        .accepting,
    ).toBe(false);
  });
  it('computes display status', () => {
    expect(computeScheduledSessionStatus(s, 500)).toBe('scheduled');
    expect(computeScheduledSessionStatus(s, 1500)).toBe('open');
    expect(computeScheduledSessionStatus(s, 2500)).toBe('closed');
    expect(computeScheduledSessionStatus({ ...s, status: 'completed' }, 1500)).toBe('completed');
  });
});
