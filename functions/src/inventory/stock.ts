import { FieldValue, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { deriveAvailabilityStatus, type InventoryAdjustmentType } from '@ro/shared-types';
import type { Refs } from '../shared/firebase';

export interface StockFields {
  name: string;
  available: boolean;
  trackInventory: boolean;
  availableQuantity: number;
  reservedQuantity: number;
  soldQuantity: number;
  lowStockThreshold: number;
}

export interface StockDelta {
  available?: number;
  reserved?: number;
  sold?: number;
}

/** Pure: applies a delta, refusing any result that would make a counter negative. */
export function applyStockDelta(
  s: StockFields,
  d: StockDelta,
): { ok: true; next: StockFields } | { ok: false; reason: string } {
  const next: StockFields = {
    ...s,
    availableQuantity: s.availableQuantity + (d.available ?? 0),
    reservedQuantity: s.reservedQuantity + (d.reserved ?? 0),
    soldQuantity: s.soldQuantity + (d.sold ?? 0),
  };
  if (s.trackInventory && next.availableQuantity < 0) {
    return { ok: false, reason: `Only ${s.availableQuantity} ${s.name} left.` };
  }
  if (next.reservedQuantity < 0) next.reservedQuantity = 0; // defensive: never negative
  if (!s.trackInventory) next.availableQuantity = Math.max(0, next.availableQuantity);
  return { ok: true, next };
}

export function stockUpdatePayload(next: StockFields, updatedBy: string) {
  return {
    availableQuantity: next.availableQuantity,
    reservedQuantity: next.reservedQuantity,
    soldQuantity: next.soldQuantity,
    trackInventory: next.trackInventory,
    availabilityStatus: deriveAvailabilityStatus(next),
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy,
  };
}

export function readStock(data: FirebaseFirestore.DocumentData): StockFields {
  return {
    name: String(data['name'] ?? ''),
    available: data['available'] === true,
    trackInventory: data['trackInventory'] === true,
    availableQuantity: Number(data['availableQuantity'] ?? 0),
    reservedQuantity: Number(data['reservedQuantity'] ?? 0),
    soldQuantity: Number(data['soldQuantity'] ?? 0),
    lowStockThreshold: Number(data['lowStockThreshold'] ?? 0),
  };
}

export interface InventoryLogInput {
  itemId: string;
  itemName: string;
  previousQuantity: number;
  newQuantity: number;
  type: InventoryAdjustmentType;
  reason: string;
  administratorId: string | null;
  orderId: string | null;
}

export function writeInventoryLog(tx: Transaction, r: Refs, log: InventoryLogInput) {
  tx.set(r.inventoryLogs.doc(), {
    itemId: log.itemId,
    itemNameSnapshot: log.itemName,
    previousQuantity: log.previousQuantity,
    newQuantity: log.newQuantity,
    adjustmentAmount: log.newQuantity - log.previousQuantity,
    adjustmentReason: log.reason,
    adjustmentType: log.type,
    administratorId: log.administratorId,
    orderId: log.orderId,
    timestamp: FieldValue.serverTimestamp(),
  });
}

export interface ReservationLine {
  itemId: string;
  quantity: number;
  tracked: boolean;
}

/**
 * Transitions the stock of each reserved line inside an existing transaction.
 * All item documents must already have been read by the caller (Firestore requires
 * reads before writes), and are passed in `items`.
 */
export function transitionReservation(
  tx: Transaction,
  r: Refs,
  items: Map<string, { ref: DocumentReference; stock: StockFields }>,
  lines: ReservationLine[],
  kind: 'commit' | 'release' | 'commit_from_released',
  orderId: string,
): { ok: true } | { ok: false; reason: string } {
  const planned: {
    ref: DocumentReference;
    line: ReservationLine;
    before: StockFields;
    next: StockFields;
  }[] = [];
  for (const line of lines) {
    const entry = items.get(line.itemId);
    if (!entry) continue; // item deleted: nothing to adjust
    const delta: StockDelta =
      kind === 'commit'
        ? { reserved: -line.quantity, sold: line.quantity }
        : kind === 'release'
          ? { reserved: -line.quantity, available: line.tracked ? line.quantity : 0 }
          : { available: line.tracked ? -line.quantity : 0, sold: line.quantity };
    const stock = entry.stock;
    const res = applyStockDelta(stock, delta);
    if (!res.ok) return res;
    planned.push({ ref: entry.ref, line, before: stock, next: res.next });
    entry.stock = res.next; // allow multiple lines of the same item
  }
  for (const p of planned) {
    tx.update(p.ref, stockUpdatePayload(p.next, 'system'));
    if (p.line.tracked && p.before.availableQuantity !== p.next.availableQuantity) {
      writeInventoryLog(tx, r, {
        itemId: p.line.itemId,
        itemName: p.before.name,
        previousQuantity: p.before.availableQuantity,
        newQuantity: p.next.availableQuantity,
        type: kind === 'release' ? 'reservation_release' : 'sale',
        reason: kind === 'release' ? 'Unpaid order released' : 'Late payment after expiry',
        administratorId: null,
        orderId,
      });
    }
  }
  return { ok: true };
}
