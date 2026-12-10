import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

/** 256-bit random token, base64url (43 chars). */
export const randomToken = () => randomBytes(32).toString('base64url');
export const requestId = () => randomUUID().replace(/-/g, '');
export const sha256Hex = (value: string) =>
  createHash('sha256').update(value, 'utf8').digest('hex');
export const hmacSha256Hex = (key: string, value: string) =>
  createHmac('sha256', key).update(value, 'utf8').digest('hex');

/** Constant-time comparison of two hex/ASCII strings. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
