import { z } from 'zod';

// Control characters (except tab/newline) and bidi overrides are stripped from free text.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;

export function cleanText(value: string): string {
  return value.replace(UNSAFE_CHARS, '').trim();
}

/** Single-line trimmed text with bounded length. */
export const line = (max: number, min = 0) =>
  z
    .string()
    .transform((v) => cleanText(v).replace(/\s+/g, ' '))
    .pipe(z.string().min(min).max(max));

/** Multi-line trimmed text with bounded length. */
export const paragraph = (max: number) =>
  z
    .string()
    .transform(cleanText)
    .pipe(z.string().max(max));

/** Firestore document ID safe for path interpolation (no slashes, no "..", bounded). */
export const docId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid identifier');
