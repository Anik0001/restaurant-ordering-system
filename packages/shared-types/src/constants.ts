/** Single deployment region for every Cloud Function. */
export const FUNCTIONS_REGION = 'asia-southeast1';
export const RESTAURANT_TIMEZONE = 'Asia/Kuala_Lumpur';
export const CURRENCY = 'MYR';

/** Minutes a pending (unpaid) order holds its inventory reservation. */
export const DEFAULT_PAYMENT_TIMEOUT_MINUTES = 15;

export const ORDER_STATUSES = [
  'awaiting_payment',
  'confirmed',
  'preparing',
  'ready',
  'out_for_delivery',
  'delivered',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const SESSION_STATUSES = ['scheduled', 'open', 'closed', 'completed', 'cancelled'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const SESSION_MEALS = ['breakfast', 'lunch', 'dinner', 'other'] as const;
export type SessionMeal = (typeof SESSION_MEALS)[number];

export const DELIVERY_STATUSES = [
  'pending',
  'preparing',
  'ready',
  'out_for_delivery',
  'delivered',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const ADMIN_ROLES = ['owner', 'manager', 'staff'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const AVAILABILITY_STATUSES = [
  'available',
  'limited',
  'out_of_stock',
  'unavailable',
] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];

/** visible: shown to customers; hidden: temporarily hidden; archived: discontinued. */
export const VISIBILITIES = ['visible', 'hidden', 'archived'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const INVENTORY_ADJUSTMENT_TYPES = [
  'increase',
  'decrease',
  'set',
  'mark_sold_out',
  'reservation',
  'reservation_release',
  'sale',
  'restock_after_cancel',
] as const;
export type InventoryAdjustmentType = (typeof INVENTORY_ADJUSTMENT_TYPES)[number];

export const PAYMENT_GATEWAYS = ['billplz', 'toyyibpay', 'mock'] as const;
export type PaymentGatewayId = (typeof PAYMENT_GATEWAYS)[number];

export const PAYMENT_RECORD_STATUSES = [
  'pending',
  'paid',
  'failed',
  'refunded',
  'flagged',
] as const;
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

/** Role hierarchy: a higher rank includes every permission of lower ranks. */
export const ROLE_RANK: Record<AdminRole, number> = { staff: 1, manager: 2, owner: 3 };

export const IMAGE_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const IMAGE_ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;
