/** Nest token for the active SmsProvider (see sms.module.ts). */
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

export interface SmsSendRequest {
  /** E.164 numbers ("+256701234567"). Duplicates are sent once. */
  to: string[];
  text: string;
}

/**
 * accepted: the provider took it and will deliver (charge it).
 * rejected: the provider refused it; it was not sent (don't charge).
 * unknown:  we couldn't hear back (timeout, provider error): it MAY have been sent.
 *           Never resend or refund these automatically.
 */
export type SmsRecipientStatus = 'accepted' | 'rejected' | 'unknown';

export interface SmsRecipientResult {
  to: string;
  status: SmsRecipientStatus;
  /** Provider's id for this message; delivery reports refer to it. */
  providerMessageId?: string;
  /** Machine-readable reason, e.g. INVALID_PHONE, INSUFFICIENT_BALANCE. */
  code?: string;
  /** Safe to show a school admin. Never holds keys or message text. */
  reason?: string;
  /** What the provider charged us, e.g. { amount: 25, currency: 'UGX' }. */
  cost?: { amount: number; currency: string };
}

export interface SmsProvider {
  /** "africastalking" | "log": saved on each message so delivery reports find the right parser. */
  readonly name: string;
  /** Returns exactly one result per distinct number. Never throws for provider errors. */
  send(req: SmsSendRequest): Promise<SmsRecipientResult[]>;
}
