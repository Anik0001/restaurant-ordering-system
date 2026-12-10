import type { Firestore } from 'firebase-admin/firestore';
import type { AdminActionParsed } from '@ro/validation';
import type { AdminContext } from '../auth/adminAuth';
import { refs } from '../shared/firebase';
import { fail } from '../shared/errors';
import { writeAudit } from '../admin/audit';
import { readStock, stockUpdatePayload, writeInventoryLog } from './stock';

/** Pure computation of the new available quantity for a manual adjustment. */
export function computeAdjustment(
  current: number,
  type: 'increase' | 'decrease' | 'set' | 'mark_sold_out',
  amount: number,
): { ok: true; next: number } | { ok: false; reason: string } {
  switch (type) {
    case 'increase':
      return { ok: true, next: current + amount };
    case 'decrease':
      if (amount > current) {
        return { ok: false, reason: `Cannot remove ${amount}; only ${current} available.` };
      }
      return { ok: true, next: current - amount };
    case 'set':
      return { ok: true, next: amount };
    case 'mark_sold_out':
      return { ok: true, next: 0 };
  }
}

/**
 * Manual stock adjustment. Runs in a transaction so it composes safely with concurrent
 * checkout reservations; reserved units are never touched by manual adjustments.
 */
export async function adjustInventory(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'inventory.adjust'>,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.items.doc(input.itemId);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Menu item not found.');
    const stock = readStock(snap.data()!);
    if (!stock.trackInventory && (input.type === 'increase' || input.type === 'decrease')) {
      throw fail(
        'failed-precondition',
        'Enable inventory tracking or set an exact quantity first.',
      );
    }
    const base = stock.trackInventory ? stock.availableQuantity : 0;
    const res = computeAdjustment(base, input.type, input.amount);
    if (!res.ok) throw fail('failed-precondition', res.reason);
    const next = { ...stock, trackInventory: true, availableQuantity: res.next };
    tx.update(ref, stockUpdatePayload(next, ctx.uid));
    writeInventoryLog(tx, r, {
      itemId: ref.id,
      itemName: stock.name,
      previousQuantity: base,
      newQuantity: res.next,
      type: input.type,
      reason: input.reason,
      administratorId: ctx.uid,
      orderId: null,
    });
    writeAudit(tx, r, ctx, {
      action:
        input.type === 'mark_sold_out'
          ? 'inventory.marked_sold_out'
          : input.type === 'increase'
            ? 'inventory.stock_increased'
            : input.type === 'decrease'
              ? 'inventory.stock_decreased'
              : 'inventory.stock_set',
      targetCollection: 'menu_items',
      targetDocumentId: ref.id,
      previousValues: { availableQuantity: base, trackInventory: stock.trackInventory },
      newValues: { availableQuantity: res.next, reason: input.reason },
    });
    return { previousQuantity: base, newQuantity: res.next };
  });
}
