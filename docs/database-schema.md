# Firestore database schema

Source of truth for field types: `packages/shared-types/src/models.ts`. Money fields are integer **sen**. Timestamps are Firestore `Timestamp` (UTC). Client writes are denied everywhere; only Cloud Functions (Admin SDK) write.

## Layout

```
restaurants/{restaurantId}                        (restaurantId = "main" by default)
  settings/general
  counters/orders                                 { next: number }  order numbers start at 1001
  menu_categories/{categoryId}
  menu_items/{itemId}
  buildings/{buildingId}
  ordering_sessions/{sessionId}
  orders/{orderId}
  delivery_batches/{sessionId}_{buildingId}_{sequence}
  inventory_logs/{logId}
  admin_users/{uid}
  audit_logs/{logId}
  sales_summaries/{yyyy-mm-dd}                    (Kuala Lumpur calendar date)
  checkout_requests/{sha256(idempotencyKey)}      TTL on expiresAt
payment_records/{gateway}_{billId}
webhook_events/{sha256(gateway|eventId)}
rate_limits/{sha256(bucket|key)}                  TTL on expiresAt
```

## Collections

### `settings/general`

`restaurantName, tagline, currency ('MYR'), timezone ('Asia/Kuala_Lumpur'), acceptingOrders, deliveryFee, paymentTimeoutMinutes, contactInformation{phone,email,whatsapp,address}, announcement, createdAt, updatedAt`. Public read.

### `menu_categories/{id}`

`name, description, image (StoredImage|null), displayOrder, visibility ('visible'|'hidden'|'archived'), active, createdAt, updatedAt`. Public read when `visibility == 'visible'`.

### `menu_items/{id}`

`name, description, price, categoryId, image, additionalImages[], available, visibility, trackInventory, availableQuantity, reservedQuantity, soldQuantity, lowStockThreshold, maximumQuantityPerOrder, availabilityStatus ('available'|'limited'|'out_of_stock'|'unavailable' — shown as "Temporarily unavailable"), displayOrder, createdAt, updatedAt, createdBy, updatedBy`.
`availabilityStatus` is derived server-side (`deriveAvailabilityStatus`) on every stock change. `visibility`: `visible` (shown), `hidden` (temporarily hidden), `archived` (discontinued). Items are never hard-deleted, so order snapshots and logs stay coherent.

`StoredImage = { url, thumbnailUrl, path, thumbnailPath }` (Storage paths `restaurants/{rid}/menu/{itemId}/main-{v}.webp`, `thumb-{v}.webp`).

### `buildings/{id}`

`name, code, active, displayOrder, createdAt, updatedAt`. Public read when active.

### `ordering_sessions/{id}`

`name, meal ('breakfast'|'lunch'|'dinner'), openingAt, closingAt, deliveryAt, status ('scheduled'|'open'|'closed'|'completed'|'cancelled'), manualOverride ('open'|'closed'|null), maximumOrders (0 = unlimited), currentOrderCount, itemLimits{itemId: max}, itemCounts{itemId: reserved+sold}, notes, createdAt, updatedAt`. Public read for scheduled/open/closed.

### `orders/{id}`

