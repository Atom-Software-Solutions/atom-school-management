import { Module } from '@nestjs/common';
import { SchoolAccessService } from '../common/school-access.service';
import { EmailModule } from '../email/email.module';
import { PlatformSubscriptionsController, SchoolSubscriptionController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

/** SaaS subscription (school -> platform). Independent of BillingModule (school fees). */
@Module({
  imports: [EmailModule],
  controllers: [SchoolSubscriptionController, PlatformSubscriptionsController],
  providers: [SubscriptionsService, SchoolAccessService],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
