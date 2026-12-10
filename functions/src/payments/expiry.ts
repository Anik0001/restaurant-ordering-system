import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import type { Order } from '@ro/shared-types';
import { refs } from '../shared/firebase';
import { applyGatewayStatus, releaseUnpaidOrder } from '../orders/lifecycle';
import type { PaymentGateway } from './gateways/types';

/** Extra time after expiry before releasing stock, for slow FPX bank redirects. */
export const EXPIRY_GRACE_MS = 5 * 60_000;

/**
 * Releases inventory held by unpaid orders whose payment window has passed.
 * Before releasing, the gateway is asked for the authoritative status, so a payment
 * that succeeded but whose notification was delayed is confirmed instead.
 */
export async function expireStaleOrders(
  store: Firestore,
  restaurantId: string,
  gateway: PaymentGateway,
  nowMs = Date.now(),
) {
  const r = refs(store, restaurantId);
  const stale = await r.orders
    .where('paymentStatus', '==', 'pending')
    .where('paymentExpiresAt', '<=', Timestamp.fromMillis(nowMs - EXPIRY_GRACE_MS))
    .limit(100)
    .get();
  const results: Record<string, string> = {};
  for (const doc of stale.docs) {
    const order = doc.data() as Order;
    const record = order.paymentRecordId
      ? await r.payments.doc(order.paymentRecordId).get()
      : null;
    const billId = record?.exists ? (record.get('gatewayBillId') as string) : null;
    try {
      if (billId && order.paymentGateway === gateway.id) {
        const status = await gateway.fetchStatus(billId);
        if (status.state === 'paid') {
          results[doc.id] = await applyGatewayStatus(store, restaurantId, gateway.id, status);
          continue;
        }
        await gateway.cancelPayment(billId);
      }
      const released = await releaseUnpaidOrder(store, restaurantId, doc.id, 'payment_expired');
      results[doc.id] = released ? 'expired' : 'unchanged';
    } catch (err) {
      // Never release stock when the gateway state is unknown; retry on the next run.
      logger.warn('Could not expire order', { orderId: doc.id, err: String(err) });
      results[doc.id] = 'retry';
    }
  }
  return results;
}
