/**
 * All monetary values are integer sen. These helpers never use floating-point
 * arithmetic on amounts; string parsing is done digit-wise.
 */
export function isValidSen(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 1050 -> "RM10.50" */
export function formatMYR(sen: number): string {
  if (!Number.isSafeInteger(sen)) throw new TypeError('Amount must be an integer number of sen');
  const negative = sen < 0;
  const abs = Math.abs(sen);
  const ringgit = Math.trunc(abs / 100);
  const cents = abs % 100;
  const grouped = ringgit.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}RM${grouped}.${cents.toString().padStart(2, '0')}`;
}

/** "10.5" | "10.50" | "RM 10" -> 1050 | 1050 | 1000. Returns null when invalid. */
export function parseRinggitToSen(input: string): number | null {
  const cleaned = input
    .trim()
    .replace(/^RM\s*/i, '')
    .replace(/,/g, '');
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const ringgit = Number(match[1]);
  const fraction = (match[2] ?? '').padEnd(2, '0');
  return ringgit * 100 + Number(fraction);
}

/** Exact integer sum of line totals. */
export function sumSen(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    if (!Number.isSafeInteger(v)) throw new TypeError('Non-integer amount');
    total += v;
  }
  if (!Number.isSafeInteger(total)) throw new RangeError('Amount overflow');
  return total;
}

export function multiplySen(unitPrice: number, quantity: number): number {
  if (!Number.isSafeInteger(unitPrice) || !Number.isSafeInteger(quantity)) {
    throw new TypeError('Non-integer amount');
  }
  const result = unitPrice * quantity;
  if (!Number.isSafeInteger(result)) throw new RangeError('Amount overflow');
  return result;
}
