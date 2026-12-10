import { hmacSha256Hex, safeEqual } from '../../shared/crypto';
import {
  GatewayAuthError,
  GatewayRequestError,
  postForm,
  type CreatePaymentInput,
  type CreatedPayment,
  type GatewayBillStatus,
  type PaymentGateway,
  type RawNotification,
  type VerifiedNotification,
} from './types';

export interface BillplzConfig {
  apiKey: string;
  xSignatureKey: string;
  collectionId: string;
  sandbox: boolean;
}

const BILL_ID = /^[A-Za-z0-9_-]{4,64}$/;

/**
 * Billplz X-Signature: every key/value pair except x_signature is concatenated as
 * `${key}${value}`, the strings are sorted ascending (case-insensitive) and joined with
 * "|", then signed with HMAC-SHA256 using the collection's X Signature Key.
 */
export function billplzSignatureSource(body: Record<string, string>): string {
  return Object.entries(body)
    .filter(([k]) => k !== 'x_signature')
    .map(([k, v]) => `${k}${v}`)
    .sort((a, b) => {
      const la = a.toLowerCase();
      const lb = b.toLowerCase();
      return la < lb ? -1 : la > lb ? 1 : 0;
    })
    .join('|');
}

export function verifyBillplzSignature(body: Record<string, string>, key: string): boolean {
  const provided = body['x_signature'];
  if (!provided || !/^[a-f0-9]{64}$/i.test(provided)) return false;
  const expected = hmacSha256Hex(key, billplzSignatureSource(body));
  return safeEqual(expected, provided.toLowerCase());
}

export class BillplzGateway implements PaymentGateway {
  readonly id = 'billplz' as const;
  constructor(private readonly cfg: BillplzConfig) {}

  private get base() {
    return this.cfg.sandbox ? 'https://www.billplz-sandbox.com' : 'https://www.billplz.com';
  }
  private get authHeader() {
    return { authorization: `Basic ${Buffer.from(`${this.cfg.apiKey}:`).toString('base64')}` };
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatedPayment> {
    const res = await postForm(
      `${this.base}/api/v3/bills`,
      {
        collection_id: this.cfg.collectionId,
        mobile: input.customerPhone.replace(/^\+/, ''),
        name: input.customerName.slice(0, 255),
        amount: String(input.amount),
        callback_url: input.callbackUrl,
        redirect_url: input.redirectUrl,
        description: input.description.slice(0, 200),
        reference_1_label: 'Order',
        reference_1: input.orderId,
      },
      this.authHeader,
    );
    if (!res.ok) throw new GatewayRequestError(`Billplz create bill failed (${res.status})`);
    const json = (await res.json()) as { id?: unknown; url?: unknown; amount?: unknown };
    if (typeof json.id !== 'string' || typeof json.url !== 'string') {
      throw new GatewayRequestError('Billplz returned an unexpected response');
    }
    if (Number(json.amount) !== input.amount) {
      throw new GatewayRequestError('Billplz bill amount mismatch');
    }
    return { billId: json.id, paymentUrl: json.url };
  }

  async verifyNotification(n: RawNotification): Promise<VerifiedNotification> {
    if (!verifyBillplzSignature(n.body, this.cfg.xSignatureKey)) {
      throw new GatewayAuthError('Invalid Billplz X-Signature');
    }
    const billId = n.body['id'] ?? '';
    if (!BILL_ID.test(billId)) throw new GatewayAuthError('Invalid bill id');
    const paid = n.body['paid'] === 'true';
    const state = n.body['state'];
    const amount = Number(n.body['paid_amount'] || n.body['amount']);
    const paidAt = n.body['paid_at'] ? Date.parse(n.body['paid_at']) : NaN;
    return {
      billId,
      eventId: `${billId}:${state ?? ''}:${paid}:${n.body['paid_at'] ?? ''}`,
      status: {
        billId,
        state: paid ? 'paid' : state === 'deleted' ? 'failed' : 'pending',
        amount: Number.isSafeInteger(amount) ? amount : -1,
        currency: 'MYR',
        orderReference: null,
        transactionId: billId,
        paidAtMs: Number.isFinite(paidAt) ? paidAt : null,
      },
    };
  }

  async fetchStatus(billId: string): Promise<GatewayBillStatus> {
    if (!BILL_ID.test(billId)) throw new GatewayRequestError('Invalid bill id');
    const res = await fetch(`${this.base}/api/v3/bills/${encodeURIComponent(billId)}`, {
      headers: this.authHeader,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new GatewayRequestError(`Billplz get bill failed (${res.status})`);
    const b = (await res.json()) as Record<string, unknown>;
    const paid = b['paid'] === true;
    const amount = Number(paid ? (b['paid_amount'] ?? b['amount']) : b['amount']);
    const paidAt = typeof b['paid_at'] === 'string' ? Date.parse(b['paid_at']) : NaN;
    return {
      billId,
      state: paid ? 'paid' : b['state'] === 'deleted' ? 'failed' : 'pending',
      amount: Number.isSafeInteger(amount) ? amount : -1,
      currency: 'MYR',
      orderReference: typeof b['reference_1'] === 'string' ? b['reference_1'] : null,
      transactionId: billId,
      paidAtMs: Number.isFinite(paidAt) ? paidAt : null,
    };
  }

  async cancelPayment(billId: string): Promise<void> {
    if (!BILL_ID.test(billId)) return;
    await fetch(`${this.base}/api/v3/bills/${encodeURIComponent(billId)}`, {
      method: 'DELETE',
      headers: this.authHeader,
      signal: AbortSignal.timeout(15_000),
    }).catch(() => undefined);
  }
}
