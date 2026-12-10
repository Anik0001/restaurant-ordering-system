import type { Firestore } from 'firebase-admin/firestore';
import type { PaymentGatewayId } from '@ro/shared-types';
import { BillplzGateway } from './billplz';
import { MockGateway } from './mock';
import { ToyyibPayGateway } from './toyyibpay';
import type { PaymentGateway } from './types';

export * from './types';

export interface GatewayConfig {
  id: PaymentGatewayId;
  sandbox: boolean;
  billplz: { apiKey: string; xSignatureKey: string; collectionId: string };
  toyyibpay: { secretKey: string; categoryCode: string };
  mockPageUrl: string;
}

export function mockGatewayAllowed(): boolean {
  return process.env.FUNCTIONS_EMULATOR === 'true' || process.env.NODE_ENV === 'test';
}

export function createGateway(store: Firestore, cfg: GatewayConfig): PaymentGateway {
  switch (cfg.id) {
    case 'billplz':
      if (!cfg.billplz.apiKey || !cfg.billplz.xSignatureKey || !cfg.billplz.collectionId) {
        throw new Error('Billplz is not configured');
      }
      return new BillplzGateway({ ...cfg.billplz, sandbox: cfg.sandbox });
    case 'toyyibpay':
      if (!cfg.toyyibpay.secretKey || !cfg.toyyibpay.categoryCode) {
        throw new Error('toyyibPay is not configured');
      }
      return new ToyyibPayGateway({ ...cfg.toyyibpay, sandbox: cfg.sandbox });
    case 'mock':
      if (!mockGatewayAllowed()) {
        throw new Error('The mock payment gateway is disabled outside the emulator');
      }
      return new MockGateway(store, cfg.mockPageUrl);
  }
}
