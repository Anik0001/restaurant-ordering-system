import { z } from 'zod';
import {
  ADMIN_ROLES,
  DELIVERY_STATUSES,
  ORDER_STATUSES,
  SESSION_MEALS,
  type AdminRole,
} from '@ro/shared-types';
import { docId, line, paragraph } from './text';

const sen = z.number().int().min(0).max(100_000_00);
const epochMs = z.number().int().min(1_600_000_000_000).max(4_102_444_800_000);
const quantity = z.number().int().min(0).max(100_000);
const reason = line(200, 3);
const orderedIds = z.array(docId).min(1).max(500);
const stagingPath = z
  .string()
  .min(10)
  .max(300)
  .regex(
    /^restaurants\/[A-Za-z0-9_-]+\/staging\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(webp|jpe?g|png)$/,
  );

export const menuItemFieldsSchema = z.object({
  name: line(80, 2),
  description: paragraph(500).default(''),
  price: sen.min(1, 'Price must be at least 1 sen'),
  categoryId: docId,
  available: z.boolean().default(true),
  visibility: z.enum(['visible', 'hidden']).default('visible'),
  trackInventory: z.boolean().default(true),
  availableQuantity: quantity.default(0),
  lowStockThreshold: z.number().int().min(0).max(1000).default(5),
  maximumQuantityPerOrder: z.number().int().min(1).max(50).default(10),
});

export const categoryFieldsSchema = z.object({
  name: line(60, 2),
  description: paragraph(300).default(''),
  visibility: z.enum(['visible', 'hidden']).default('visible'),
});

export const buildingFieldsSchema = z.object({
  name: line(60, 1),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .pipe(
      z
        .string()
        .min(1)
        .max(12)
        .regex(/^[A-Z0-9-]+$/, 'Letters, digits and dashes only'),
    ),
  active: z.boolean().default(true),
});

export const sessionFieldsSchema = z
  .object({
    name: line(60, 2),
    meal: z.enum(SESSION_MEALS),
    openingAt: epochMs,
    closingAt: epochMs,
    deliveryAt: epochMs,
    maximumOrders: z.number().int().min(0).max(10_000).default(0),
    itemLimits: z.record(docId, z.number().int().min(0).max(10_000)).default({}),
    notes: paragraph(300).default(''),
  })
  .refine((s) => s.closingAt > s.openingAt, {
    message: 'Closing time must be after opening time',
    path: ['closingAt'],
  })
  .refine((s) => s.deliveryAt >= s.closingAt, {
    message: 'Delivery time must not be before closing time',
    path: ['deliveryAt'],
  });

export const settingsFieldsSchema = z.object({
  restaurantName: line(80, 2),
  tagline: line(140).default(''),
  acceptingOrders: z.boolean(),
  deliveryFee: sen.max(100_00),
  paymentTimeoutMinutes: z.number().int().min(5).max(60),
  announcement: paragraph(300).default(''),
  contactInformation: z.object({
    phone: line(32).default(''),
    email: z.union([z.literal(''), z.email().max(120)]).default(''),
    whatsapp: line(32).default(''),
    address: paragraph(200).default(''),
  }),
});

/**
 * Every privileged operation, keyed by action name. The backend dispatches on this map,
 * so validation is identical in the admin UI forms and in Cloud Functions.
 */
