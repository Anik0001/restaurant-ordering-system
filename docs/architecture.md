# Architecture

## 1. System overview

```
 WeChat groups ──(one shared link)──▶ Customer PWA (apps/customer, Firebase Hosting target "customer")
                                        │  Firestore reads (public menu/sessions/buildings/settings)
                                        │  callables: createCheckout, getOrder (App Check)
                                        ▼
                                 Cloud Functions (asia-southeast1, Node 22)
                                        │  Admin SDK only here
          ┌─────────────────────────────┼──────────────────────────────┐
          ▼                             ▼                              ▼
      Firestore                Payment gateway (Billplz│toyyibPay)   Cloud Storage
  (default-deny rules)        hosted checkout + server callback     (menu images)
          ▲                             │
          │                     paymentWebhook (onRequest)
          │
 Admin dashboard (apps/admin, Hosting target "admin", base /admin/)
   Firebase Auth (email+password, optional TOTP MFA) → callable adminApi (role-checked)
   Firestore realtime reads for orders / menu / batches (admin-only rules)
```

Single restaurant. There is **one** public ordering URL; the system holds no WeChat group identifiers, no group links and no group attribution. WeChat, the delivery person and the POS are outside the system:

1. Student orders and pays → order becomes `confirmed` + `paid`.
2. Owner sees it in **Admin → Orders**, uses **Copy for POS** and types it into the existing POS manually.
3. Owner groups paid orders per building (**Admin → Deliveries → Group paid orders by building**).
4. Delivery person drops food in the lobby and posts a photo in WeChat (outside the system).
5. Owner checks the photo and presses **MARK DELIVERED** on that building batch → every order in the batch becomes `delivered`; students see it on their confirmation page.

## 2. Repository layout

| Path                                    | Purpose                                                                                                          |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `apps/customer`                         | Student PWA: menu, cart, checkout, payment result, order status (`/order/:secureToken`).                         |
| `apps/admin`                            | Owner/manager/staff dashboard under `/admin/*`.                                                                  |
| `packages/shared-types`                 | Domain types, status enums, transition tables, pure status helpers.                                              |
| `packages/validation`                   | Zod schemas shared by browser and functions; integer-sen money, Malaysian phone, Asia/Kuala_Lumpur time helpers. |
| `packages/shared-ui`                    | Tailwind v4 + shadcn-style components shared by both apps.                                                       |
| `functions/src/auth`                    | `requireAdmin`: custom claims **and** active `admin_users` record with matching role.                            |
| `functions/src/orders`                  | Checkout, order lifecycle, token lookup, admin status changes/refunds.                                           |
| `functions/src/payments`                | Gateway abstraction (`billplz`, `toyyibpay`, emulator-only `mock`), webhook, expiry.                             |
| `functions/src/inventory`               | Reservation/commit/release, manual adjustments, inventory log.                                                   |
| `functions/src/sessions`                | Session CRUD, open/close, schedule sync.                                                                         |
| `functions/src/deliveries`              | Batch generation per (session, building), mark delivered.                                                        |
| `functions/src/admin`                   | `adminApi` dispatcher, menu/catalog/settings/admin users, images, audit logging.                                 |
| `functions/src/security`                | Rate limiting, client IP extraction.                                                                             |
| `functions/src/shared`                  | Firebase handles, errors, crypto.                                                                                |
| `tests/{unit,integration,security,e2e}` | Vitest + Playwright suites.                                                                                      |
| `scripts/`                              | `seed-emulator.ts`, `create-owner.ts`.                                                                           |

Workspace packages export TypeScript source; Vite compiles them for the apps and esbuild bundles them into `functions/lib/index.js`, so the deployed functions `package.json` has no workspace dependencies.

## 3. Backend API surface

| Function         | Type            | Caller          | Notes                                                                                                                                                                                                       |
| ---------------- | --------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createCheckout` | callable        | customer        | Zod-validated; App Check; rate-limited per IP and per phone; idempotency key; reserves stock + session capacity in one transaction; creates gateway bill; returns `{orderNumber, accessToken, paymentUrl}`. |
| `getOrder`       | callable        | customer        | Looks up by `sha256(accessToken)`; rate-limited; returns a minimal `PublicOrderView` (phone masked).                                                                                                        |
| `adminApi`       | callable        | admin           | `{action, payload, requestId}`; payload validated with the shared schema for that action; minimum role from `ADMIN_ACTION_ROLES`; every mutation audited.                                                   |
| `paymentWebhook` | HTTP            | gateway         | Signature/authority check, replay protection, amount/reference/currency check, idempotent state transition.                                                                                                 |
| `mockGateway`    | HTTP            | emulator        | Sandbox payment page. Refused unless `FUNCTIONS_EMULATOR=true`.                                                                                                                                             |
| `maintenance`    | schedule, 5 min | Cloud Scheduler | Session status sync with schedule; expires unpaid orders after timeout + 5 min grace, re-querying the gateway before releasing stock.                                                                       |

All browser writes go through functions. Firestore and Storage rules deny every client write except the staged image upload (see `docs/security.md`).

## 4. Order and payment state machines

Order status and payment status are independent fields.

```
orderStatus:   awaiting_payment ─▶ confirmed ─▶ preparing ─▶ ready ─▶ out_for_delivery ─▶ delivered
                     │                 │            │          │              │
                     └────────────────┴────────────┴──────────┴──────────────┴──▶ cancelled
