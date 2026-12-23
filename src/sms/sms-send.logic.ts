/**
 * Decisions for an SMS send, kept free of the database so they can be tested on their own.
 * The service (sms-send.service.ts) does the I/O around them.
 */
import { isUgandaMobile, toE164 } from './phone.logic';
import { MAX_SMS_PARTS, smsParts, SmsParts, toSmsFriendly } from './sms-parts.logic';
import type { SmsRecipientResult } from './sms-provider.interface';

export interface SmsRecipientInput {
  guardianId: string;
  /** For the message history */
  name: string;
  phone: string | null | undefined;
  /** Guardian.sms_opt_out: skipped, not charged */
  optOut?: boolean;
  studentId?: string;
  /** Extra fields kept on the message row (class id, student ids, ...) */
  metadata?: Record<string, unknown>;
}

export interface SmsSkip {
  guardianId: string;
  name: string;
  code: 'OPTED_OUT' | 'NO_PHONE' | 'INVALID_PHONE' | 'NOT_MOBILE' | 'SAME_PHONE';
  reason: string;
}

export interface SmsPlan {
  /** Exactly what goes out: school name prefix + text, with look-alike characters made plain */
  text: string;
  parts: SmsParts;
  /** One per distinct phone, in E.164 */
  sendable: Array<SmsRecipientInput & { phone: string }>;
  skipped: Array<SmsSkip & { input: SmsRecipientInput }>;
  /** parts × sendable */
  credits: number;
}

export class SmsTooLongError extends Error {}

/** The text as sent: "St. Mary's: <message>" so parents know which school a shared sender ID speaks for. */
export function smsText(message: string, schoolName?: string): string {
  const body = toSmsFriendly(message.trim());
  const prefix = schoolName?.trim() ? `${toSmsFriendly(schoolName.trim())}: ` : '';
  return prefix + body;
}

/** Who gets the SMS, who doesn't (and why), and what it costs. Throws SmsTooLongError over maxParts. */
export function planSms(recipients: SmsRecipientInput[], message: string, opts: { schoolName?: string; maxParts?: number } = {}): SmsPlan {
  const text = smsText(message, opts.schoolName);
  const parts = smsParts(text);
  const maxParts = opts.maxParts ?? MAX_SMS_PARTS;
  if (parts.parts > maxParts) {
    throw new SmsTooLongError(
      `This message needs ${parts.parts} SMS parts; the most is ${maxParts}. Shorten it` +
        (parts.encoding === 'UCS-2' ? ` or remove ${parts.nonGsm.slice(0, 5).join(' ')} (these make each SMS hold only 70 characters).` : '.'),
    );
  }

  const sendable: SmsPlan['sendable'] = [];
  const skipped: SmsPlan['skipped'] = [];
  const byPhone = new Map<string, string>(); // phone -> name of the guardian it goes to
  const seenGuardians = new Set<string>();

  for (const r of recipients) {
    if (seenGuardians.has(r.guardianId)) continue;
    seenGuardians.add(r.guardianId);
    const skip = (code: SmsSkip['code'], reason: string) => skipped.push({ guardianId: r.guardianId, name: r.name, code, reason, input: r });

    if (r.optOut) {
      skip('OPTED_OUT', 'Asked not to get SMS');

      continue;
    }

    if (!r.phone?.trim()) {
      skip('NO_PHONE', 'No phone number');
      continue;
    }
    const phone = toE164(r.phone);
    if (!phone) {
      skip('INVALID_PHONE', `"${r.phone}" is not a valid phone number`);
      continue;
    }
    if (phone.startsWith('+256') && !isUgandaMobile(phone)) {
      skip('NOT_MOBILE', 'Landline numbers can’t receive SMS');
      continue;
    }
    const sharedWith = byPhone.get(phone);
    if (sharedWith !== undefined) {
      skip('SAME_PHONE', `Same phone as ${sharedWith}: sent once`);
      continue;
    }
    byPhone.set(phone, r.name);
    sendable.push({ ...r, phone });
  }

  return { text, parts, sendable, skipped, credits: parts.parts * sendable.length };
}

export type DeliveryStatus = 'QUEUED' | 'ACCEPTED' | 'DELIVERED' | 'FAILED' | 'REJECTED' | 'UNKNOWN';

/** Row fields for one provider result. Accepted messages carry the credits they cost. */
export function rowUpdateFor(result: SmsRecipientResult | undefined, partsEach: number, now: Date) {
  if (!result || result.status === 'unknown') {
    return {
      delivery_status: 'UNKNOWN' as const,
      status: 'pending',
      credits: 0,
      failure_code: result?.code ?? 'NO_PROVIDER_ANSWER',
      failure_reason: result?.reason ?? 'The SMS provider did not confirm this message',
    };
  }
  if (result.status === 'rejected') {
    return {
      delivery_status: 'REJECTED' as const,
      status: 'failed',
      credits: 0,
      failure_code: result.code ?? 'PROVIDER_REJECTED',
      failure_reason: result.reason ?? 'Not sent',
    };
  }
  return {
    delivery_status: 'ACCEPTED' as const,
    status: 'sent',
    sent_at: now,
    credits: partsEach,
    provider_message_id: result.providerMessageId ?? null,
    provider_cost: result.cost?.amount ?? null,
    provider_currency: result.cost?.currency ?? null,
  };
}

