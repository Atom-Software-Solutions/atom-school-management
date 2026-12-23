/**
 * How many SMS parts a text costs. Phones bill per part, and so do we (1 credit each).
 *
 * GSM-7 (plain Latin text): 160 characters in one SMS, 153 per part once it is split.
 *   A few characters (^ { } \ [ ] ~ | €) take 2 of those slots.
 * Anything else (emoji, curly quotes, most non-Latin letters) switches the WHOLE message
 *   to UCS-2: 70 in one SMS, 67 per part. One emoji can double or triple the cost.
 */

const GSM_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' + '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXTENDED = '^{}\\[~]|€\f';

const BASIC = new Set(GSM_BASIC);
const EXTENDED = new Set(GSM_EXTENDED);

/** Longest message we let a school send, in parts (about 600 plain characters). */
export const MAX_SMS_PARTS = 4;

export type SmsEncoding = 'GSM-7' | 'UCS-2';

export interface SmsParts {
  encoding: SmsEncoding;
  parts: number;
  /** Characters as the network counts them (GSM extended = 2, UCS-2 = UTF-16 units). */
  length: number;
  /** Room left in the last part before it costs one more. */
  remaining: number;
  /** Characters that forced UCS-2, so the screen can say which to remove. */
  nonGsm: string[];
}

/** Splits `units` (each 1 or 2 wide) into parts of `size`, never cutting a 2-wide unit. */
function pack(units: number[], single: number, multi: number) {
  const length = units.reduce((n, u) => n + u, 0);
  if (length <= single) return { parts: 1, length, remaining: single - length };
  let parts = 1;
  let used = 0;
  for (const u of units) {
    if (used + u > multi) {
      parts++;
      used = 0;
    }
    used += u;
  }
  return { parts, length, remaining: multi - used };
}

export function smsParts(text: string): SmsParts {
  const chars = Array.from(text ?? ''); // whole code points, so an emoji is one item
  const nonGsm = [...new Set(chars.filter((c) => !BASIC.has(c) && !EXTENDED.has(c)))];

  if (!nonGsm.length) {
    return {
      encoding: 'GSM-7',
      ...pack(
        chars.map((c) => (EXTENDED.has(c) ? 2 : 1)),
        160,
        153,
      ),
      nonGsm,
    };
  }
  // UCS-2 counts UTF-16 units: emoji outside the BMP are 2 and are never split across parts
  return {
    encoding: 'UCS-2',
    ...pack(
      chars.map((c) => c.length),
      70,
      67,
    ),
    nonGsm,
  };
}

/**
 * Swaps the look-alike characters that word processors and phones insert (curly quotes,
 * long dashes, "...") for plain ones, so a pasted message stays GSM-7 and cheap.
 * Apply it to the text before costing AND sending, so both see the same message.
 */
export function toSmsFriendly(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u00A0\u2007\u202F\u200B]/g, (c) => (c === '\u200B' ? '' : ' '));
}
