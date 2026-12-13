import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { BulkCreateGradesDto } from './dto/bulk-create-grades.dto';
import { SaveMarksDto } from './dto/save-marks.dto';
import { CreateGradeDto } from './dto/create-grade.dto';
import { UpdateGradeDto } from './dto/update-grade.dto';
import { ResultsService } from './results.service';

@Controller('schools/:schoolId/grades')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN', 'TEACHER')
export class GradesController {
  constructor(private readonly resultsService: ResultsService) {}

  @Post()
  create(
    @Param('schoolId') schoolId: string,
    @Body() dto: CreateGradeDto,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.resultsService.createGrade(schoolId, req.user.id, dto);
  }

  /** Enter or correct an assessment's marks: create, update, or clear (score null) */
  @Post('marks')
  saveMarks(
    @Param('schoolId') schoolId: string,
    @Body() dto: SaveMarksDto,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.resultsService.saveMarks(schoolId, req.user.id, dto);
  }

  @Post('bulk')
  bulkCreate(
    @Param('schoolId') schoolId: string,
    @Body() dto: BulkCreateGradesDto,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.resultsService.bulkCreateGrades(schoolId, req.user.id, dto);
  }

  @Get('results-by-identity')
  async getStudentResultsByIdentity(
    @Param('schoolId') schoolId: string,
    @Query('identity') identity: string,
    @Query('yearId') yearId: string,
    @Query('termId') termId: string,
    @Req() req: any,
  ) {
    return this.resultsService.getStudentResultsByIdentity(
      schoolId,
      req.user.id,
      yearId,
      termId,
      identity,
    );
  }

  @Get(':id')
  get(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.resultsService.getGrade(id, req.user.id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateGradeDto,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.resultsService.updateGrade(id, req.user.id, dto);
  }

  @Delete(':id')
  delete(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.resultsService.deleteGrade(id, req.user.id);
  }

  @Get()
  async listGrades(
    @Param('schoolId') schoolId: string,
    @Query('assessmentId') assessmentId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.resultsService.listGradesForAssessment(
      schoolId,
      req.user.id,
      assessmentId,
    );
  }
}
