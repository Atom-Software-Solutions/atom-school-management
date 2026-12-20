/**
 * Phone numbers in one shape: E.164 ("+256701234567"), so SMS providers accept them and
 * the same guardian typed two ways is the same number.
 */

/** Uganda: +256 then 9 digits. */
const UG = '256';

/**
 * Turns what people type into E.164, or null when it can't be a phone number.
 * Without a "+" or "00", a number is read as local to `countryCode` (Uganda by default):
 *   "0701 234-567", "701234567", "256701234567", "+256 701 234 567", "+256 0701234567"
 *   all become "+256701234567".
 */
export function toE164(raw: string | null | undefined, countryCode = UG): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().replace(/[\s\-().]/g, '');
  if (!s) return null;
  if (s.startsWith('00')) s = '+' + s.slice(2);

  let digits: string;
  if (s.startsWith('+')) digits = s.slice(1);
  else if (s.startsWith('0')) digits = countryCode + s.slice(1);
  else if (s.length === 9) digits = countryCode + s;
  else digits = s; // already international, just missing the "+"

  if (!/^\d{8,15}$/.test(digits)) return null;
  // "+256 0701..." : the trunk 0 kept after the country code
  if (digits.startsWith(UG + '0') && digits.length === UG.length + 10) digits = UG + digits.slice(UG.length + 1);
  if (digits.startsWith(UG) && digits.length !== UG.length + 9) return null;
  return '+' + digits;
}

/** Ugandan mobile (MTN, Airtel, ...): +2567 and 8 more digits. Landlines can't receive SMS. */
export function isUgandaMobile(e164: string): boolean {
  return /^\+2567\d{8}$/.test(e164);
}

/** Matches a stored, normalised phone. */
export const E164 = /^\+\d{8,15}$/;
