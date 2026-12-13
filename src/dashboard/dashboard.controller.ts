import { Controller, Get, Param, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { SchoolAccessService } from '../common/school-access.service';
import { DashboardService } from './dashboard.service';

const opt = (v?: string) => (v && v.trim() ? v.trim() : undefined);

@Controller('dashboard')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN')
export class DashboardController {
    constructor(
        private readonly dashboardService: DashboardService,
        // Plain school check: the dashboard stays available when billing is switched off
        private readonly access: SchoolAccessService,
    ) { }

    @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
    @Get('school/:schoolId/summary')
    async summary(@Param('schoolId') schoolId: string, @Query('yearId') yearId: string, @Query('termId') termId: string, @Request() req) {
        await this.access.assertCanRead(schoolId, req.user);
        return this.dashboardService.getSummary(schoolId, opt(yearId), opt(termId));
    }

    @Roles('SCHOOL_ADMIN', 'BURSAR')
    @Get('school/:schoolId/finance')
    async finance(@Param('schoolId') schoolId: string, @Query('yearId') yearId: string, @Query('termId') termId: string, @Request() req) {
        await this.access.assertCanRead(schoolId, req.user);
        return this.dashboardService.getFinanceCharts(schoolId, opt(yearId), opt(termId));
    }

    @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
    @Get('school/:schoolId/students')
    async students(@Param('schoolId') schoolId: string, @Query('yearId') yearId: string, @Query('termId') termId: string, @Request() req) {
        await this.access.assertCanRead(schoolId, req.user);
        return this.dashboardService.getStudentCharts(schoolId, opt(yearId), opt(termId));
    }
}
