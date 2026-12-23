import { Logger } from '@nestjs/common';
import { SmsProvider, SmsRecipientResult, SmsSendRequest } from './sms-provider.interface';

/** Sends nothing: logs how many messages would go out. The default outside production. */
export class LogSmsProvider implements SmsProvider {
  readonly name = 'log';
  private readonly logger = new Logger('SMS (log only)');
  private seq = 0;

  send(req: SmsSendRequest): Promise<SmsRecipientResult[]> {
    const to = [...new Set(req.to)];
    // Numbers are masked so real parents' phones don't end up in logs
    this.logger.log(`Would send ${req.text.length} characters to ${to.length} number(s): ${to.map(mask).join(', ')}`);
    return Promise.resolve(to.map((n) => ({ to: n, status: 'accepted' as const, providerMessageId: `log-${Date.now()}-${++this.seq}` })));
  }
}

export function mask(phone: string): string {
  return phone.length > 7 ? `${phone.slice(0, 7)}***${phone.slice(-2)}` : '***';
}