paymentStatus: pending ─▶ paid ─▶ refunded
                  └──▶ failed
```

- `awaiting_payment → confirmed` only via a verified payment notification (never via the browser redirect).
- Admin transitions are restricted by `canAdminTransitionOrder` (`packages/shared-types/src/status.ts`); invalid transitions are rejected server-side.
- `delivered` is reached by **MARK DELIVERED** on a batch (or an explicit admin status change), audited.
- Cancelling a paid order sets `requiresRefund`; refunds are executed in the gateway portal and recorded with `order.recordRefund` (neither Billplz nor toyyibPay exposes a refund API).

## 5. Inventory and capacity reservation

Stock counters live on the menu item document (`availableQuantity`, `reservedQuantity`, `soldQuantity`, `trackInventory`, `maximumQuantityPerOrder`). Session capacity and per-item session limits live on the session document (`currentOrderCount`, `maximumOrders`, `itemLimits`, `itemCounts`).

| Event                             | Effect (single Firestore transaction)                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Checkout                          | `available -= q`, `reserved += q`; session counters incremented; order `reservation.state = reserved`. Fails atomically if any line lacks stock. |
| Payment confirmed                 | `reserved -= q`, `sold += q`; `reservation.state = committed`.                                                                                   |
| Payment failed / expired          | `reserved -= q`, `available += q`; session counters decremented; `released`.                                                                     |
| Paid after release (late)         | Re-commit from available if stock remains (`late_confirmed`), otherwise order flagged `late_refund_required`.                                    |
| Paid order cancelled with restock | sold → available; session counters decremented.                                                                                                  |

Firestore transactions retry on contention, so concurrent checkouts for the last portion yield exactly one success (verified in `tests/integration/concurrency.test.ts`).

## 6. Sessions

`scheduled → open → closed → completed`, or `cancelled`. Acceptance (`evaluateSessionAcceptance`) uses **server time** at checkout. Owner can open/close manually (`manualOverride`), which the scheduler respects. Closing only blocks _new_ checkouts: orders already in `awaiting_payment` keep their reservation and are confirmed when their payment arrives.

## 7. Delivery batches

`delivery.generateBatches` groups eligible paid orders of a session by building into `delivery_batches/{sessionId}_{buildingId}_{sequence}`. Orders already in a batch are not re-batched; later orders form the next sequence. `delivery.markDelivered` runs in a transaction: batch must not already be delivered (duplicate press is a no-op error), each order moves to `delivered` with status history, one audit log entry is written.

## 8. Time and money

- All money is integer **sen** (`number`, validated `Number.isSafeInteger`). No floats anywhere in storage or arithmetic. Formatting via `formatMYR`.
- Malaysia has no DST, so Asia/Kuala_Lumpur is handled as fixed UTC+08:00 (`packages/validation/src/time.ts`). Firestore stores UTC `Timestamp`s.

## 9. Documented deviations from the original specification

| Spec                                                   | Implementation                                                       | Reason                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Image path `restaurants/{rid}/menu/{itemId}/main.webp` | `.../menu/{itemId}/main-{version}.webp` + `thumb-{version}.webp`     | A fixed name served through CDN/browser caches shows stale photos after replacement and risks a reference pointing at a half-written object. Versioned objects are uploaded first, the Firestore reference is swapped in a transaction, then the old object is deleted. |
| Separate `inventory` collection                        | Stock counters on `menu_items/{itemId}`; history in `inventory_logs` | Reservation must update price/visibility checks and counters atomically; one document per item keeps transactions small and contention-local.                                                                                                                           |
| No client storage of tokens                            | Customer app keeps recent order access tokens in `localStorage`      | These are read-only capability URLs for guest orders (not authentication credentials), so students can reopen their order after closing WeChat's in-app browser. Admin auth uses `browserSessionPersistence` only.                                                      |
| Refund flow                                            | Manual refund in gateway portal + `order.recordRefund`               | Billplz and toyyibPay have no refund API.                                                                                                                                                                                                                               |
| Minimum order                                          | RM1.00 (`MINIMUM_TOTAL_SEN`)                                         | Gateways reject very small bills.                                                                                                                                                                                                                                       |
