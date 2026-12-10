/**
 * Normalises a Malaysian mobile number into E.164 (+601XXXXXXXX).
 * Accepts 012-345 6789, 0123456789, 60123456789, +60 11-2345 6789.
 * Returns null when the number is not a valid Malaysian mobile number.
 */
export function normalizeMalaysianPhone(input: string): string | null {
  const stripped = input.replace(/[\s\-().]/g, '');
  let national: string;
  if (/^\+60\d+$/.test(stripped)) national = stripped.slice(3);
  else if (/^60\d+$/.test(stripped)) national = stripped.slice(2);
  else if (/^0\d+$/.test(stripped)) national = stripped.slice(1);
  else return null;
  // 011 numbers carry 8 subscriber digits; other 01X prefixes carry 7.
  if (!/^1(?:1\d{8}|[02-9]\d{7})$/.test(national)) return null;
  return `+60${national}`;
}

/** +60123456789 -> +60 12-***6789 */
export function maskPhone(e164: string): string {
  const tail = e164.slice(-4);
  const head = e164.slice(0, 5);
  return `${head}***${tail}`;
}
