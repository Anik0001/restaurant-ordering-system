import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { hmacSha256Hex, randomToken, safeEqual } from '../../shared/crypto';
import {
  GatewayAuthError,
  GatewayRequestError,
  type CreatePaymentInput,
  type CreatedPayment,
  type GatewayBillStatus,
  type PaymentGateway,
  type RawNotification,
  type VerifiedNotification,
} from './types';

/**
 * LOCAL DEVELOPMENT ONLY. Simulates a hosted checkout so the complete flow can be
 * exercised in the Firebase Emulator Suite. The factory refuses to construct this
 * gateway outside the emulator / test environment.
 */
export const MOCK_SIGNING_KEY = 'emulator-only-mock-gateway-key';

export class MockGateway implements PaymentGateway {
  readonly id = 'mock' as const;
  constructor(
    private readonly store: Firestore,
    private readonly pageUrl: string,
  ) {}

  async createPayment(input: CreatePaymentInput): Promise<CreatedPayment> {
    const billId = `mock_${randomToken().slice(0, 20)}`;
    await this.store.collection('mock_bills').doc(billId).set({
      amount: input.amount,
      orderReference: input.orderId,
      state: 'pending',
      callbackUrl: input.callbackUrl,
      redirectUrl: input.redirectUrl,
      description: input.description,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { billId, paymentUrl: `${this.pageUrl}?bill=${billId}` };
  }

  async verifyNotification(n: RawNotification): Promise<VerifiedNotification> {
    const sig = n.headers['x-mock-signature'];
    const expected = hmacSha256Hex(MOCK_SIGNING_KEY, n.rawBody.toString('utf8'));
    if (typeof sig !== 'string' || !safeEqual(sig, expected)) {
      throw new GatewayAuthError('Invalid mock signature');
    }
    const billId = n.body['bill'] ?? '';
    return { billId, eventId: `${billId}:${n.body['state'] ?? ''}`, status: null };
  }

  async fetchStatus(billId: string): Promise<GatewayBillStatus> {
    const snap = await this.store.collection('mock_bills').doc(billId).get();
    if (!snap.exists) throw new GatewayRequestError('Unknown mock bill');
    const state = snap.get('state') as string;
    return {
      billId,
      state: state === 'paid' ? 'paid' : state === 'failed' ? 'failed' : 'pending',
      amount: snap.get('amount') as number,
      currency: 'MYR',
      orderReference: snap.get('orderReference') as string,
      transactionId: `mocktx_${billId}`,
      paidAtMs: state === 'paid' ? Date.now() : null,
    };
  }

  async cancelPayment(billId: string): Promise<void> {
    const ref = this.store.collection('mock_bills').doc(billId);
    await this.store.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists && snap.get('state') === 'pending') tx.update(ref, { state: 'cancelled' });
    });
  }
}
