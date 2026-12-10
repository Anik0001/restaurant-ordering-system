import type { PaymentGatewayId } from '@ro/shared-types';

export interface CreatePaymentInput {
  orderId: string;
  orderNumber: number;
  /** Integer sen. */
  amount: number;
  description: string;
  customerName: string;
  customerPhone: string;
  callbackUrl: string;
  redirectUrl: string;
  expiresAtMs: number;
}

export interface CreatedPayment {
  billId: string;
  paymentUrl: string;
}

export type GatewayState = 'paid' | 'pending' | 'failed';

export interface GatewayBillStatus {
  billId: string;
  state: GatewayState;
  /** Integer sen actually collected/requested by the gateway. */
  amount: number;
  currency: 'MYR';
  /** Our order id, when the gateway echoes it back. */
  orderReference: string | null;
  transactionId: string | null;
  paidAtMs: number | null;
}

export interface RawNotification {
  headers: Record<string, string | string[] | undefined>;
  /** Parsed form/JSON body, string values only. */
  body: Record<string, string>;
  rawBody: Buffer;
}

export interface VerifiedNotification {
  billId: string;
  /** Stable id for replay detection. */
  eventId: string;
  /**
   * Authenticated status carried by the notification itself, or null when the
   * gateway's notifications are not signed and the status must be fetched from its API.
   */
  status: GatewayBillStatus | null;
}

export class GatewayAuthError extends Error {}
export class GatewayRequestError extends Error {}

export interface PaymentGateway {
  readonly id: PaymentGatewayId;
  createPayment(input: CreatePaymentInput): Promise<CreatedPayment>;
  /** Throws GatewayAuthError when the notification cannot be authenticated. */
  verifyNotification(n: RawNotification): Promise<VerifiedNotification>;
  /** Authoritative server-to-server status query. */
  fetchStatus(billId: string): Promise<GatewayBillStatus>;
  /** Best-effort: stop a bill from being paid after our reservation expired. */
  cancelPayment(billId: string): Promise<void>;
}

export async function postForm(
  url: string,
  form: Record<string, string>,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15_000),
  });
}
