import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { sha256Hex } from '../shared/crypto';
import { applyGatewayStatus } from '../orders/lifecycle';
import { GatewayAuthError, type PaymentGateway, type RawNotification } from './gateways/types';

export const MAX_WEBHOOK_BYTES = 16 * 1024;

export interface WebhookResult {
  httpStatus: number;
  body: string;
  outcome?: string;
}

/** Flattens a parsed body into string values only (nested/array values are rejected). */
export function normalizeBody(body: unknown): Record<string, string> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
    else return null;
  }
  return out;
}

/**
 * Gateway notification handler:
 *  1. authenticate (signature, or treat as unauthenticated trigger),
 *  2. de-duplicate by event id (replay protection),
 *  3. obtain authoritative status (signed payload or server-to-server query),
 *  4. apply exactly once in a transaction with amount/reference checks.
 * The browser redirect is never trusted for payment state.
 */
export async function handlePaymentNotification(
  store: Firestore,
  restaurantId: string,
  gateway: PaymentGateway,
  n: RawNotification,
): Promise<WebhookResult> {
  if (n.rawBody.length > MAX_WEBHOOK_BYTES) return { httpStatus: 413, body: 'Too large' };
  let verified;
  try {
    verified = await gateway.verifyNotification(n);
  } catch (err) {
    if (err instanceof GatewayAuthError) {
      logger.warn('Rejected payment notification', { gateway: gateway.id, reason: err.message });
      return { httpStatus: 401, body: 'Invalid signature' };
    }
    throw err;
  }

  const eventRef = store
    .collection('webhook_events')
    .doc(sha256Hex(`${gateway.id}|${verified.eventId}`));
  const already = await store.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    if (snap.exists && snap.get('status') === 'processed') return true;
    tx.set(
      eventRef,
      {
        gateway: gateway.id,
        billId: verified.billId,
        status: 'received',
        attempts: FieldValue.increment(1),
        receivedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return false;
  });
  if (already) return { httpStatus: 200, body: 'OK', outcome: 'replay' };

  const status = verified.status ?? (await gateway.fetchStatus(verified.billId));
  if (status.billId !== verified.billId) return { httpStatus: 400, body: 'Bill mismatch' };
  const outcome = await applyGatewayStatus(store, restaurantId, gateway.id, status);
  await eventRef.set(
    { status: 'processed', outcome, processedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  if (outcome === 'flagged' || outcome === 'unknown_bill') {
    logger.error('Payment notification needs review', { billId: verified.billId, outcome });
  }
  return { httpStatus: 200, body: 'OK', outcome };
}
