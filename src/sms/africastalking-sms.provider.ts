import { Logger } from '@nestjs/common';
import { SmsProvider, SmsRecipientResult, SmsSendRequest } from './sms-provider.interface';

/**
 * Africa's Talking bulk SMS: POST {base}/version1/messaging (form-encoded, header apiKey).
 * Sandbox base: https://api.sandbox.africastalking.com (username "sandbox"); live: https://api.africastalking.com
 */
export interface AfricasTalkingConfig {
  username: string;
  apiKey: string;
  baseUrl: string;
  /** Approved alphanumeric sender ID; empty = Africa's Talking's shared sender. */
  senderId?: string;
  /** Numbers per request. */
  chunkSize?: number;
  timeoutMs?: number;
}

/** Per-recipient statusCode from Africa's Talking -> our code and a reason a school admin can read. */
const AT_STATUS: Record<number, { code: string; reason: string } | 'accepted'> = {
  100: 'accepted', // Processed
  101: 'accepted', // Sent
  102: 'accepted', // Queued
  401: { code: 'RISK_HOLD', reason: 'Held by the SMS provider’s fraud checks' },
  402: { code: 'INVALID_SENDER_ID', reason: 'The sender name is not approved yet' },
  403: { code: 'INVALID_PHONE', reason: 'Not a valid phone number' },
  404: { code: 'UNSUPPORTED_NUMBER', reason: 'This number can’t receive SMS' },
  405: { code: 'INSUFFICIENT_BALANCE', reason: 'Atom’s SMS account is out of balance. Atom support has been told.' },
  406: { code: 'BLOCKED_BY_RECIPIENT', reason: 'This number has blocked messages from this sender' },
  407: { code: 'COULD_NOT_ROUTE', reason: 'The network could not route this message' },
  409: { code: 'DO_NOT_DISTURB', reason: 'This number has Do Not Disturb turned on' },
  500: { code: 'PROVIDER_ERROR', reason: 'The SMS provider had an error' },
  501: { code: 'PROVIDER_ERROR', reason: 'The SMS provider had an error' },
  502: { code: 'REJECTED_BY_NETWORK', reason: 'The mobile network rejected this message' },
};

interface AtRecipient {
  statusCode?: number;
  number?: string;
  status?: string;
  cost?: string;
  messageId?: string;
}

/** "UGX 25.0000" -> { amount: 25, currency: 'UGX' }; "0" or junk -> undefined. */
export function parseAtCost(cost: string | undefined): SmsRecipientResult['cost'] {
  const m = /^([A-Z]{3})\s+([\d.]+)$/.exec((cost ?? '').trim());
  return m ? { currency: m[1], amount: Number(m[2]) } : undefined;
}

/** Maps one Africa's Talking response onto the numbers we asked for, one result each. */
export function parseAtResponse(sent: string[], body: unknown): SmsRecipientResult[] {
  const recipients: AtRecipient[] = (body as { SMSMessageData?: { Recipients?: AtRecipient[] } })?.SMSMessageData?.Recipients ?? [];
  const byNumber = new Map(recipients.filter((r) => r.number).map((r) => [r.number!, r]));

  return sent.map((to): SmsRecipientResult => {
    const r = byNumber.get(to);
    // Not in the response: AT says nothing about it, so it may or may not have gone
    if (!r) return { to, status: 'unknown', code: 'NO_PROVIDER_ANSWER', reason: 'The SMS provider did not confirm this message' };
    const known = r.statusCode !== undefined ? AT_STATUS[r.statusCode] : undefined;
    if (known === 'accepted') {
      return { to, status: 'accepted', providerMessageId: r.messageId || undefined, cost: parseAtCost(r.cost) };
    }
    return {
      to,
      status: 'rejected',
      code: known?.code ?? 'PROVIDER_REJECTED',
      reason: known?.reason ?? 'The SMS provider rejected this message',
    };
  });
}

/** Whole-request failures: 4xx means AT refused the request (nothing sent); otherwise we can't tell. */
export function failAll(sent: string[], httpStatus: number | null): SmsRecipientResult[] {
  if (httpStatus === 401) {
    return sent.map((to) => ({ to, status: 'rejected' as const, code: 'PROVIDER_AUTH', reason: 'SMS is not set up correctly. Atom support has been told.' }));
  }
  if (httpStatus !== null && httpStatus >= 400 && httpStatus < 500) {
    return sent.map((to) => ({ to, status: 'rejected' as const, code: 'PROVIDER_REJECTED', reason: 'The SMS provider rejected this message' }));
  }
  return sent.map((to) => ({ to, status: 'unknown' as const, code: 'PROVIDER_UNREACHABLE', reason: 'Could not get an answer from the SMS provider' }));
}

export class AfricasTalkingSmsProvider implements SmsProvider {
  readonly name = 'africastalking';
  private readonly logger = new Logger('AfricasTalkingSms');

  constructor(
    private readonly config: AfricasTalkingConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(req: SmsSendRequest): Promise<SmsRecipientResult[]> {
    const to = [...new Set(req.to)];
    if (!to.length) return [];
    if (!this.config.username || !this.config.apiKey) {
      this.logger.error('AT_USERNAME / AT_API_KEY are not set');
      return failAll(to, 401);
    }
    const size = this.config.chunkSize ?? 500;
    const results: SmsRecipientResult[] = [];
    for (let i = 0; i < to.length; i += size) {
      results.push(...(await this.sendChunk(to.slice(i, i + size), req.text)));
    }
    return results;
  }

  private async sendChunk(to: string[], text: string): Promise<SmsRecipientResult[]> {
    const form = new URLSearchParams({ username: this.config.username, to: to.join(','), message: text, bulkSMSMode: '1' });
    if (this.config.senderId) form.set('from', this.config.senderId);

    let res: Response;
    try {
      res = await this.fetchFn(`${this.config.baseUrl.replace(/\/+$/, '')}/version1/messaging`, {
        method: 'POST',
        headers: { apiKey: this.config.apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 20_000),
      });
    } catch (e) {
      // Timeout or network: the request may have reached AT, so these are "unknown", not failed
      this.logger.error(`Africa's Talking unreachable for ${to.length} number(s): ${(e as Error)?.name ?? 'error'}`);
      return failAll(to, null);
    }

    if (!res.ok) {
      this.logger.error(`Africa's Talking answered HTTP ${res.status} for ${to.length} number(s)`);
      return failAll(to, res.status);
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      this.logger.error("Africa's Talking answered with something that isn't JSON");
      return failAll(to, null);
    }
    const results = parseAtResponse(to, body);
    if (results.some((r) => r.code === 'INSUFFICIENT_BALANCE')) this.logger.error("Africa's Talking balance is empty: top it up");
    return results;
  }
}
