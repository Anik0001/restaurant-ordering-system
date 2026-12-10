import type { IncomingHttpHeaders } from 'node:http';

/**
 * Client IP as observed by Google's front end. GFE appends the connecting address to
 * X-Forwarded-For, so the right-most entry is the one a client cannot forge.
 */
export function clientIp(headers: IncomingHttpHeaders, fallback?: string): string {
  const xff = headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff.join(',') : (xff ?? '');
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.at(-1) ?? fallback ?? 'unknown';
}
