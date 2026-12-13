import { Module } from '@nestjs/common';
import { SchoolAccessService } from '../common/school-access.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
    controllers: [DashboardController],
    providers: [DashboardService, SchoolAccessService],
})
export class DashboardModule { }
