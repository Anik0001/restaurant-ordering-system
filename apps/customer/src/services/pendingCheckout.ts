import type { CreateCheckoutInput } from '@ro/validation';

const KEY = 'pendingCheckout.v1';

export interface PendingCheckout {
  payload: CreateCheckoutInput;
  createdAt: number;
  result?: { orderId: string; orderNumber: number; token: string; paymentUrl: string };
}

export function savePendingCheckout(p: PendingCheckout) {
  sessionStorage.setItem(KEY, JSON.stringify(p));
}
export function loadPendingCheckout(): PendingCheckout | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as PendingCheckout | null;
    if (!p || Date.now() - p.createdAt > 30 * 60_000) return null;
    return p;
  } catch {
    return null;
  }
}
export const clearPendingCheckout = () => sessionStorage.removeItem(KEY);

/** 128-bit random idempotency key. */
export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
