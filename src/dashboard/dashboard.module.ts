import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { SchoolAccessService } from '../common/school-access.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
    // BillingReportsService (fee figures on the dashboard); access uses the plain school check
    imports: [BillingModule],
    controllers: [DashboardController],
    providers: [DashboardService, SchoolAccessService],
})
export class DashboardModule { }
