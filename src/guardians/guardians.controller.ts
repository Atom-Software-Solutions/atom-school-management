import { BadRequestException, HttpException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { AddGuardianToStudentDto, CreateGuardianDto, UpdateGuardianDto } from './dto/guardian.dto';
import { GuardiansService } from './guardians.service';
import { parseDirectoryQuery } from './guardian-directory.logic';

@Controller('guardians')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN')
export class GuardiansController {
  constructor(private readonly guardiansService: GuardiansService) {}

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get()
  async listAll(@Query('schoolId') schoolId: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    if (!schoolId || typeof schoolId !== 'string' || schoolId.trim() === '') {
      throw new BadRequestException('Missing required query parameter: schoolId');
    }
    try {
      return await this.guardiansService.listAll(schoolId, adminUserId);
    } catch (err) {
      if (err instanceof HttpException) throw err; // keep the real reason (not found, no access, invalid input)
      console.error('List Guardians Error:', err);
      throw new BadRequestException('Failed to fetch guardians.');
    }
  }

  /** One page of guardians for the Guardians page: ?page&pageSize&search&classId&studentId&contact=no_email|no_sms&sort=desc */
  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get('directory')
  async directory(@Query() query: Record<string, string | undefined>, @Request() req: AuthenticatedRequest) {
    const schoolId = query.schoolId?.trim();
    if (!schoolId) throw new BadRequestException('Missing required query parameter: schoolId');
    return this.guardiansService.directory(schoolId, req.user?.id as string, parseDirectoryQuery(query));
  }

  /** Students no message can reach: ?schoolId&classId */
  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get('coverage')
  async coverage(@Query('schoolId') schoolId: string, @Query('classId') classId: string | undefined, @Request() req: AuthenticatedRequest) {
    if (!schoolId?.trim()) throw new BadRequestException('Missing required query parameter: schoolId');
    return this.guardiansService.coverage(schoolId.trim(), req.user?.id as string, classId?.trim() || undefined);
  }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get(':id')
  async getOne(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    try {
      return await this.guardiansService.getOne(id, adminUserId);
    } catch (err) {
      if (err instanceof HttpException) throw err; // keep the real reason (not found, no access, invalid input)
      console.error('Get Guardian Error:', err);
      throw new BadRequestException('Failed to fetch guardian.');
    }
  }

  @Post()
  async create(@Body() body: CreateGuardianDto, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    try {
      return await this.guardiansService.create(body, adminUserId);
    } catch (err) {
      if (err instanceof HttpException) throw err; // keep the real reason (not found, no access, invalid input)
      console.error('Create Guardian Error:', err);
      throw new BadRequestException('Failed to create guardian. Please check your input and try again.');
    }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: UpdateGuardianDto, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    try {
      return await this.guardiansService.update(id, body, adminUserId);
    } catch (err) {
      if (err instanceof HttpException) throw err; // keep the real reason (not found, no access, invalid input)
      console.error('Update Guardian Error:', err);
      throw new BadRequestException('Failed to update guardian. Please check your input and try again.');
    }
  }

  @Delete(':id')
  async delete(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    try {
      return await this.guardiansService.delete(id, adminUserId);
    } catch (err) {
      if (err instanceof HttpException) throw err; // keep the real reason (not found, no access, invalid input)
      console.error('Delete Guardian Error:', err);
      throw new BadRequestException('Failed to delete guardian.');
    }
  }

  @Post(':id/guardians')
  async addGuardian(@Param('id') id: string, @Body() body: AddGuardianToStudentDto, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    try {
      return await this.guardiansService.addGuardianToStudent(id, adminUserId, body);
    } catch (err) {
      if (err instanceof HttpException) throw err; // keep the real reason (not found, no access, invalid input)
      console.error('Add Guardian To Student Error:', err);
      throw new BadRequestException('Failed to add guardian to student. Please check your input and try again.');
    }
  }

  /** Unlink a guardian from one student (they stay on their other children's records). */
  @Delete(':studentId/guardians/:guardianId')
  async removeFromStudent(@Param('studentId') studentId: string, @Param('guardianId') guardianId: string, @Request() req: AuthenticatedRequest) {
    return this.guardiansService.removeFromStudent(studentId, guardianId, req.user?.id as string);
  }

  /** Change how a guardian is related to this student */
  @Patch(':studentId/guardians/:guardianId/relation')
  updateRelation(
    @Param('studentId') studentId: string,
    @Param('guardianId') guardianId: string,
    @Body() body: { relation?: string },
    @Request() req: AuthenticatedRequest,
  ) {
    return this.guardiansService.updateRelation(studentId, guardianId, String(body?.relation ?? ''), req.user?.id as string);
  }

  @Patch(':studentId/guardians/:guardianId/set-primary')
  async setPrimaryGuardian(@Param('studentId') studentId: string, @Param('guardianId') guardianId: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    try {
      return await this.guardiansService.setPrimaryGuardian(studentId, guardianId, adminUserId);
    } catch (err) {
      if (err instanceof HttpException) throw err; // keep the real reason (not found, no access, invalid input)
      console.error('Set Primary Guardian Error:', err);
      throw new BadRequestException('Failed to set primary guardian.');
    }
  }
}
