import { smsParts } from '../sms/sms-parts.logic';
import { usageMonth } from './entitlements.logic';

export type Bucket = 'ALLOWANCE' | 'TOPUP';
export interface Balances {
  ALLOWANCE: number;
  TOPUP: number;
}
export interface BucketAmount {
  bucket: Bucket;
  amount: number;
}

/** Kampala month as "YYYY-MM": the key that makes each month's grant happen once. */
export function monthKey(now: Date): string {
  const start = usageMonth(now).start;
  // start is Kampala midnight on the 1st; +3h gives that date in UTC terms
  const local = new Date(start.getTime() + 3 * 60 * 60 * 1000);
  return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Splits `credits` across buckets: this month's allowance first, then top-ups.
 * Returns null when the school can't cover the whole amount (nothing is taken).
 */
export function allocate(balances: Balances, credits: number): BucketAmount[] | null {
  const fromAllowance = Math.min(Math.max(balances.ALLOWANCE, 0), credits);
  const fromTopup = credits - fromAllowance;
  if (fromTopup > Math.max(balances.TOPUP, 0)) return null;
  return [
    { bucket: 'ALLOWANCE' as const, amount: fromAllowance },
    { bucket: 'TOPUP' as const, amount: fromTopup },
  ].filter((p) => p.amount > 0);
}

/**
 * Of what was held for a send, how much was used from each bucket: allowance first,
 * so unused top-ups (which never expire) are the ones given back.
 */
export function splitSpend(reserved: BucketAmount[], spent: number): BucketAmount[] {
  let left = Math.max(0, spent);
  const order: Bucket[] = ['ALLOWANCE', 'TOPUP'];
  return order.flatMap((bucket) => {
    const held = reserved.filter((r) => r.bucket === bucket).reduce((n, r) => n + r.amount, 0);
    const used = Math.min(held, left);
    left -= used;
    return held > 0 ? [{ bucket, amount: used }] : [];
  });
}

/** SMS: 1 credit per part, as the network splits it (see smsParts); WhatsApp: 2 per message; email: free. */
export function messageCost(channel: 'SMS' | 'WHATSAPP' | 'EMAIL', text: string): number {
  if (channel === 'EMAIL') return 0;
  if (channel === 'WHATSAPP') return 2;
  return smsParts(text).parts;
}
