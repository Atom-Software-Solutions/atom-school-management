import { Logger, Module } from '@nestjs/common';
import { AfricasTalkingSmsProvider } from './africastalking-sms.provider';
import { LogSmsProvider } from './log-sms.provider';
import { SMS_PROVIDER, SmsProvider } from './sms-provider.interface';
import { smsSettings } from './sms.config';
import { SmsSendService } from './sms-send.service';
import { SmsWebhookController } from './sms-webhook.controller';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';

/** One SmsProvider under SMS_PROVIDER (chosen by smsSettings()) and SmsSendService, which pays for sends with credits. */
@Module({
  imports: [SubscriptionsModule],
  controllers: [SmsWebhookController],
  providers: [
    SmsSendService,
    {
      provide: SMS_PROVIDER,
      useFactory: (): SmsProvider => {
        const settings = smsSettings(process.env);
        new Logger('SmsModule').log(`SMS: ${settings.note}`);
        return settings.provider === 'africastalking' ? new AfricasTalkingSmsProvider(settings.africastalking) : new LogSmsProvider();
      },
    },
  ],
  exports: [SMS_PROVIDER, SmsSendService],
})
export class SmsModule {}
