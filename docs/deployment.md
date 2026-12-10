# Deployment and operations

Region `asia-southeast1` (Singapore) for Functions, Firestore and Storage. Commands assume the repository root.

## 1. Prerequisites

| Tool         | Version                             |
| ------------ | ----------------------------------- |
| Node.js      | 22.x                                |
| pnpm         | 10.x (`corepack enable`)            |
| Firebase CLI | ≥ 15 (`npm i -g firebase-tools`)    |
| Java         | 21+ (Firestore/Storage emulators)   |
| gcloud CLI   | optional (TTL checks, backups, IAM) |

```bash
pnpm install
```

## 2. Local development (emulators, no cloud project needed)

```bash
pnpm emulators
```

Starts Auth/Functions/Firestore/Storage for project `demo-restaurant` with the mock gateway (`functions/.env.demo-restaurant`). In a second terminal:

```bash
pnpm seed
```

```bash
pnpm dev:customer
```

```bash
pnpm dev:admin
```

Customer: http://localhost:5173 · Admin: http://localhost:5174/admin/login (`owner@example.test` / `Owner-Password-123!`, `staff@example.test` / `Staff-Password-123!`). Emulator UI: http://localhost:4000. The apps read `.env.development` (emulator settings, demo project id only).

## 3. Checks

```bash
pnpm typecheck
```

```bash
pnpm lint
```

```bash
pnpm test
```

```bash
pnpm test:emulator
```

```bash
pnpm test:e2e
```

`test:e2e` builds both apps in `emulator` mode, starts the emulators, seeds, and runs Playwright (Pixel 7 profile). If Playwright's own browser is not installed, run `npx playwright install chromium` or set `PW_CHROMIUM_PATH` to an existing Chromium binary.

## 4. Create the Firebase project (owner, one-time)

1. Firebase Console → **Add project**. Upgrade to the **Blaze** plan (required for Cloud Functions, Secret Manager, Cloud Scheduler, outbound gateway calls). Set a budget alert (§11).
2. **Firestore** → Create database → Native mode → location `asia-southeast1`.
3. **Storage** → Get started → location `asia-southeast1`.
4. **Authentication** → Sign-in method → enable **Email/Password**. Settings → User actions → disable **Enable create (sign-up)** and **Enable deletion**. Optionally upgrade to Identity Platform for TOTP MFA (`docs/security.md` §2).
5. Project settings → **Your apps** → add **two Web apps** ("customer", "admin"). Copy each config into the respective app env file (§6).
6. Hosting → add a second site (e.g. `yourname-order` and `yourname-admin`).

```bash
firebase login
```

```bash
cp .firebaserc.example .firebaserc
```

Edit `.firebaserc` with your project id and the two site ids, or:

```bash
firebase use --add
```

```bash
firebase target:apply hosting customer YOUR_CUSTOMER_SITE_ID
```

```bash
firebase target:apply hosting admin YOUR_ADMIN_SITE_ID
```

## 5. App Check (reCAPTCHA Enterprise)

1. Google Cloud Console → enable **reCAPTCHA Enterprise API**; create a **website** key listing both production domains (and the `*.web.app` hosting domains while testing).
2. Firebase Console → App Check → register both web apps with the reCAPTCHA Enterprise provider and that site key.
3. Put the site key in `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` for both apps.
4. Deploy with `ENFORCE_APP_CHECK=true` (callables require a token).
5. After a few days of metrics (App Check → APIs), click **Enforce** for Cloud Firestore and Cloud Storage. Watch for WeChat in-app browser rejections before enforcing.
6. Local debug: set `VITE_APPCHECK_DEBUG_TOKEN` in `.env.local` and register that token in the console (never in production builds).

## 6. Configuration files

| File                             | Contents                                                                                                                                                                             | Committed |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `apps/customer/.env.production`  | `VITE_FIREBASE_*` (customer web app), `VITE_RESTAURANT_ID`, `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`, `VITE_SUPPORT_CONTACT`                                                             | no        |
| `apps/admin/.env.production`     | `VITE_FIREBASE_*` (admin web app), `VITE_RESTAURANT_ID`, `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`                                                                                        | no        |
| `functions/.env.YOUR_PROJECT_ID` | `RESTAURANT_ID, PAYMENT_GATEWAY, PAYMENT_SANDBOX, BILLPLZ_COLLECTION_ID, TOYYIBPAY_CATEGORY_CODE, PUBLIC_CUSTOMER_URL, WEBHOOK_URL, ALLOWED_ORIGINS (JSON array), ENFORCE_APP_CHECK` | no        |
| Secret Manager                   | `BILLPLZ_API_KEY, BILLPLZ_X_SIGNATURE_KEY, TOYYIBPAY_SECRET_KEY`                                                                                                                     | —         |

Start from the `.env.example` next to each. Only public Firebase web config goes in `VITE_*`.

## 7. Secrets

```bash
firebase functions:secrets:set BILLPLZ_API_KEY
```

```bash
firebase functions:secrets:set BILLPLZ_X_SIGNATURE_KEY
```

```bash
firebase functions:secrets:set TOYYIBPAY_SECRET_KEY
```

Use `unused` for the gateway you do not use. Details: `docs/payment-integration.md` §6.

## 8. Deploy

