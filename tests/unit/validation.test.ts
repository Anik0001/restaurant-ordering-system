import { describe, expect, it } from 'vitest';
import {
  ADMIN_ACTION_ROLES,
  accessTokenSchema,
  adminActionSchemas,
  createCheckoutSchema,
  sessionFieldsSchema,
} from '@ro/validation';

const valid = {
  sessionId: 'lunch',
  customer: { name: 'Ali Ahmad', phone: '012-3456789', buildingId: 'ly5' },
  items: [{ itemId: 'chicken-rice', quantity: 2 }],
  idempotencyKey: 'abcdefghijklmnopqrstuvwxyz012345',
};

describe('checkout schema', () => {
  it('accepts a valid checkout and normalises the phone', () => {
    const parsed = createCheckoutSchema.parse(valid);
    expect(parsed.customer.phone).toBe('+60123456789');
    expect(parsed.customer.roomOrFloor).toBe('');
  });
  it('strips client-supplied prices and totals', () => {
    const parsed = createCheckoutSchema.parse({
      ...valid,
      totalAmount: 1,
      items: [{ itemId: 'chicken-rice', quantity: 1, price: 1 }],
    });
    expect(parsed).not.toHaveProperty('totalAmount');
    expect(parsed.items[0]).not.toHaveProperty('price');
  });
  it('rejects invalid phone numbers', () => {
    expect(
      createCheckoutSchema.safeParse({ ...valid, customer: { ...valid.customer, phone: '12345' } })
        .success,
    ).toBe(false);
  });
  it('requires a building', () => {
    expect(
      createCheckoutSchema.safeParse({ ...valid, customer: { ...valid.customer, buildingId: '' } })
        .success,
    ).toBe(false);
  });
  it('requires at least one item and positive integer quantities', () => {
    expect(createCheckoutSchema.safeParse({ ...valid, items: [] }).success).toBe(false);
    expect(
      createCheckoutSchema.safeParse({ ...valid, items: [{ itemId: 'x', quantity: 0 }] }).success,
    ).toBe(false);
    expect(
      createCheckoutSchema.safeParse({ ...valid, items: [{ itemId: 'x', quantity: 1.5 }] }).success,
    ).toBe(false);
  });
  it('rejects duplicate cart lines', () => {
    expect(
      createCheckoutSchema.safeParse({
        ...valid,
        items: [
          { itemId: 'a', quantity: 1 },
          { itemId: 'a', quantity: 1 },
        ],
      }).success,
    ).toBe(false);
  });
  it('rejects NoSQL/path injection in identifiers', () => {
    for (const bad of ['../orders/x', 'a/b', '{"$gt":""}', '__proto__.x']) {
      expect(createCheckoutSchema.safeParse({ ...valid, sessionId: bad }).success).toBe(false);
    }
    expect(createCheckoutSchema.safeParse({ ...valid, sessionId: { $ne: null } }).success).toBe(
      false,
    );
  });
  it('strips control and bidi characters from free text', () => {
    const parsed = createCheckoutSchema.parse({
      ...valid,
      customer: {
        ...valid.customer,
        name: 'Ali‮\u0000 Ahmad',
        deliveryInstructions: '<script>x</script>',
      },
    });
    expect(parsed.customer.name).toBe('Ali Ahmad');
    // Markup is kept as inert text; React escapes it on output.
    expect(parsed.customer.deliveryInstructions).toBe('<script>x</script>');
  });
  it('validates access tokens', () => {
    expect(accessTokenSchema.safeParse('a'.repeat(43)).success).toBe(true);
    expect(accessTokenSchema.safeParse('a'.repeat(42)).success).toBe(false);
    expect(accessTokenSchema.safeParse(`${'a'.repeat(42)}/`).success).toBe(false);
  });
});

describe('admin schemas', () => {
  it('has a minimum role for every action', () => {
    expect(Object.keys(ADMIN_ACTION_ROLES).sort()).toEqual(Object.keys(adminActionSchemas).sort());
  });
  it('restricts sensitive actions to owners', () => {
    expect(ADMIN_ACTION_ROLES['adminUser.create']).toBe('owner');
    expect(ADMIN_ACTION_ROLES['order.recordRefund']).toBe('owner');
    expect(ADMIN_ACTION_ROLES['settings.update']).toBe('owner');
  });
  it('rejects non-integer or negative prices', () => {
    const base = { name: 'Rice', categoryId: 'c1', price: 1000 };
    expect(adminActionSchemas['menu.create'].safeParse(base).success).toBe(true);
    expect(adminActionSchemas['menu.create'].safeParse({ ...base, price: 10.5 }).success).toBe(
      false,
    );
    expect(adminActionSchemas['menu.create'].safeParse({ ...base, price: -1 }).success).toBe(false);
  });
  it('requires a reason for stock adjustments', () => {
    const s = adminActionSchemas['inventory.adjust'];
    expect(
      s.safeParse({ itemId: 'a', type: 'increase', amount: 5, reason: 'Delivery' }).success,
    ).toBe(true);
    expect(s.safeParse({ itemId: 'a', type: 'increase', amount: 5, reason: '' }).success).toBe(
      false,
    );
    expect(
      s.safeParse({ itemId: 'a', type: 'increase', amount: 0, reason: 'Delivery' }).success,
    ).toBe(false);
    expect(s.safeParse({ itemId: 'a', type: 'set', amount: 0, reason: 'Count' }).success).toBe(
      true,
    );
  });
  it('validates session time ordering', () => {
    const t = 1_800_000_000_000;
    const base = {
      name: 'Lunch',
      meal: 'lunch',
      openingAt: t,
      closingAt: t + 1,
      deliveryAt: t + 2,
    };
    expect(sessionFieldsSchema.safeParse(base).success).toBe(true);
    expect(sessionFieldsSchema.safeParse({ ...base, closingAt: t - 1 }).success).toBe(false);
    expect(sessionFieldsSchema.safeParse({ ...base, deliveryAt: t }).success).toBe(false);
  });
  it('rejects staging paths outside the staging folder', () => {
    const s = adminActionSchemas['menu.setImage'];
    expect(
      s.safeParse({ itemId: 'a', stagingPath: 'restaurants/main/staging/u1/x.webp' }).success,
    ).toBe(true);
    expect(
      s.safeParse({ itemId: 'a', stagingPath: 'restaurants/main/menu/a/main.webp' }).success,
    ).toBe(false);
    expect(
      s.safeParse({ itemId: 'a', stagingPath: 'restaurants/main/staging/u1/../x.webp' }).success,
    ).toBe(false);
  });
});
