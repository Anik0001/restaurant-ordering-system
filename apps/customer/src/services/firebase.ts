import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import {
  connectFirestoreEmulator,
  initializeFirestore,
  memoryLocalCache,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import {
  FUNCTIONS_REGION,
  type CreateCheckoutResult,
  type PublicOrderView,
} from '@ro/shared-types';
import type { CreateCheckoutInput } from '@ro/validation';

const env = import.meta.env;
export const RESTAURANT_ID = env.VITE_RESTAURANT_ID || 'main';
const useEmulators = env.VITE_USE_EMULATORS === 'true';

export const app = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  appId: env.VITE_FIREBASE_APP_ID,
});

if (env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY && !useEmulators) {
  if (env.DEV && env.VITE_APPCHECK_DEBUG_TOKEN) {
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      env.VITE_APPCHECK_DEBUG_TOKEN;
  }
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY),
    isTokenAutoRefreshEnabled: true,
  });
}

// Memory cache: in-app browsers (WeChat) have unreliable IndexedDB support.
export const db = initializeFirestore(app, {
  localCache: memoryLocalCache(),
  experimentalAutoDetectLongPolling: true,
});
export const functions = getFunctions(app, FUNCTIONS_REGION);

if (useEmulators) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

export const createCheckoutFn = httpsCallable<CreateCheckoutInput, CreateCheckoutResult>(
  functions,
  'createCheckout',
  { timeout: 60_000 },
);
export const getOrderFn = httpsCallable<{ token: string }, PublicOrderView>(functions, 'getOrder');

export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message.replace(/^Firebase: /, '');
  }
  return 'Something went wrong. Please try again.';
}
