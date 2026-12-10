import type { OrderStatus, PaymentStatus } from './constants';
import type { OrderItemSnapshot, Sen } from './models';

export interface CreateCheckoutResult {
  orderId: string;
  orderNumber: number;
  accessToken: string;
  paymentUrl: string;
  totalAmount: Sen;
}

/** Customer-visible order view returned by the token-gated lookup. */
export interface PublicOrderView {
  orderId: string;
  orderNumber: number;
  customerName: string;
  customerPhoneMasked: string;
  buildingName: string;
  roomOrFloor: string;
  sessionName: string;
  deliveryAtMs: number;
  items: Pick<OrderItemSnapshot, 'name' | 'quantity' | 'unitPrice' | 'lineTotal'>[];
  subtotal: Sen;
  deliveryFee: Sen;
  totalAmount: Sen;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  /** Present only while the payment can still be completed. */
  paymentUrl: string | null;
  paymentExpiresAtMs: number;
  createdAtMs: number;
  deliveredAtMs: number | null;
}

export type ApiErrorCode =
  | 'invalid-argument'
  | 'failed-precondition'
  | 'resource-exhausted'
  | 'not-found'
  | 'permission-denied'
  | 'unauthenticated'
  | 'aborted'
  | 'unavailable'
  | 'internal';
