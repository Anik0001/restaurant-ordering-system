import type { BadgeVariant } from '@ro/shared-ui';
import type {
  AvailabilityStatus,
  DeliveryStatus,
  OrderStatus,
  PaymentStatus,
  SessionStatus,
} from '@ro/shared-types';

export const orderStatusLabel: Record<OrderStatus, string> = {
  awaiting_payment: 'Awaiting payment',
  confirmed: 'Confirmed',
  preparing: 'Preparing',
  ready: 'Ready',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};
export const orderStatusVariant: Record<OrderStatus, BadgeVariant> = {
  awaiting_payment: 'muted',
  confirmed: 'default',
  preparing: 'warning',
  ready: 'secondary',
  out_for_delivery: 'outline',
  delivered: 'success',
  cancelled: 'destructive',
};
export const paymentStatusVariant: Record<PaymentStatus, BadgeVariant> = {
  pending: 'muted',
  paid: 'success',
  failed: 'destructive',
  refunded: 'warning',
};
export const sessionStatusVariant: Record<SessionStatus, BadgeVariant> = {
  scheduled: 'secondary',
  open: 'success',
  closed: 'muted',
  completed: 'outline',
  cancelled: 'destructive',
};
export const deliveryStatusLabel: Record<DeliveryStatus, string> = {
  pending: 'Pending',
  preparing: 'Preparing',
  ready: 'Ready',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
};
export const availabilityLabel: Record<AvailabilityStatus, string> = {
  available: 'Available',
  limited: 'Limited',
  out_of_stock: 'Sold out',
  unavailable: 'Unavailable',
};
export const availabilityVariant: Record<AvailabilityStatus, BadgeVariant> = {
  available: 'success',
  limited: 'warning',
  out_of_stock: 'destructive',
  unavailable: 'muted',
};
export const humanize = (s: string) =>
  s.replace(/[_.]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
