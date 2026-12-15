import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { AcademicsService } from './academics.service';
import { CreateAcademicYearDto } from './dto/create-academic-year.dto';
import { UpdateYearStatusDto } from './dto/update-year-status.dto';
import { UpdateYearTermDto } from './dto/update-year-term.dto';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN')
export class YearsController {
  constructor(private readonly academics: AcademicsService) {}

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get('schools/:schoolId/years')
  list(
    @Param('schoolId') schoolId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    return this.academics.listYears(schoolId, adminUserId);
  }

  @Post('schools/:schoolId/years')
  create(
    @Param('schoolId') schoolId: string,
    @Body() dto: CreateAcademicYearDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    return this.academics.createYear(schoolId, adminUserId, {
      name: dto.name,
      terms: dto.terms?.map((t) => ({ termId: t.termId, startDate: new Date(t.startDate), endDate: new Date(t.endDate) })),
      startDate: dto.startDate ? new Date(dto.startDate) : undefined,
      endDate: dto.endDate ? new Date(dto.endDate) : undefined,
      termTemplateId: dto.termTemplateId,
    });
  }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get('years/:yearId')
  get(@Param('yearId') yearId: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    return this.academics.getYear(yearId, adminUserId);
  }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get('years/:yearId/terms')
  listTerms(
    @Param('yearId') yearId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    return this.academics.listTerms(yearId, adminUserId);
  }

  @Patch('years/:yearId/terms/:termId')
  updateTerm(
    @Param('yearId') yearId: string,
    @Param('termId') termId: string,
    @Body() dto: UpdateYearTermDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    return this.academics.updateYearTerm(yearId, termId, adminUserId, {
      startDate: new Date(dto.startDate),
      endDate: new Date(dto.endDate),
    });
  }

  @Patch('years/:yearId/status')
  updateStatus(
    @Param('yearId') yearId: string,
    @Body() dto: UpdateYearStatusDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    return this.academics.updateYearStatus(yearId, adminUserId, dto.status);
  }
}
