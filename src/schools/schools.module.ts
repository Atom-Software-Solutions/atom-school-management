import { LegalModule } from '../legal/legal.module';
import { Module } from '@nestjs/common';
import { SchoolsService } from './schools.service';
import { SchoolsController } from './schools.controller';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AccountLifecycleModule } from '../account-lifecycle/account-lifecycle.module';

@Module({
  imports: [LegalModule, SubscriptionsModule, AccountLifecycleModule],
  controllers: [SchoolsController],
  providers: [SchoolsService, JwtAuthGuard, RolesGuard],
  exports: [SchoolsService],
})
export class SchoolsModule {}
