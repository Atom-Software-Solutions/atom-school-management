import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { LegalModule } from '../legal/legal.module';
import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { SmsModule } from '../sms/sms.module';
import { SupportModule } from '../support/support.module';
import { AccountLifecycleController, JobsController } from './account-lifecycle.controller';
import { AccountLifecycleService } from './account-lifecycle.service';

@Module({
  imports: [EmailModule, SupportModule, LegalModule, SubscriptionsModule, SmsModule],
  controllers: [AccountLifecycleController, JobsController],
  providers: [AccountLifecycleService],
  exports: [AccountLifecycleService],
})
export class AccountLifecycleModule {}
