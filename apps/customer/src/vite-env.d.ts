/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string;
  readonly VITE_FIREBASE_PROJECT_ID: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET: string;
  readonly VITE_FIREBASE_APP_ID: string;
  readonly VITE_RESTAURANT_ID: string;
  readonly VITE_RECAPTCHA_ENTERPRISE_SITE_KEY?: string;
  readonly VITE_USE_EMULATORS?: string;
  readonly VITE_APPCHECK_DEBUG_TOKEN?: string;
  readonly VITE_SUPPORT_CONTACT?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
