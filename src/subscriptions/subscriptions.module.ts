import { Module } from '@nestjs/common';
import { SchoolAccessService } from '../common/school-access.service';
import { PlatformSubscriptionsController, SchoolSubscriptionController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

/** SaaS subscription (school -> platform). Independent of BillingModule (school fees). */
@Module({
  controllers: [SchoolSubscriptionController, PlatformSubscriptionsController],
  providers: [SubscriptionsService, SchoolAccessService],
  exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