/**
 * Can a send's credit hold be closed, and for how much?
 * - Any message still QUEUED or UNKNOWN: keep holding (unless `force`, used by the cron after 24h).
 * - Charged: messages the provider accepted (ACCEPTED, DELIVERED, and FAILED, which the provider took
 *   but the network couldn't deliver). Forced: whatever is still QUEUED/UNKNOWN is given back.
 */
export function settlement(rows: Array<{ delivery_status: DeliveryStatus | null; credits: number | null }>, force = false) {
  const pending = rows.filter((r) => r.delivery_status === 'QUEUED' || r.delivery_status === 'UNKNOWN').length;
  const spent = rows
    .filter((r) => r.delivery_status === 'ACCEPTED' || r.delivery_status === 'DELIVERED' || r.delivery_status === 'FAILED')
    .reduce((n, r) => n + (r.credits ?? 0), 0);
  return { canSettle: force || pending === 0, spent, pending };
}

/** Pilot switch: SMS_ENABLED=true, and if SMS_PILOT_SCHOOL_IDS is set, only those schools. */
export function smsAllowedFor(schoolId: string, env: Record<string, string | undefined>): boolean {
  if (env.SMS_ENABLED !== 'true') return false;
  const pilot = (env.SMS_PILOT_SCHOOL_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return !pilot.length || pilot.includes(schoolId);
}

export interface SmsPreview {
  /** SMS is switched on for this school (SMS_ENABLED / pilot list) */
  enabled: boolean;
  /** Exactly what each guardian will get (school prefix included) */
  text: string;
  encoding: 'GSM-7' | 'UCS-2';
  parts: number;
  maxParts: number;
  tooLong: boolean;
  /** Characters left before the next part (and the next credit per guardian) */
  remainingInPart: number;
  /** Characters that make each SMS hold only 70: remove them to pay less */
  nonGsm: string[];
  /** Guardians who will get it (one per distinct phone) */
  recipients: number;
  skipped: Array<{ guardianId: string; name: string; reason: string }>;
  credits: number;
  balance: number;
  enough: boolean;
  /** Why Send would be refused right now, in words for the screen; empty = good to send */
  problems: string[];
}

/** Turns a plan (built without the length limit) into what the send dialog shows. */
export function smsPreview(plan: SmsPlan, opts: { maxParts: number; balance: number; enabled: boolean; quietMessage?: string | null }): SmsPreview {
  const tooLong = plan.parts.parts > opts.maxParts;
  const enough = plan.credits <= opts.balance;
  const problems: string[] = [];
  if (!opts.enabled) problems.push('SMS isn’t available for your school yet.');
  if (opts.quietMessage) problems.push(opts.quietMessage);
  if (!plan.text.replace(/^[^:]*:\s*/, '').trim()) problems.push('Write a message.');
  if (tooLong) problems.push(`Too long: ${plan.parts.parts} SMS parts, the most is ${opts.maxParts}.`);
  if (!plan.sendable.length) problems.push('None of these guardians can get an SMS.');
  else if (!enough) problems.push(`This needs ${plan.credits} credits; your school has ${opts.balance}.`);
  return {
    enabled: opts.enabled,
    text: plan.text,
    encoding: plan.parts.encoding,
    parts: plan.parts.parts,
    maxParts: opts.maxParts,
    tooLong,
    remainingInPart: plan.parts.remaining,
    nonGsm: plan.parts.nonGsm,
    recipients: plan.sendable.length,
    skipped: plan.skipped.map(({ guardianId, name, reason }) => ({ guardianId, name, reason })),
    credits: plan.credits,
    balance: opts.balance,
    enough,
    problems,
  };
}

/**
 * Quiet hours from SMS_QUIET_HOURS, "21-7" = 9pm to 7am Kampala time (UTC+3, no daylight saving).
 * Returns the message to show when `now` is inside them, else null. Unset or malformed = no quiet hours.
 */
export function quietHoursMessage(now: Date, spec: string | undefined): string | null {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(spec ?? '');
  if (!m) return null;
  const [from, to] = [Number(m[1]), Number(m[2])];
  if (from > 23 || to > 23 || from === to) return null;
  const hour = (now.getUTCHours() + 3) % 24;
  const inside = from < to ? hour >= from && hour < to : hour >= from || hour < to;
  if (!inside) return null;
  const fmt = (h: number) => (h === 0 ? '12am' : h === 12 ? '12pm' : h < 12 ? `${h}am` : `${h - 12}pm`);
  return `SMS can’t be sent between ${fmt(from)} and ${fmt(to)} (Kampala time). Try again after ${fmt(to)}.`;
}
