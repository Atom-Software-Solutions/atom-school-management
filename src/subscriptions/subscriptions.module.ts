import { Module } from '@nestjs/common';
import { SchoolAccessService } from '../common/school-access.service';
import { EmailModule } from '../email/email.module';
import { PlatformSubscriptionsController, SchoolSubscriptionController, SchoolUsageController } from './subscriptions.controller';
import { EntitlementsService } from './entitlements.service';
import { SubscriptionsService } from './subscriptions.service';

/** SaaS subscription (school -> platform). Independent of BillingModule (school fees). */
@Module({
  imports: [EmailModule],
  controllers: [SchoolSubscriptionController, SchoolUsageController, PlatformSubscriptionsController],
  providers: [SubscriptionsService, EntitlementsService, SchoolAccessService],
  exports: [SubscriptionsService, EntitlementsService],
})
export class SubscriptionsModule {}
