import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  billplzSignatureSource,
  verifyBillplzSignature,
} from '../../functions/src/payments/gateways/billplz';
import { applyStockDelta } from '../../functions/src/inventory/stock';
import { computeAdjustment } from '../../functions/src/inventory/adjust';
import { sniffImageType } from '../../functions/src/admin/images';
import { normalizeBody } from '../../functions/src/payments/webhook';
import { clientIp } from '../../functions/src/security/clientIp';
import { createGateway } from '../../functions/src/payments/gateways';

describe('Billplz X-Signature', () => {
  const key = 'S-test-signature-key';
  const body: Record<string, string> = {
    id: 'W_79pJDk',
    collection_id: 'inbmmepb',
    paid: 'true',
    state: 'paid',
    amount: '1100',
    paid_amount: '1100',
    due_at: '2026-12-10',
    email: '',
    mobile: '60123456789',
    name: 'ALI',
    url: 'https://www.billplz-sandbox.com/bills/W_79pJDk',
    paid_at: '2026-12-10 10:00:00 +0800',
  };
  const sign = (b: Record<string, string>) =>
    createHmac('sha256', key).update(billplzSignatureSource(b)).digest('hex');

  it('builds the sorted, pipe-joined source string', () => {
    expect(billplzSignatureSource({ b: '2', a: '1', x_signature: 'zzz' })).toBe('a1|b2');
  });
  it('accepts a correctly signed callback', () => {
    expect(verifyBillplzSignature({ ...body, x_signature: sign(body) }, key)).toBe(true);
  });
  it('rejects forged or tampered callbacks', () => {
    const sig = sign(body);
    expect(verifyBillplzSignature({ ...body, amount: '1', x_signature: sig }, key)).toBe(false);
    expect(verifyBillplzSignature({ ...body, x_signature: sig }, 'wrong-key')).toBe(false);
    expect(verifyBillplzSignature(body, key)).toBe(false);
    expect(verifyBillplzSignature({ ...body, x_signature: 'not-hex' }, key)).toBe(false);
  });
});

describe('stock arithmetic', () => {
  const s = {
    name: 'Rice',
    available: true,
    trackInventory: true,
    availableQuantity: 1,
    reservedQuantity: 0,
    soldQuantity: 0,
    lowStockThreshold: 5,
  };
  it('never goes negative', () => {
    expect(applyStockDelta(s, { available: -2, reserved: 2 }).ok).toBe(false);
    const ok = applyStockDelta(s, { available: -1, reserved: 1 });
    expect(ok.ok && ok.next.availableQuantity).toBe(0);
  });
  it('computes manual adjustments', () => {
    expect(computeAdjustment(5, 'increase', 3)).toEqual({ ok: true, next: 8 });
    expect(computeAdjustment(5, 'decrease', 6).ok).toBe(false);
    expect(computeAdjustment(5, 'set', 0)).toEqual({ ok: true, next: 0 });
    expect(computeAdjustment(5, 'mark_sold_out', 0)).toEqual({ ok: true, next: 0 });
  });
});

describe('upload content sniffing', () => {
  it('detects real image types from bytes', () => {
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(sniffImageType(Buffer.from('89504e470d0a1a0a0000', 'hex'))).toBe('png');
    expect(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'binary'))).toBe('webp');
    expect(sniffImageType(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffImageType(Buffer.from('GIF89a'))).toBeNull();
  });
});

describe('webhook input handling', () => {
  it('rejects nested payloads', () => {
    expect(normalizeBody({ a: '1', b: 2 })).toEqual({ a: '1', b: '2' });
    expect(normalizeBody({ a: { $gt: '' } })).toBeNull();
    expect(normalizeBody(['x'])).toBeNull();
    expect(normalizeBody(null)).toBeNull();
  });
  it('uses the right-most forwarded address', () => {
    expect(clientIp({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' })).toBe('2.2.2.2');
    expect(clientIp({}, '3.3.3.3')).toBe('3.3.3.3');
  });
});

describe('gateway factory', () => {
  const cfg = {
    sandbox: true,
    billplz: { apiKey: '', xSignatureKey: '', collectionId: '' },
    toyyibpay: { secretKey: '', categoryCode: '' },
    mockPageUrl: 'http://localhost/mock',
  };
  it('refuses unconfigured real gateways', () => {
    expect(() => createGateway({} as never, { ...cfg, id: 'billplz' })).toThrow(/not configured/);
    expect(() => createGateway({} as never, { ...cfg, id: 'toyyibpay' })).toThrow(/not configured/);
  });
  it('refuses the mock gateway outside emulator/test', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => createGateway({} as never, { ...cfg, id: 'mock' })).toThrow(/disabled/);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});
