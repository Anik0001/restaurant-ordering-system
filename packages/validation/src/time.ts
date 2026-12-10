/** Malaysia observes a fixed UTC+08:00 offset with no daylight saving time. */
export const KL_OFFSET_MS = 8 * 60 * 60 * 1000;

/** "2026-12-10T08:00" interpreted in Asia/Kuala_Lumpur -> epoch ms. */
export function klLocalDateTimeToMs(local: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const utc = Date.UTC(y, mo - 1, d, h, mi) - KL_OFFSET_MS;
  return Number.isFinite(utc) ? utc : null;
}

/** epoch ms -> "2026-12-10T08:00" in Asia/Kuala_Lumpur (for datetime-local inputs). */
export function msToKlLocalDateTime(ms: number): string {
  return new Date(ms + KL_OFFSET_MS).toISOString().slice(0, 16);
}

/** epoch ms -> "2026-12-10" (KL calendar date). */
export function klDateKey(ms: number): string {
  return new Date(ms + KL_OFFSET_MS).toISOString().slice(0, 10);
}

/** Start of the KL calendar day containing `ms`, as epoch ms. */
export function klStartOfDay(ms: number): number {
  const key = klDateKey(ms);
  return Date.parse(`${key}T00:00:00Z`) - KL_OFFSET_MS;
}

export function formatKlDateTime(ms: number): string {
  return new Intl.DateTimeFormat('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(ms);
}

export function formatKlTime(ms: number): string {
  return new Intl.DateTimeFormat('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    hour: 'numeric',
    minute: '2-digit',
  }).format(ms);
}
