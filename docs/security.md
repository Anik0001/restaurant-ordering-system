# Security

## 1. Trust boundaries

| Actor             | Can do                                                                                                                                      | Cannot do                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Anonymous student | Read visible menu/categories, active buildings, non-cancelled sessions, `settings/general`; call `createCheckout`, `getOrder` (with token). | Any Firestore/Storage write; read orders, payments, logs, admin users; set prices or totals. |
| Staff             | Read orders/batches/menu/inventory logs; order status changes, inventory adjustments, delivery actions via `adminApi`.                      | Menu/price edits, sessions, settings, payments, reports, audit logs, admin users.            |
| Manager           | Staff + menu/categories/buildings/sessions/payments/reports/audit logs, image uploads.                                                      | Settings, admin user management.                                                             |
| Owner             | Everything, incl. `settings.update`, `adminUser.*`.                                                                                         | Bypass server validation or audit.                                                           |
| Payment gateway   | POST to `paymentWebhook`.                                                                                                                   | Confirm an order without passing signature/authority, reference, amount and currency checks. |

Exact per-action minimum roles: `ADMIN_ACTION_ROLES` in `packages/validation/src/admin.ts`.

## 2. Authentication and authorisation

- Admin accounts are created only by `scripts/create-owner.ts` (first owner) or by an owner via `adminUser.create`. No public sign-up. Disable self sign-up in **Firebase Console → Authentication → Settings → User actions** (uncheck "Enable create (sign-up)").
- Every admin call (`requireAdmin`) requires: verified ID token, custom claims `{restaurantId, role}`, **and** an `admin_users/{uid}` document that is `active` with the same role. Deactivation takes effect immediately even if the ID token is still valid; deactivation also revokes refresh tokens.
- Firestore rules use the same double check (`isAdmin(rid)` reads `admin_users`).
- Admin sessions use `browserSessionPersistence` (sessionStorage, cleared when the tab closes). No tokens or passwords in `localStorage`.
- TOTP two-step verification (Admin → Settings → Two-step verification). Prerequisite: upgrade Firebase Auth to **Identity Platform**, then enable TOTP once, e.g. with the Admin SDK:
  `getAuth().projectConfigManager().updateProjectConfig({ multiFactorConfig: { providerConfigs: [{ state: 'ENABLED', totpProviderConfig: { adjacentIntervals: 5 } }] } })`.
  Owners and managers should enrol; see `docs/deployment.md` §8.
- Client-side lockout after 5 failed sign-ins; Firebase Auth also applies server-side throttling (`auth/too-many-requests`).

## 3. Firestore and Storage rules

- `firestore.rules`: default deny; **no client writes anywhere**. Reads as in the table above. No `allow read, write: if true`.
- `storage.rules`: public `get` for `restaurants/{rid}/menu/**` and `categories/**` (photos are public by nature); the only write is `create` into `restaurants/{rid}/staging/{uid}/{file}` by that same uid when they are an active owner/manager, size < 8 MB, content type `image/jpeg|png|webp`, constrained filename. The function then validates magic bytes, re-encodes with sharp (stripping metadata), writes the final object and deletes the staging file.
- Both rule files are covered by `tests/security/*.test.ts` against the emulators.

## 4. Payment integrity

- Totals are recomputed on the server from current menu prices; the client sends only `{itemId, quantity}`.
- Order confirmation happens **only** in `paymentWebhook` / reconciliation / maintenance re-query — never from the browser redirect. The `/payment/result` page just polls `getOrder`.
- Billplz: `X-Signature` HMAC-SHA256 verified with constant-time comparison before anything is read.
- toyyibPay: callbacks are unsigned, so the callback body is treated only as a hint; the authoritative status is fetched from toyyibPay `getBillTransactions` with the secret key.
- Every notification: bill id must map to an existing `payment_records/{gateway}_{billId}`; order reference, currency (`MYR`) and amount (sen) must match exactly, else the payment record is `flagged` and the order is not confirmed.
- Replay prevention: `webhook_events/{sha256(gateway|eventId)}`; processed events are acknowledged without effect. The state transition itself is idempotent (8 duplicate notifications → 1 confirmation, see tests).
- Late payment after the reservation was released: re-commit if stock remains, otherwise `requiresRefund` and an error log.
- The `mock` gateway is refused unless `FUNCTIONS_EMULATOR=true` (or `NODE_ENV=test`); production can never simulate success.

## 5. Guest order access

- `createCheckout` returns a 32-byte random token (base64url, 43 chars). Only `sha256(token)` is stored on the order. The confirmation URL is `/order/{token}`.
- `getOrder` is rate-limited per IP (60 / 5 min), validates the token format before any read, and returns a minimal view with the phone masked.
- The plaintext token is kept in `checkout_requests` only while the order awaits payment (to make retried checkouts idempotent) and is deleted when the order leaves `pending`; the record also has a 24 h TTL.

## 6. Abuse controls

| Control                                           | Where                                                                                                                                                                                                                      |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App Check (reCAPTCHA Enterprise)                  | Both apps initialise it; callables reject requests without a valid App Check token when `ENFORCE_APP_CHECK=true`. Enforce App Check for Firestore and Storage in the console once metrics show valid traffic.              |
| Rate limits (Firestore fixed window, hashed keys) | checkout per IP 15/10 min, per phone 6/10 min; order lookup per IP 60/5 min; webhook per IP 300/min; admin per user 240/min.                                                                                               |
| Client IP                                         | Right-most `X-Forwarded-For` entry (appended by Google Front End), not the spoofable left-most one.                                                                                                                        |
| Idempotency                                       | `idempotencyKey` on checkout; `requestId` on admin mutations recorded in audit logs.                                                                                                                                       |
| Zod validation                                    | Every callable payload, both in the browser (UX) and in functions (authoritative). Strings are trimmed, length-capped and stripped of control characters.                                                                  |
| CORS                                              | Callables accept only `ALLOWED_ORIGINS`; webhook has CORS disabled.                                                                                                                                                        |
| Security headers                                  | `firebase.json`: CSP (no inline scripts, `frame-ancestors 'none'`), HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`. Admin additionally `X-Robots-Tag: noindex`. |

## 7. Secrets

- Gateway credentials live only in Secret Manager (`BILLPLZ_API_KEY`, `BILLPLZ_X_SIGNATURE_KEY`, `TOYYIBPAY_SECRET_KEY`) and are bound to the functions that need them.
- `VITE_*` variables contain only the public Firebase web config, reCAPTCHA site key and restaurant id.
- Logging: structured `logger` calls never include tokens, secrets, full phone numbers or gateway payloads; audit log values are redacted (`functions/src/admin/audit.ts`).
- `functions/.secret.local` (emulator only) and all `.env.*` except checked-in examples/demo files are git-ignored.

## 8. Data retention and privacy

Orders contain name, phone, building and room. Recommended: export and delete orders older than the retention period you announce to students (e.g. 12 months) using a scheduled export (see `docs/deployment.md` → Backups). Admin pages mask phone numbers in lists; the full number is shown only in the order detail dialog.

## 9. Residual risks / owner actions

- WeChat's in-app browser may fail reCAPTCHA Enterprise scoring for some users. Monitor App Check metrics before enforcing for Firestore; callable enforcement can be relaxed temporarily with `ENFORCE_APP_CHECK=false` (rate limits remain).
- Billplz signature construction is implemented from the published spec; confirm against a real sandbox callback before going live (`docs/payment-integration.md` §5).
- Run `pnpm audit:deps` regularly.