First deploy (enables required APIs; the CLI will prompt to enable Cloud Functions, Cloud Build, Artifact Registry, Cloud Scheduler, Secret Manager, Eventarc):

```bash
pnpm build
```

```bash
firebase deploy --only firestore,storage
```

```bash
firebase deploy --only functions
```

```bash
firebase deploy --only hosting
```

`WEBHOOK_URL` is the `paymentWebhook` URL printed by the functions deploy (`https://asia-southeast1-PROJECT.cloudfunctions.net/paymentWebhook`). Set it in `functions/.env.PROJECT` and redeploy functions if it changed.

Then provision the first owner (no public registration):

```bash
gcloud auth application-default login
```

```bash
pnpm tsx scripts/create-owner.ts --project YOUR_PROJECT_ID --email owner@yourdomain.com --name "Owner Name"
```

The temporary password prints once. Sign in at `/admin/login`, change it via the password reset email if desired, enrol TOTP in **Settings**, then complete **Settings → Restaurant** (name, delivery fee, payment timeout), add **Buildings**, **Categories**, **Menu**, **Sessions**, and finally switch **Accepting orders** on. Additional managers/staff: **Settings → Administrators** (owner only).

Subsequent deploys: `pnpm build && firebase deploy`. Firestore rules/indexes and functions can be deployed independently.

## 9. Custom domains

Hosting → each site → **Add custom domain** (e.g. `order.yourdomain.com` for customer, `admin.yourdomain.com` for admin; the admin app lives under `/admin/` and `/` redirects to `/admin/login`). Add the DNS records shown; certificates are provisioned automatically. Then:

1. Update `PUBLIC_CUSTOMER_URL`, `ALLOWED_ORIGINS` in `functions/.env.PROJECT`; redeploy functions.
2. Add the domains to the reCAPTCHA Enterprise key and to Authentication → Settings → **Authorized domains** (admin domain).
3. Share **only** the customer URL in WeChat groups.

## 10. Backups

Scheduled Firestore backups (point-in-time recovery + daily backups):

```bash
gcloud firestore databases update --database='(default)' --enable-pitr --project YOUR_PROJECT_ID
```

```bash
gcloud firestore backups schedules create --database='(default)' --recurrence=daily --retention=14d --project YOUR_PROJECT_ID
```

Ad-hoc export to a bucket (create bucket in `asia-southeast1` first):

```bash
gcloud firestore export gs://YOUR_BACKUP_BUCKET/$(date +%F) --project YOUR_PROJECT_ID
```

Menu photos: enable Object Versioning or a periodic `gsutil rsync` of `restaurants/` to the backup bucket. Restore drills: import into a staging project (`gcloud firestore import`).

## 11. Monitoring

- **Budget alert**: Billing → Budgets & alerts (e.g. RM50/month, 50/90/100 %).
- **Log-based alerts** (Cloud Logging → Create alert) on:
  - `severity>=ERROR resource.labels.function_name="paymentWebhook"`
  - `jsonPayload.message="Payment notification needs review"`
  - `severity>=ERROR resource.labels.function_name="maintenance"`
- Functions dashboard: error rate, p95 latency of `createCheckout`.
- App Check metrics: share of unverified requests.
- Admin dashboard: pending payments counter; **Payments** page lists flagged records.
- TTL check: `gcloud firestore fields ttls list`.

## 12. Daily operating instructions (owner)

1. **Before the meal window**: Sessions → confirm today's session times and capacity; Inventory → set quantities; Menu → toggle unavailable dishes. The session opens automatically at `openingAt` (or press **Open now**).
2. **Share the one customer link** in all WeChat groups (pin it). It never changes.
3. **While open**: Orders shows new paid orders in real time (status _Confirmed_). For each: open → **Copy for POS** → enter into the POS → **Mark preparing**. Watch the stock counters; mark items sold out if the kitchen runs out.
4. **Closing**: session closes at `closingAt` (or **Close now**). Orders still at the payment page will complete normally.
5. **Delivery**: Deliveries → select the session → **Group paid orders by building**. Use the per-building lists for packing. Mark batches _Out for delivery_ when the rider leaves.
6. **After the WeChat photo**: press **MARK DELIVERED** on that building's card and confirm. Students' order pages switch to _Delivered_.
7. **Problems**: an order paid but missing → Orders → search phone → **Re-check payment**. Customer cancels after paying → **Cancel order** (choose restock) → refund in the gateway portal → **Record refund**.
8. **End of day**: Reports → daily sales and item counts; Audit logs for any unexpected changes.

## 13. Troubleshooting

| Symptom                                                   | Check                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Checkout says "App verification failed"                   | App Check site key / domain list; temporarily `ENFORCE_APP_CHECK=false`.                          |
| Orders stay _Awaiting payment_ after paying               | `paymentWebhook` logs; `WEBHOOK_URL` correct; gateway callback setting; use **Re-check payment**. |
| CORS errors from callables                                | `ALLOWED_ORIGINS` must be a JSON array of exact origins (scheme + host, no trailing slash).       |
| Photos fail to upload                                     | User must be owner/manager; file < 8 MB JPEG/PNG/WebP; Storage rules deployed.                    |
| `firebase emulators:exec` complains about hosting targets | Use `--only auth,functions,firestore,storage` (as the npm scripts do).                            |
