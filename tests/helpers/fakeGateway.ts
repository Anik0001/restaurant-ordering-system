import type {
  CreatePaymentInput,
  GatewayBillStatus,
  PaymentGateway,
  RawNotification,
  VerifiedNotification,
} from '../../functions/src/payments/gateways/types';
import { GatewayAuthError } from '../../functions/src/payments/gateways/types';

/**
 * Deterministic in-memory gateway for integration tests. Notifications are
 * "signed" with a shared test secret in the x-test-signature header.
 */
export class FakeGateway implements PaymentGateway {
  readonly id = 'mock' as const;
  bills = new Map<
    string,
    { input: CreatePaymentInput; state: GatewayBillStatus['state']; amount: number }
  >();
  failCreate = false;
  cancelled: string[] = [];
  private seq = 0;

  async createPayment(input: CreatePaymentInput) {
    if (this.failCreate) throw new Error('gateway down');
    const billId = `bill${++this.seq}`;
    this.bills.set(billId, { input, state: 'pending', amount: input.amount });
    return { billId, paymentUrl: `https://pay.test/${billId}` };
  }

  billFor(orderId: string): string {
    for (const [id, b] of this.bills) if (b.input.orderId === orderId) return id;
    throw new Error(`No bill for ${orderId}`);
  }

  status(billId: string, overrides: Partial<GatewayBillStatus> = {}): GatewayBillStatus {
    const b = this.bills.get(billId)!;
    return {
      billId,
      state: b.state,
      amount: b.amount,
      currency: 'MYR',
      orderReference: b.input.orderId,
      transactionId: `tx-${billId}`,
      paidAtMs: b.state === 'paid' ? Date.now() : null,
      ...overrides,
    };
  }

  async verifyNotification(n: RawNotification): Promise<VerifiedNotification> {
    if (n.headers['x-test-signature'] !== 'valid') throw new GatewayAuthError('bad signature');
    const billId = n.body['bill'] ?? '';
    return { billId, eventId: `${billId}:${n.body['state']}`, status: null };
  }

  async fetchStatus(billId: string) {
    return this.status(billId);
  }

  async cancelPayment(billId: string) {
    this.cancelled.push(billId);
  }
}
