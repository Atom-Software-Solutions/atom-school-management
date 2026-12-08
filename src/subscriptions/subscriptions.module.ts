import { Module } from '@nestjs/common';
import { SchoolAccessService } from '../common/school-access.service';
import { EmailModule } from '../email/email.module';
import { PlatformSubscriptionsController, SchoolSubscriptionController, SchoolUsageController } from './subscriptions.controller';
import { CreditsService } from './credits.service';
import { EntitlementsService } from './entitlements.service';
import { SubscriptionsService } from './subscriptions.service';
import { UsageWarningsService } from './usage-warnings.service';

/** SaaS subscription (school -> platform). Independent of BillingModule (school fees). */
@Module({
  imports: [EmailModule],
  controllers: [SchoolSubscriptionController, SchoolUsageController, PlatformSubscriptionsController],
  providers: [SubscriptionsService, EntitlementsService, CreditsService, UsageWarningsService, SchoolAccessService],
  exports: [SubscriptionsService, EntitlementsService, CreditsService, UsageWarningsService],
})
export class SubscriptionsModule {}
