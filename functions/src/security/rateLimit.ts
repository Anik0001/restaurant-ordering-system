import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { sha256Hex } from '../shared/crypto';
import { fail } from '../shared/errors';

export interface RateLimitRule {
  /** Logical bucket name, e.g. "checkout:ip". */
  name: string;
  limit: number;
  windowSeconds: number;
}

/**
 * Fixed-window counter stored in Firestore. Keys are hashed so raw IPs / phone numbers
 * are never persisted. Documents carry `expiresAt` for a Firestore TTL policy.
 * Returns false when the caller is over the limit.
 */
export async function consumeRateLimit(
  store: Firestore,
  rule: RateLimitRule,
  key: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const windowStart = Math.floor(nowMs / (rule.windowSeconds * 1000)) * rule.windowSeconds * 1000;
  const id = sha256Hex(`${rule.name}|${key}|${windowStart}`);
  const ref = store.collection('rate_limits').doc(id);
  return store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const count = snap.exists ? (snap.get('count') as number) : 0;
    if (count >= rule.limit) return false;
    tx.set(ref, {
      name: rule.name,
      count: count + 1,
      windowStart: Timestamp.fromMillis(windowStart),
      expiresAt: Timestamp.fromMillis(windowStart + rule.windowSeconds * 1000 * 2),
    });
    return true;
  });
}

export async function enforceRateLimits(
  store: Firestore,
  checks: { rule: RateLimitRule; key: string }[],
): Promise<void> {
  for (const { rule, key } of checks) {
    if (!(await consumeRateLimit(store, rule, key))) {
      throw fail('resource-exhausted', 'Too many requests. Please wait a moment and try again.');
    }
  }
}

export const RATE_LIMITS = {
  checkoutIp: { name: 'checkout:ip', limit: 15, windowSeconds: 600 },
  checkoutPhone: { name: 'checkout:phone', limit: 6, windowSeconds: 600 },
  orderLookupIp: { name: 'order:ip', limit: 60, windowSeconds: 300 },
  webhookIp: { name: 'webhook:ip', limit: 300, windowSeconds: 60 },
  adminUser: { name: 'admin:uid', limit: 240, windowSeconds: 60 },
} satisfies Record<string, RateLimitRule>;
