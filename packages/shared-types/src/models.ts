import type {
  AdminRole,
  AvailabilityStatus,
  DeliveryStatus,
  InventoryAdjustmentType,
  OrderStatus,
  PaymentGatewayId,
  PaymentRecordStatus,
  PaymentStatus,
  SessionMeal,
  SessionStatus,
  Visibility,
} from './constants';

/**
 * Structural type satisfied by both the web SDK and Admin SDK Timestamp classes,
 * so that document models can be shared between frontend and backend.
 */
export interface TimestampLike {
  readonly seconds: number;
  readonly nanoseconds: number;
  toMillis(): number;
}

/** Monetary value in integer sen (RM1.00 === 100). */
export type Sen = number;

export interface RestaurantSettings {
  restaurantName: string;
  tagline: string;
  currency: 'MYR';
  timezone: string;
  /** Global kill switch: when false no checkout is accepted regardless of sessions. */
  acceptingOrders: boolean;
  deliveryFee: Sen;
  paymentTimeoutMinutes: number;
  contactInformation: { phone: string; email: string; whatsapp: string; address: string };
  announcement: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface StoredImage {
  url: string;
  thumbnailUrl: string;
  path: string;
  thumbnailPath: string;
}

export interface MenuCategory {
  name: string;
  description: string;
  image: StoredImage | null;
  displayOrder: number;
  visibility: Visibility;
  active: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface MenuItem {
  name: string;
  description: string;
  price: Sen;
  categoryId: string;
  image: StoredImage | null;
  additionalImages: StoredImage[];
  /** Admin switch. false => "temporarily unavailable" even if stock remains. */
  available: boolean;
  visibility: Visibility;
  trackInventory: boolean;
  /** Units purchasable right now (excludes reserved and sold units). */
  availableQuantity: number;
  /** Units held by unpaid checkouts. */
  reservedQuantity: number;
  /** Lifetime units sold (informational). */
  soldQuantity: number;
  lowStockThreshold: number;
  maximumQuantityPerOrder: number;
  /** Derived from the fields above on every write; denormalised for queries/UI. */
  availabilityStatus: AvailabilityStatus;
  displayOrder: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  createdBy: string;
  updatedBy: string;
}

export interface Building {
  name: string;
  code: string;
  active: boolean;
  displayOrder: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type ManualOverride = 'open' | 'closed' | null;

export interface OrderingSession {
  name: string;
  meal: SessionMeal;
  openingAt: TimestampLike;
  closingAt: TimestampLike;
  deliveryAt: TimestampLike;
  status: SessionStatus;
  manualOverride: ManualOverride;
  /** 0 = unlimited. */
  maximumOrders: number;
  /** Orders currently holding capacity (pending + paid, excluding failed/cancelled). */
  currentOrderCount: number;
  /** Optional per-item caps for this session: itemId -> max units. */
  itemLimits: Record<string, number>;
  /** Units committed per item in this session (pending + paid). */
  itemCounts: Record<string, number>;
  notes: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface OrderItemSnapshot {
  itemId: string;
  name: string;
  description: string;
  categoryName: string;
  unitPrice: Sen;
  quantity: number;
  lineTotal: Sen;
}

export interface OrderReservation {
  state: 'none' | 'reserved' | 'committed' | 'released';
  items: { itemId: string; quantity: number; tracked: boolean }[];
}

export interface Order {
  orderNumber: number;
  sessionId: string;
  sessionNameSnapshot: string;
  sessionDeliveryAt: TimestampLike;
  customerName: string;
  customerPhone: string;
  buildingId: string;
  buildingNameSnapshot: string;
  roomOrFloor: string;
  deliveryInstructions: string;
  preparationNotes: string;
  items: OrderItemSnapshot[];
  totalItemCount: number;
  subtotal: Sen;
  deliveryFee: Sen;
  totalAmount: Sen;
  currency: 'MYR';
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  paymentGateway: PaymentGatewayId;
  paymentRecordId: string | null;
  paymentUrl: string | null;
  paymentExpiresAt: TimestampLike;
  paidAt: TimestampLike | null;
  reservation: OrderReservation;
  deliveryBatchId: string | null;
  secureAccessTokenHash: string;
  /** Set when a payment arrives after the reservation expired and stock is gone. */
  requiresRefund: boolean;
  cancellationReason: string;
  refund: {
    reference: string;
    reason: string;
    refundedAt: TimestampLike;
    refundedBy: string;
  } | null;
  statusHistory: { status: OrderStatus; at: TimestampLike; by: string }[];
  deliveredAt: TimestampLike | null;
  deliveredBy: string | null;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface DeliveryBatch {
  sessionId: string;
  sessionNameSnapshot: string;
  buildingId: string;
  buildingNameSnapshot: string;
  sequence: number;
  orderIds: string[];
  orderNumbers: number[];
  orderCount: number;
  totalItemCount: number;
  status: DeliveryStatus;
  deliveredAt: TimestampLike | null;
  deliveredBy: string | null;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface InventoryLog {
  itemId: string;
  itemNameSnapshot: string;
  previousQuantity: number;
  newQuantity: number;
  adjustmentAmount: number;
  adjustmentReason: string;
  adjustmentType: InventoryAdjustmentType;
  administratorId: string | null;
  orderId: string | null;
  timestamp: TimestampLike;
}

export interface AdminUser {
  email: string;
  displayName: string;
  role: AdminRole;
  active: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  createdBy: string;
}

export interface AuditLog {
  administratorId: string;
  administratorEmail: string;
  action: string;
  targetCollection: string;
  targetDocumentId: string;
  previousValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  timestamp: TimestampLike;
  requestId: string;
}

export interface PaymentRecord {
  restaurantId: string;
  orderId: string;
  orderNumber: number;
  gateway: PaymentGatewayId;
  gatewayBillId: string;
  gatewayTransactionId: string | null;
  amount: Sen;
  currency: 'MYR';
  status: PaymentRecordStatus;
  flagReason: string | null;
  paidAt: TimestampLike | null;
  refundedAt: TimestampLike | null;
  refundReference: string | null;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface SalesSummary {
  date: string;
  orderCount: number;
  grossSales: Sen;
  refundedAmount: Sen;
  refundCount: number;
  itemsSold: Record<string, { name: string; quantity: number; revenue: Sen }>;
  updatedAt: TimestampLike;
}

/** Custom claims placed on administrator Firebase Auth accounts. */
export interface AdminClaims {
  restaurantId: string;
  role: AdminRole;
}
