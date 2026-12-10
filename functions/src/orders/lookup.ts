import type { Firestore } from 'firebase-admin/firestore';
import type { Order, PublicOrderView } from '@ro/shared-types';
import { getOrderSchema, maskPhone } from '@ro/validation';
import { refs } from '../shared/firebase';
import { sha256Hex } from '../shared/crypto';
import { fail } from '../shared/errors';

/**
 * Token-gated, read-only order view. The token is hashed and matched against
 * secureAccessTokenHash; order ids and order numbers are never accepted as credentials.
 */
export async function getOrderByToken(
  store: Firestore,
  restaurantId: string,
  rawInput: unknown,
  nowMs = Date.now(),
): Promise<PublicOrderView> {
  const { token } = getOrderSchema.parse(rawInput);
  const snap = await refs(store, restaurantId)
    .orders.where('secureAccessTokenHash', '==', sha256Hex(token))
    .limit(1)
    .get();
  const doc = snap.docs[0];
  if (!doc) throw fail('not-found', 'Order not found. Check that you opened the full link.');
  const o = doc.data() as Order;
  const payable =
    o.paymentStatus === 'pending' &&
    o.orderStatus === 'awaiting_payment' &&
    o.paymentExpiresAt.toMillis() > nowMs;
  return {
    orderId: doc.id,
    orderNumber: o.orderNumber,
    customerName: o.customerName,
    customerPhoneMasked: maskPhone(o.customerPhone),
    buildingName: o.buildingNameSnapshot,
    roomOrFloor: o.roomOrFloor,
    sessionName: o.sessionNameSnapshot,
    deliveryAtMs: o.sessionDeliveryAt.toMillis(),
    items: o.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      lineTotal: i.lineTotal,
    })),
    subtotal: o.subtotal,
    deliveryFee: o.deliveryFee,
    totalAmount: o.totalAmount,
    paymentStatus: o.paymentStatus,
    orderStatus: o.orderStatus,
    paymentUrl: payable ? o.paymentUrl : null,
    paymentExpiresAtMs: o.paymentExpiresAt.toMillis(),
    createdAtMs: o.createdAt.toMillis(),
    deliveredAtMs: o.deliveredAt ? o.deliveredAt.toMillis() : null,
  };
}