export const adminActionSchemas = {
  'menu.create': menuItemFieldsSchema,
  'menu.update': z.object({
    itemId: docId,
    fields: menuItemFieldsSchema.omit({ availableQuantity: true }).partial(),
  }),
  'menu.archive': z.object({ itemId: docId }),
  'menu.restore': z.object({ itemId: docId }),
  'menu.reorder': z.object({ orderedIds }),
  'menu.setImage': z.object({
    itemId: docId,
    stagingPath,
    slot: z.enum(['main', 'additional']).default('main'),
  }),
  'menu.removeImage': z.object({ itemId: docId, path: z.string().min(1).max(300) }),

  'inventory.adjust': z
    .object({
      itemId: docId,
      type: z.enum(['increase', 'decrease', 'set', 'mark_sold_out']),
      amount: quantity.default(0),
      reason,
    })
    .refine((v) => v.type === 'mark_sold_out' || v.type === 'set' || v.amount > 0, {
      message: 'Amount must be greater than zero',
      path: ['amount'],
    }),

  'category.create': categoryFieldsSchema,
  'category.update': z.object({ categoryId: docId, fields: categoryFieldsSchema.partial() }),
  'category.archive': z.object({ categoryId: docId }),
  'category.restore': z.object({ categoryId: docId }),
  'category.reorder': z.object({ orderedIds }),
  'category.setImage': z.object({ categoryId: docId, stagingPath }),
  'category.removeImage': z.object({ categoryId: docId }),

  'building.create': buildingFieldsSchema,
  'building.update': z.object({ buildingId: docId, fields: buildingFieldsSchema.partial() }),
  'building.reorder': z.object({ orderedIds }),

  'session.create': sessionFieldsSchema,
  'session.update': z.object({ sessionId: docId, fields: sessionFieldsSchema }),
  'session.setState': z.object({
    sessionId: docId,
    action: z.enum(['open', 'close', 'resume_schedule', 'cancel', 'complete']),
  }),

  'order.updateStatus': z.object({
    orderId: docId,
    status: z.enum(ORDER_STATUSES),
    reason: line(200).default(''),
    restock: z.boolean().default(false),
  }),
  'order.recordRefund': z.object({
    orderId: docId,
    reference: line(100, 3),
    reason,
    restock: z.boolean().default(false),
  }),
  'payment.reconcile': z.object({ orderId: docId }),

  'delivery.generateBatches': z.object({ sessionId: docId }),
  'delivery.updateStatus': z.object({
    batchId: docId,
    status: z.enum(DELIVERY_STATUSES).exclude(['delivered']),
  }),
  'delivery.markDelivered': z.object({ batchId: docId }),

  'settings.update': settingsFieldsSchema,

  'adminUser.create': z.object({
    email: z.email().max(120),
    displayName: line(80, 2),
    role: z.enum(ADMIN_ROLES),
    temporaryPassword: z.string().min(12).max(128),
  }),
  'adminUser.update': z.object({
    adminId: z.string().min(1).max(128),
    role: z.enum(ADMIN_ROLES).optional(),
    active: z.boolean().optional(),
  }),
} as const;

export type AdminActionName = keyof typeof adminActionSchemas;
export type AdminActionInput<A extends AdminActionName> = z.input<(typeof adminActionSchemas)[A]>;
export type AdminActionParsed<A extends AdminActionName> = z.output<(typeof adminActionSchemas)[A]>;

/** Minimum role required for each action. Enforced server-side. */
export const ADMIN_ACTION_ROLES: Record<AdminActionName, AdminRole> = {
  'menu.create': 'manager',
  'menu.update': 'manager',
  'menu.archive': 'manager',
  'menu.restore': 'manager',
  'menu.reorder': 'manager',
  'menu.setImage': 'manager',
  'menu.removeImage': 'manager',
  'inventory.adjust': 'staff',
  'category.create': 'manager',
  'category.update': 'manager',
  'category.archive': 'manager',
  'category.restore': 'manager',
  'category.reorder': 'manager',
  'category.setImage': 'manager',
  'category.removeImage': 'manager',
  'building.create': 'manager',
  'building.update': 'manager',
  'building.reorder': 'manager',
  'session.create': 'manager',
  'session.update': 'manager',
  'session.setState': 'manager',
  'order.updateStatus': 'staff',
  'order.recordRefund': 'owner',
  'payment.reconcile': 'manager',
  'delivery.generateBatches': 'staff',
  'delivery.updateStatus': 'staff',
  'delivery.markDelivered': 'staff',
  'settings.update': 'owner',
  'adminUser.create': 'owner',
  'adminUser.update': 'owner',
};

/** Response payloads of admin actions. */
export interface AdminActionOutputs {
  'menu.create': { itemId: string };
  'category.create': { categoryId: string };
  'building.create': { buildingId: string };
  'session.create': { sessionId: string };
  'delivery.generateBatches': { batchIds: string[]; assignedOrders: number };
  'delivery.markDelivered': { batchId: string; ordersUpdated: number };
  'inventory.adjust': { previousQuantity: number; newQuantity: number };
  'payment.reconcile': { paymentStatus: string; orderStatus: string };
  'adminUser.create': { adminId: string };
}
export type AdminActionOutput<A extends AdminActionName> = A extends keyof AdminActionOutputs
  ? AdminActionOutputs[A]
  : { ok: true };

export const adminRequestSchema = z.object({
  action: z.string().min(1).max(64),
  payload: z.unknown(),
  requestId: z
    .string()
    .min(8)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/),
});
