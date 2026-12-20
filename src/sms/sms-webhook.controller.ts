import { Body, Controller, HttpCode, Logger, NotFoundException, Param, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { parseAtDeliveryReport } from './delivery-report.logic';
import { SmsSendService } from './sms-send.service';

/** True when `given` is the configured SMS_WEBHOOK_SECRET (16+ characters; unset = webhook off). */
export function webhookSecretOk(given: string | undefined, secret = process.env.SMS_WEBHOOK_SECRET): boolean {
  if (!secret || secret.length < 16 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Delivery reports from the SMS provider. Public (no login): the secret in the path is the
 * check, set as the callback URL in the provider's dashboard:
 *   https://<api>/api/webhooks/sms/africastalking/<SMS_WEBHOOK_SECRET>
 * Answers 200 quickly for any report it understands or can ignore; a wrong secret or provider is 404.
 */
@Controller('webhooks/sms')
export class SmsWebhookController {
  private readonly logger = new Logger(SmsWebhookController.name);

  constructor(private readonly sms: SmsSendService) {}

  @SkipThrottle() // a big send brings many reports at once from the same provider IPs
  @Post(':provider/:secret')
  @HttpCode(200)
  async deliveryReport(@Param('provider') provider: string, @Param('secret') secret: string, @Body() body: unknown) {
    if (!webhookSecretOk(secret) || provider !== 'africastalking') throw new NotFoundException();
    const report = parseAtDeliveryReport(body);
    if (!report) {
      this.logger.warn('Ignored an SMS callback that is not a delivery report');
      return { ok: true };
    }
    // A database error throws (500), so the provider can retry the report
    const { updated } = await this.sms.applyDeliveryReport(provider, report);
    return { ok: true, updated };
  }
}