| Field                                                                                   | Notes                                                                                                                           |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `orderNumber`                                                                           | Sequential, human-facing.                                                                                                       |
| `sessionId, sessionNameSnapshot, sessionDeliveryAt`                                     |                                                                                                                                 |
| `customerName, customerPhone`                                                           | Phone normalised `+601XXXXXXXX`.                                                                                                |
| `buildingId, buildingNameSnapshot, roomOrFloor, deliveryInstructions, preparationNotes` |                                                                                                                                 |
| `items[]`                                                                               | Snapshot: `itemId, name, description, categoryName, unitPrice, quantity, lineTotal`. Later menu edits never change past orders. |
| `totalItemCount, subtotal, deliveryFee, totalAmount, currency`                          | Computed server-side from current menu prices.                                                                                  |
| `paymentStatus`                                                                         | `pending                                                                                                                        | paid      | failed    | refunded`                                     |
| `orderStatus`                                                                           | `awaiting_payment                                                                                                               | confirmed | preparing | ready                                         | out_for_delivery | delivered | cancelled` |
| `paymentGateway, paymentRecordId, paymentUrl, paymentExpiresAt, paidAt`                 |                                                                                                                                 |
| `reservation`                                                                           | `{ state: none                                                                                                                  | reserved  | committed | released, items[{itemId,quantity,tracked}] }` |
| `deliveryBatchId`                                                                       |                                                                                                                                 |
| `secureAccessTokenHash`                                                                 | `sha256(token)`; the token itself is never stored on the order.                                                                 |
| `requiresRefund, cancellationReason, refund{reference,reason,refundedAt,refundedBy}     | null`                                                                                                                           |           |
| `statusHistory[]`                                                                       | `{status, at, by}`                                                                                                              |
| `deliveredAt, deliveredBy, createdAt, updatedAt`                                        |                                                                                                                                 |

### `delivery_batches/{sessionId}_{buildingId}_{sequence}`

`sessionId, sessionNameSnapshot, buildingId, buildingNameSnapshot, sequence, orderIds[], orderNumbers[], orderCount, totalItemCount, status ('pending'|'preparing'|'ready'|'out_for_delivery'|'delivered'), deliveredAt, deliveredBy, createdAt, updatedAt`.

### `inventory_logs/{id}`

`itemId, itemNameSnapshot, previousQuantity, newQuantity, adjustmentAmount, adjustmentReason, adjustmentType (increase|decrease|set|mark_sold_out|reservation|reservation_release|sale|restock_after_cancel), administratorId|null, orderId|null, timestamp`.

### `admin_users/{uid}`

`email, displayName, role ('owner'|'manager'|'staff'), active, createdAt, updatedAt, createdBy`. Must agree with the user's custom claims `{restaurantId, role}`; both are checked on every admin call and in rules.

### `audit_logs/{id}`

`administratorId, administratorEmail, action, targetCollection, targetDocumentId, previousValues, newValues, timestamp, requestId`. Secrets/tokens/phone numbers are redacted before writing.

### `sales_summaries/{yyyy-mm-dd}`

`date, orderCount, grossSales, refundedAmount, refundCount, itemsSold{itemId:{name,quantity,revenue}}, updatedAt`. Incremented in the payment-confirmation and refund transactions.

### `checkout_requests/{sha256(key)}`

Idempotency record: request fingerprint, `state ('creating'|'ready'|'closed')`, `orderId`, the plaintext access token **only while the order is pending payment** (deleted when the order leaves pending), `expiresAt` (TTL).

### `payment_records/{gateway}_{billId}`

`restaurantId, orderId, orderNumber, gateway, gatewayBillId, gatewayTransactionId, amount, currency, status ('pending'|'paid'|'failed'|'refunded'|'flagged'), flagReason, paidAt, refundedAt, refundReference, createdAt, updatedAt`. Owner/manager read.

### `webhook_events/{hash}`

Notification ids for replay prevention (`gateway, billId, status received|processed, attempts, outcome, receivedAt, processedAt`). A `processed` event is acknowledged without re-applying. No client access.

### `rate_limits/{hash}`

Fixed-window counters `{name, count, windowStart, expiresAt}`. Keys are hashed (no raw IPs/phones stored). No client access.

## Indexes and TTL

Composite indexes are in `firestore.indexes.json`. TTL policies on `rate_limits.expiresAt` and `checkout_requests.expiresAt` are declared as `fieldOverrides` (`"ttl": true`) and deploy with `firebase deploy --only firestore:indexes`. Verify after deploy:

```bash
gcloud firestore fields ttls list --project YOUR_PROJECT
```
