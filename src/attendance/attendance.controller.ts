import { BadRequestException, Body, Controller, Get, Param, Put, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { SchoolAccessService } from '../common/school-access.service';
import { AttendanceService } from './attendance.service';
import { SaveRegisterDto } from './dto/save-register.dto';
import { AttendanceEnabledGuard } from './attendance-enabled.guard';

const opt = (v?: string) => (v && v.trim() ? v.trim() : undefined);
const need = (v: string | undefined, name: string) => {
  if (!opt(v)) throw new BadRequestException(`${name} is required`);
  return v!.trim();
};

/** Daily class registers. Any teacher or admin of the school can take or correct one. */
@Controller('schools/:schoolId/attendance')
@UseGuards(JwtAuthGuard, RolesGuard, AttendanceEnabledGuard)
@Roles('SCHOOL_ADMIN', 'TEACHER')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly access: SchoolAccessService,
  ) {}

  @Get('register')
  async getRegister(@Param('schoolId') schoolId: string, @Query('classId') classId: string, @Query('date') date: string, @Request() req) {
    await this.access.assertCanRead(schoolId, req.user);
    return this.attendance.getRegister(schoolId, need(classId, 'classId'), need(date, 'date'), req.user);
  }

  @Put('register')
  async saveRegister(@Param('schoolId') schoolId: string, @Body() body: SaveRegisterDto, @Request() req) {
    await this.access.assertCanWrite(schoolId, req.user);
    return this.attendance.saveRegister(schoolId, body, req.user);
  }

  @Get('summary')
  async summary(
    @Param('schoolId') schoolId: string,
    @Query('yearId') yearId: string,
    @Query('classId') classId: string,
    @Query('termId') termId: string,
    @Request() req,
  ) {
    await this.access.assertCanRead(schoolId, req.user);
    return this.attendance.classSummary(schoolId, need(yearId, 'yearId'), need(classId, 'classId'), opt(termId));
  }

  @Get('students/:studentId')
  async student(
    @Param('schoolId') schoolId: string,
    @Param('studentId') studentId: string,
    @Query('yearId') yearId: string,
    @Query('termId') termId: string,
    @Request() req,
  ) {
    await this.access.assertCanRead(schoolId, req.user);
    return this.attendance.studentHistory(schoolId, studentId, need(yearId, 'yearId'), opt(termId));
  }

  @Get('overview')
  async overview(@Param('schoolId') schoolId: string, @Query('date') date: string, @Request() req) {
    await this.access.assertCanRead(schoolId, req.user);
    return this.attendance.overview(schoolId, opt(date));
  }
}
