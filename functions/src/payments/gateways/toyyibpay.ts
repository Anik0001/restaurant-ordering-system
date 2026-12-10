import { parseRinggitToSen } from '@ro/validation';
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

export interface ToyyibPayConfig {
  secretKey: string;
  categoryCode: string;
  sandbox: boolean;
}

const BILL_CODE = /^[A-Za-z0-9]{4,32}$/;

/**
 * toyyibPay callbacks are not signed with a verifiable secret, so the notification is
 * only used as a trigger: the authoritative status is always fetched server-to-server
 * with getBillTransactions before anything is confirmed.
 */
export class ToyyibPayGateway implements PaymentGateway {
  readonly id = 'toyyibpay' as const;
  constructor(private readonly cfg: ToyyibPayConfig) {}

  private get base() {
    return this.cfg.sandbox ? 'https://dev.toyyibpay.com' : 'https://toyyibpay.com';
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatedPayment> {
    const res = await postForm(`${this.base}/index.php/api/createBill`, {
      userSecretKey: this.cfg.secretKey,
      categoryCode: this.cfg.categoryCode,
      billName: `Order ${input.orderNumber}`.slice(0, 30),
      billDescription: input.description.replace(/[^A-Za-z0-9 _]/g, ' ').slice(0, 100),
      billPriceSetting: '1',
      billPayorInfo: '0',
      billAmount: String(input.amount),
      billReturnUrl: input.redirectUrl,
      billCallbackUrl: input.callbackUrl,
      billExternalReferenceNo: input.orderId,
      billPaymentChannel: '2',
      billChargeToCustomer: '',
    });
    if (!res.ok) throw new GatewayRequestError(`toyyibPay createBill failed (${res.status})`);
    const json = (await res.json()) as unknown;
    const code = Array.isArray(json) ? (json[0] as { BillCode?: unknown })?.BillCode : undefined;
    if (typeof code !== 'string' || !BILL_CODE.test(code)) {
      throw new GatewayRequestError('toyyibPay returned an unexpected response');
    }
    return { billId: code, paymentUrl: `${this.base}/${code}` };
  }

  async verifyNotification(n: RawNotification): Promise<VerifiedNotification> {
    const billId = n.body['billcode'] ?? '';
    if (!BILL_CODE.test(billId)) throw new GatewayAuthError('Invalid bill code');
    return {
      billId,
      eventId: `${billId}:${n.body['refno'] ?? ''}:${n.body['status'] ?? ''}`,
      status: null,
    };
  }

  async fetchStatus(billId: string): Promise<GatewayBillStatus> {
    if (!BILL_CODE.test(billId)) throw new GatewayRequestError('Invalid bill code');
    const res = await postForm(`${this.base}/index.php/api/getBillTransactions`, {
      billCode: billId,
    });
    if (!res.ok) throw new GatewayRequestError(`toyyibPay status failed (${res.status})`);
    const json = (await res.json()) as unknown;
    const txs = Array.isArray(json) ? (json as Record<string, unknown>[]) : [];
    const paidTx = txs.find((t) => String(t['billpaymentStatus']) === '1');
    const anyPending = txs.some((t) => ['2', '4'].includes(String(t['billpaymentStatus'])));
    const tx = paidTx ?? txs[0];
    const amount = tx ? parseRinggitToSen(String(tx['billpaymentAmount'] ?? '')) : null;
    const paidAt =
      tx && typeof tx['billPaymentDate'] === 'string' ? Date.parse(tx['billPaymentDate']) : NaN;
    return {
      billId,
      state: paidTx ? 'paid' : anyPending || txs.length === 0 ? 'pending' : 'failed',
      amount: amount ?? -1,
      currency: 'MYR',
      orderReference:
        tx && typeof tx['billExternalReferenceNo'] === 'string'
          ? tx['billExternalReferenceNo']
          : null,
      transactionId:
        tx && typeof tx['billpaymentInvoiceNo'] === 'string' ? tx['billpaymentInvoiceNo'] : null,
      paidAtMs: Number.isFinite(paidAt) ? paidAt : null,
    };
  }

  async cancelPayment(billId: string): Promise<void> {
    if (!BILL_CODE.test(billId)) return;
    await postForm(`${this.base}/index.php/api/inactiveBill`, {
      secretKey: this.cfg.secretKey,
      billCode: billId,
    }).catch(() => undefined);
  }
}
