import { defineBoolean, defineList, defineSecret, defineString } from 'firebase-functions/params';

export const RESTAURANT_ID = defineString('RESTAURANT_ID', { default: 'main' });
export const PAYMENT_GATEWAY = defineString('PAYMENT_GATEWAY', {
  default: 'billplz',
  description: 'billplz | toyyibpay | mock (mock is refused outside the emulator)',
});
export const PAYMENT_SANDBOX = defineBoolean('PAYMENT_SANDBOX', { default: true });
export const BILLPLZ_COLLECTION_ID = defineString('BILLPLZ_COLLECTION_ID', { default: '' });
export const TOYYIBPAY_CATEGORY_CODE = defineString('TOYYIBPAY_CATEGORY_CODE', { default: '' });
export const PUBLIC_CUSTOMER_URL = defineString('PUBLIC_CUSTOMER_URL');
export const WEBHOOK_URL = defineString('WEBHOOK_URL', {
  description: 'Public URL of the paymentWebhook function',
});
export const ALLOWED_ORIGINS = defineList('ALLOWED_ORIGINS');
export const ENFORCE_APP_CHECK = defineBoolean('ENFORCE_APP_CHECK', { default: true });

// Secrets live in Google Cloud Secret Manager. Create them with
// `firebase functions:secrets:set NAME`; use the value "unused" for a gateway you do not use.
export const BILLPLZ_API_KEY = defineSecret('BILLPLZ_API_KEY');
export const BILLPLZ_X_SIGNATURE_KEY = defineSecret('BILLPLZ_X_SIGNATURE_KEY');
export const TOYYIBPAY_SECRET_KEY = defineSecret('TOYYIBPAY_SECRET_KEY');

export const PAYMENT_SECRETS = [BILLPLZ_API_KEY, BILLPLZ_X_SIGNATURE_KEY, TOYYIBPAY_SECRET_KEY];

export const isEmulator = () => process.env.FUNCTIONS_EMULATOR === 'true';
