import { z } from 'zod';
import { normalizeMalaysianPhone } from './phone';
import { docId, line, paragraph } from './text';

export const MAX_CART_LINES = 30;
export const MAX_UNITS_PER_LINE = 50;

export const customerDetailsSchema = z.object({
  name: line(80, 2),
  phone: z
    .string()
    .max(32)
    .transform((v, ctx) => {
      const normalized = normalizeMalaysianPhone(v);
      if (!normalized) {
        ctx.addIssue({ code: 'custom', message: 'Enter a valid Malaysian mobile number' });
        return z.NEVER;
      }
      return normalized;
    }),
  buildingId: docId,
  roomOrFloor: line(40).default(''),
  deliveryInstructions: paragraph(300).default(''),
  preparationNotes: paragraph(300).default(''),
});
export type CustomerDetailsInput = z.input<typeof customerDetailsSchema>;

export const cartLineSchema = z.object({
  itemId: docId,
  quantity: z.number().int().min(1).max(MAX_UNITS_PER_LINE),
});

/** Opaque client-generated idempotency key (UUID v4 or 22+ random url-safe chars). */
export const idempotencyKeySchema = z
  .string()
  .min(22)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

export const createCheckoutSchema = z
  .object({
    sessionId: docId,
    customer: customerDetailsSchema,
    items: z.array(cartLineSchema).min(1, 'Your cart is empty').max(MAX_CART_LINES),
    idempotencyKey: idempotencyKeySchema,
  })
  .refine((v) => new Set(v.items.map((i) => i.itemId)).size === v.items.length, {
    message: 'Duplicate cart lines',
    path: ['items'],
  });
export type CreateCheckoutInput = z.input<typeof createCheckoutSchema>;
export type CreateCheckoutParsed = z.output<typeof createCheckoutSchema>;

/** 32 random bytes encoded as base64url => 43 characters. */
export const accessTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid order link');

export const getOrderSchema = z.object({ token: accessTokenSchema });
