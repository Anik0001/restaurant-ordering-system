# Payment integration

The backend talks to a `PaymentGateway` interface (`functions/src/payments/gateways/types.ts`):

```ts
createBill(input): Promise<{ billId; paymentUrl }>
verifyNotification(req): Promise<{ eventId; billId; status?: GatewayStatus }>  // throws if not authentic
fetchStatus(billId): Promise<GatewayStatus>                                    // authoritative re-query
```

Selected by the `PAYMENT_GATEWAY` parameter: `billplz` | `toyyibpay` | `mock` (emulator only). Only one gateway is active at a time.

## 1. Flow

```
createCheckout ──▶ reserve stock (tx) ──▶ gateway.createBill(amount sen, callback=WEBHOOK_URL, redirect=/payment/result?ref=orderId)
       │                                          │
       ▼                                          ▼
returns paymentUrl ──▶ browser ──▶ hosted gateway page ──▶ redirect back (UI only; polls getOrder)
                                                    └──▶ server callback ──▶ paymentWebhook
paymentWebhook: rate limit → verifyNotification → replay check → fetchStatus if needed
                → applyGatewayStatus (tx: reference, currency, amount checks → commit stock, confirm order, sales summary)
maintenance (5 min): pending orders past paymentExpiresAt + 5 min grace → fetchStatus → confirm if paid, else release stock and mark failed
Admin → Orders → order → Re-check payment (pending orders, manager+): same fetchStatus + applyGatewayStatus on demand
```

`applyGatewayStatus` outcomes: `confirmed`, `late_confirmed`, `late_refund_required`, `duplicate`, `failed`, `pending`, `flagged` (mismatch), `unknown_bill`. `flagged` and `unknown_bill` are logged at ERROR level and show in Admin → Payments.

## 2. Billplz

| Item       | Value                                                                             |
| ---------- | --------------------------------------------------------------------------------- |
| Sandbox    | `https://www.billplz-sandbox.com` (`PAYMENT_SANDBOX=true`)                        |
| Production | `https://www.billplz.com` (`PAYMENT_SANDBOX=false`)                               |
| API        | `POST /api/v3/bills` (Basic auth: API key as username) / `GET /api/v3/bills/{id}` |
| Params     | `BILLPLZ_COLLECTION_ID` (non-secret, `functions/.env.<project>`)                  |
| Secrets    | `BILLPLZ_API_KEY`, `BILLPLZ_X_SIGNATURE_KEY`                                      |
| Callback   | `callback_url = WEBHOOK_URL` (form-encoded POST with `x_signature`)               |
| Redirect   | `redirect_url = {PUBLIC_CUSTOMER_URL}/payment/result?ref={orderId}`               |

Setup:

1. Create a Billplz account (sandbox first: billplz-sandbox.com). Production requires Billplz business verification (SSM documents, bank account) — an **external approval** the owner must obtain.
2. Billing → create a Collection; copy its ID into `BILLPLZ_COLLECTION_ID`.
3. Settings → enable **X Signature**; copy the X Signature Key.
4. Settings → copy the API Secret Key.
5. Store secrets (see §6). Set `PAYMENT_GATEWAY=billplz`.

Signature: all callback fields except `x_signature`, each as `key + value`, sorted ascending (case-insensitive), joined with `|`, HMAC-SHA256 with the X Signature Key, hex, compared in constant time.

## 3. toyyibPay

| Item       | Value                                                                       |
| ---------- | --------------------------------------------------------------------------- |
| Sandbox    | `https://dev.toyyibpay.com`                                                 |
| Production | `https://toyyibpay.com`                                                     |
| API        | `POST /index.php/api/createBill`, `POST /index.php/api/getBillTransactions` |
| Params     | `TOYYIBPAY_CATEGORY_CODE`                                                   |
| Secret     | `TOYYIBPAY_SECRET_KEY` (user secret key)                                    |
| Callback   | `billCallbackUrl = WEBHOOK_URL`; `billReturnUrl` = result page              |

toyyibPay callbacks carry no verifiable signature. The webhook therefore treats the body only as "something changed for bill X" and confirms solely from `getBillTransactions` (authenticated with the secret key), still applying amount/reference checks. Setup: register (sandbox at dev.toyyibpay.com), create a Category, copy its code and your User Secret Key. Production accounts require toyyibPay verification — **external approval**.

## 4. Mock gateway (development only)

`PAYMENT_GATEWAY=mock` with the emulator (`functions/.env.demo-restaurant`). `createBill` returns a URL to the `mockGateway` function, which renders a page with **Pay RMx.xx** / **Simulate failed payment** buttons and posts a notification to `paymentWebhook`. Both `createGateway('mock')` and the `mockGateway` handler throw unless `FUNCTIONS_EMULATOR=true` (or `NODE_ENV=test`), so a misconfigured production deploy cannot simulate payments.

## 5. Sandbox verification checklist (before production)

1. Deploy to a staging Firebase project with `PAYMENT_SANDBOX=true`.
2. Place an order, pay with the sandbox bank simulator. Expect order `confirmed/paid` within seconds; `payment_records` status `paid`; one `webhook_events` doc with `outcome: confirmed`.
3. Check Cloud Logging for `Payment notification needs review` — must be absent. If Billplz callbacks fail signature verification, inspect the callback field set and adjust `functions/src/payments/gateways/billplz.ts` signature builder (the only part implemented from documentation without live sandbox access).
4. Failure path: choose a failing bank in the simulator → order `cancelled/failed`, stock released.
5. Abandonment: open checkout, close it, wait `paymentTimeoutMinutes + 5` → maintenance releases stock.
6. Replay: resend a captured callback (e.g. with `curl`) → `200 OK`, no state change.
7. Duplicate callback for an already-paid bill → outcome `duplicate`, no second stock commit.

## 6. Secrets

```bash
firebase functions:secrets:set BILLPLZ_API_KEY --project YOUR_PROJECT
firebase functions:secrets:set BILLPLZ_X_SIGNATURE_KEY --project YOUR_PROJECT
firebase functions:secrets:set TOYYIBPAY_SECRET_KEY --project YOUR_PROJECT
```

All three must exist because functions declare them; set the value `unused` for the gateway you do not use. Rotate by setting a new version and redeploying (`firebase deploy --only functions`); then destroy old versions with `firebase functions:secrets:prune`.

## 7. Going live

1. Production gateway account approved; create production collection/category.
2. Set production secrets; set `PAYMENT_SANDBOX=false`, real `PUBLIC_CUSTOMER_URL`, `WEBHOOK_URL`, `ALLOWED_ORIGINS` in `functions/.env.<projectId>`.
3. `firebase deploy --only functions`.
4. Make one real low-value order (RM1.00 minimum), confirm, then cancel + refund in the gateway portal and record it with **Record refund** (owner).

## 8. Refunds

Neither gateway exposes a refund API. Cancelling a paid order sets `requiresRefund`. The owner refunds in the Billplz/toyyibPay portal (or by bank transfer), then uses **Orders → order → Record refund** (reference + reason). This sets `paymentStatus: refunded`, updates the payment record and sales summary, and writes an audit log.

## 9. Switching gateway

Change `PAYMENT_GATEWAY` and redeploy only when no orders are `awaiting_payment`: notifications for bills of the previous gateway would still verify against `payment_records` but the webhook instance verifies with the active gateway's rules. Close ordering, wait for pending orders to settle or expire, then switch.
