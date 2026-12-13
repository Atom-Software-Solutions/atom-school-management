import { LEAVE_REASONS, type LeaveReason } from './student-standing';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UnprocessableEntityException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response as ExpressResponse } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { CreateStudentDto } from './dto/create-student.dto';
import { UpdateStudentDto } from './dto/update-student.dto';
import { StudentsService } from './students.service';
import { cloudinaryConfig, imageUrlProblem } from '../uploads/cloudinary.logic';

// File validation constants
const MAX_FILE_SIZE = parseInt(process.env.MAX_IMPORT_FILE_SIZE || '5242880'); // 5MB default
const ALLOWED_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
];
const ALLOWED_EXTENSIONS = ['.xlsx'];

// File validation helper
interface FileValidationError {
  valid: boolean;
  error?: string;
}

function validateFileSize(buffer: Buffer | undefined): FileValidationError {
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: 'No file uploaded' };
  }
  if (buffer.length > MAX_FILE_SIZE) {
    const maxSizeMB = Math.round(MAX_FILE_SIZE / 1024 / 1024);
    return {
      valid: false,
      error: `File size exceeds maximum of ${maxSizeMB}MB`,
    };
  }
  return { valid: true };
}

function validateFileType(
  mimeType: string | undefined,
  originalName: string | undefined,
): FileValidationError {
  if (!originalName) {
    return { valid: false, error: 'File name is required' };
  }
  const extension = originalName
    .toLowerCase()
    .substring(originalName.lastIndexOf('.'));
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return {
      valid: false,
      error: `Invalid file extension. Only .xlsx files are allowed`,
    };
  }
  if (mimeType && !ALLOWED_MIME_TYPES.includes(mimeType)) {
    return { valid: false, error: `Invalid file type. Must be Excel (.xlsx)` };
  }
  return { valid: true };
}

// Parse DD-MM-YYYY date format
function parseDateDDMMYYYY(dateStr: string): Date | null {
  const match = dateStr.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, day, month, year] = match;
  const d = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
  if (isNaN(d.getTime())) return null;
  // Validate that input matches parsed date (prevent invalid dates like 31-02-2020)
  if (
    d.getDate() !== parseInt(day) ||
    d.getMonth() !== parseInt(month) - 1 ||
    d.getFullYear() !== parseInt(year)
  ) {
    return null;
  }
  return d;
}

/** Refuses image URLs that aren't this school's own upload (see uploads/cloudinary.logic). */
function assertSchoolImage(url: string | null | undefined, schoolId: string | undefined) {
  const problem = imageUrlProblem(url, schoolId ?? '', cloudinaryConfig(process.env));
  if (problem) throw new BadRequestException(problem);
}

@Controller('students')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN')
export class StudentsController {
  constructor(private readonly studentsService: StudentsService) { }

  private resolveTenantSchoolId(
    req: AuthenticatedRequest,
    providedSchoolId?: string,
  ): string {
    const tenantSchoolId = req.user?.school_id as string | undefined;
    if (!tenantSchoolId) {
      throw new BadRequestException('Missing tenant school context');
    }
    if (providedSchoolId && providedSchoolId !== tenantSchoolId) {
      throw new BadRequestException(
        'schoolId does not match authenticated tenant',
      );
    }
    return tenantSchoolId;
  }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get()
  list(
    @Query('schoolId') schoolId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    if (!schoolId || typeof schoolId !== 'string' || schoolId.trim() === '') {
      throw new BadRequestException(
        'Missing required query parameter: schoolId',
      );
    }
    return this.studentsService.listBySchool(schoolId, adminUserId);
  }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  /** Every student with where they stand now: in a class / not enrolled yet / completed / left */
  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get('directory')
  directory(@Query('schoolId') schoolId: string, @Request() req: AuthenticatedRequest) {
    return this.studentsService.directory(this.resolveTenantSchoolId(req, schoolId), req.user?.id as string);
  }

  /** The student left the school (transfer, drop-out, expulsion) */
  @Post(':id/leave')
  markAsLeft(
    @Param('id') id: string,
    @Query('schoolId') schoolId: string,
    @Body() body: { date?: string; reason?: string; note?: string },
    @Request() req: AuthenticatedRequest,
  ) {
    if (!body?.reason || !(LEAVE_REASONS as readonly string[]).includes(body.reason)) {
      throw new BadRequestException(`Choose a reason: ${LEAVE_REASONS.join(', ')}`);
    }
    if (!body.date) throw new BadRequestException('Choose the date they left');
    return this.studentsService.markAsLeft(id, req.user?.id as string, this.resolveTenantSchoolId(req, schoolId), {
      date: new Date(body.date),
      reason: body.reason as LeaveReason,
      note: body.note,
    });
  }

  @Get('new')
  listNew(
    @Query('schoolId') schoolId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    if (!schoolId || typeof schoolId !== 'string' || schoolId.trim() === '') {
      throw new BadRequestException(
        'Missing required query parameter: schoolId',
      );
    }
    return this.studentsService.listUnenrolledStudents(schoolId, adminUserId);
  }

  @Post()
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      stopAtFirstError: false,
    }),
  )
  create(
    @Query('schoolId') schoolId: string,
    @Body() body: CreateStudentDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    if (!schoolId || schoolId.trim() === '') {
      throw new BadRequestException(
        'Missing required query parameter: schoolId',
      );
    }
    const firstName = (body?.firstName ?? '').toString().trim();
    const lastName = (body?.lastName ?? '').toString().trim();
    const email = body?.email?.toString().trim() || undefined;
    const phone = body?.phone?.toString().trim() || undefined;
    if (!firstName) {
      throw new BadRequestException('Missing required field: firstName');
    }
    if (!lastName) {
      throw new BadRequestException('Missing required field: lastName');
    }
    if (email !== undefined && email !== '') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new BadRequestException('email is invalid');
      }
    }
    if (phone !== undefined && phone !== '') {
      if (!/^\+?\d{10,}$/.test(phone)) {
        throw new BadRequestException(
          'phone must be at least 10 digits, optionally prefixed with +',
        );
      }
    }

    const gender = body?.gender?.toString().trim() || undefined;
    const status = undefined; // imported/created students default to active via service
    const religion = body?.religion?.toString().trim() || undefined;
    const address = body?.address?.toString().trim() || undefined;
    const avatarUrl = body?.avatarUrl?.toString().trim() || undefined;

    const dateOfBirthRaw = body?.dateOfBirth?.toString().trim();
    if (!dateOfBirthRaw) {
      throw new BadRequestException('Missing required field: dateOfBirth');
    }
    const dateOfBirth = parseDateDDMMYYYY(dateOfBirthRaw);
    if (!dateOfBirth) {
      throw new BadRequestException('dateOfBirth must be in DD-MM-YYYY format');
    }

    assertSchoolImage(avatarUrl, schoolId);
    return this.studentsService.create(schoolId, adminUserId, {
      firstName,
      lastName,
      email,
      phone,
      gender,
      status,
      dateOfBirth,
      religion,
      address,
      avatarUrl,
    });
  }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get(':id')
  getOne(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    return this.studentsService.getOne(id, adminUserId);
  }

  @Patch(':id')
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      stopAtFirstError: false,
    }),
  )
  update(
    @Param('id') id: string,
    @Body() body: UpdateStudentDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    if (body?.phone !== undefined && body.phone !== null) {
      const phone = body.phone.toString().trim();
      if (phone !== '' && !/^\+?\d{10,}$/.test(phone)) {
        throw new BadRequestException(
          'phone must be at least 10 digits, optionally prefixed with +',
        );
      }
    }
    if (body?.email !== undefined && body.email !== null) {
      const email = body.email.toString().trim();
      if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new BadRequestException('email is invalid');
      }
    }
    if (body?.dateOfBirth !== undefined && body.dateOfBirth !== null) {
      const raw = body.dateOfBirth?.toString().trim();
      if (raw && raw !== '') {
        const d = parseDateDDMMYYYY(raw);
        if (!d) {
          throw new BadRequestException(
            'dateOfBirth must be in DD-MM-YYYY format',
          );
        }
      }
    }
    if (body?.avatarUrl !== undefined) {
      assertSchoolImage(body.avatarUrl, req.user?.school_id as string | undefined);
    }
    return this.studentsService.update(id, adminUserId, body);
  }

  @Patch(':id/identifiers')
  updateIdentifiers(
    @Param('id') id: string,
    @Body() body: { studentNo?: string; regNo?: string },
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    const studentNo = body?.studentNo?.toString().trim();
    const regNo = body?.regNo?.toString().trim();
    if (!studentNo && !regNo) {
      throw new BadRequestException('Provide studentNo and/or regNo');
    }
    return this.studentsService.updateIdentifiers(id, adminUserId, {
      studentNo,
      regNo,
    });
  }

  @Delete(':id')
  remove(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    return this.studentsService.remove(id, adminUserId);
  }

  @Roles('SCHOOL_ADMIN', 'BURSAR')
  @Get(':id/invoices')
  listInvoices(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    return this.studentsService.listInvoices(id, adminUserId);
  }

  @Roles('SCHOOL_ADMIN', 'BURSAR')
  @Get(':id/payments')
  listPayments(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    return this.studentsService.listPayments(id, adminUserId);
  }

  @Get('import/template')
  downloadTemplate(@Res() res: ExpressResponse) {
    const buffer = this.studentsService.generateImportTemplate();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="students_template.xlsx"',
    );
    return res.send(buffer);
  }

  @Post('import/validate')
  @UseInterceptors(FileInterceptor('file'))
  validateImport(
    @Query('schoolId') schoolId: string,
    @UploadedFile() file: any,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    if (!schoolId || schoolId.trim() === '') {
      throw new BadRequestException(
        'Missing required query parameter: schoolId',
      );
    }
    // Validate file size
    const sizeValidation = validateFileSize(file?.buffer);
    if (!sizeValidation.valid) {
      throw new UnprocessableEntityException({
        valid: false,
        errors: [sizeValidation.error],
        total: 0,
      });
    }

    // Validate file type (expecting spreadsheet upload)
    const typeValidation = validateFileType(file?.mimetype, file?.originalname);
    if (!typeValidation.valid) {
      throw new UnprocessableEntityException({
        valid: false,
        errors: [typeValidation.error],
        total: 0,
      });
    }

    const buffer = file?.buffer || Buffer.alloc(0);
    return this.studentsService
      .validateImportFile(schoolId, adminUserId, buffer)
      .then(async (result) => {
        // If validation failed, return 422
        if (!result.valid) {
          throw new UnprocessableEntityException({
            message: 'There were validation errors with your request.',
            errors: result.errors,
          });
        }
        // Only import when validation fully passed
        const importResult = await this.studentsService.importStudents(
          schoolId,
          adminUserId,
          buffer,
        );
        return { ...result, ...importResult };
      });
  }

  @Post(':id/promote')
  async promote(
    @Param('id') id: string,
    @Query('schoolId') schoolId: string,
    @Body()
    body: {
      fromEnrollmentId?: string;
      toYearId?: string;
      toDefinitionId?: string;
      actionDate?: string;
      narration?: string;
    },
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    const tenantSchoolId = this.resolveTenantSchoolId(req, schoolId);
    if (!body?.fromEnrollmentId || !body?.toYearId || !body?.toDefinitionId)
      throw new BadRequestException(
        'Missing fromEnrollmentId/toYearId/toDefinitionId',
      );
    // Move ordinal check to service layer
    return this.studentsService.promoteStudentWithOrdinalCheck(
      id,
      adminUserId,
      tenantSchoolId,
      {
        fromEnrollmentId: body.fromEnrollmentId,
        toYearId: body.toYearId,
        toDefinitionId: body.toDefinitionId,
        actionDate: body.actionDate ? new Date(body.actionDate) : undefined,
        narration: body.narration,
      },
    );
  }

  /** The student finishes their level (last class of O-Level / A-Level) and isn't in a class after */
  @Post(':id/complete')
  complete(
    @Param('id') id: string,
    @Query('schoolId') schoolId: string,
    @Body() body: { fromEnrollmentId?: string; actionDate?: string },
    @Request() req: AuthenticatedRequest,
  ) {
    if (!body?.fromEnrollmentId) throw new BadRequestException('Missing fromEnrollmentId');
    return this.studentsService.completeStudent(id, req.user?.id as string, this.resolveTenantSchoolId(req, schoolId), {
      fromEnrollmentId: body.fromEnrollmentId,
      actionDate: body.actionDate ? new Date(body.actionDate) : undefined,
    });
  }

  @Post(':id/retain')
  retain(
    @Param('id') id: string,
    @Query('schoolId') schoolId: string,
    @Body()
    body: {
      fromEnrollmentId?: string;
      toYearId?: string;
      toDefinitionId?: string;
      actionDate?: string;
      narration?: string;
      reason?: string;
    },
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    const tenantSchoolId = this.resolveTenantSchoolId(req, schoolId);
    if (!body?.fromEnrollmentId || !body?.toYearId || !body?.toDefinitionId)
      throw new BadRequestException(
        'Missing fromEnrollmentId/toYearId/toDefinitionId',
      );
    return this.studentsService.retainStudent(id, adminUserId, tenantSchoolId, {
      fromEnrollmentId: body.fromEnrollmentId,
      toYearId: body.toYearId,
      toDefinitionId: body.toDefinitionId,
      actionDate: body.actionDate ? new Date(body.actionDate) : undefined,
      narration: body.narration,
      reason: body.reason,
    });
  }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get(':id/enrollments/history')
  history(
    @Param('id') id: string,
    @Query('schoolId') schoolId: string,
    @Query('yearId') yearId: string,
    @Query('includeInactive') includeInactive: string,
    @Request() req: AuthenticatedRequest,
  ) {
    const adminUserId = req.user?.id as string;
    const tenantSchoolId = this.resolveTenantSchoolId(req, schoolId);
    const includeInactiveBool = includeInactive === 'true';
    return this.studentsService.getEnrollmentHistory(
      id,
      adminUserId,
      tenantSchoolId,
      {
        yearId: yearId || undefined,
        includeInactive: includeInactiveBool,
      },
    );
  }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get('enrolled/by-classroom')
  getEnrolledStudentsByClassroom(
    @Query('schoolId') schoolId: string,
    @Query('academicYearId') academicYearId: string,
    @Request() req: AuthenticatedRequest,
    @Query('classroomDefinitionId') classroomDefinitionId: string,
  ) {
    const adminUserId = req.user?.id as string;
    const tenantSchoolId = this.resolveTenantSchoolId(req, schoolId);
    if (!classroomDefinitionId || classroomDefinitionId.trim() === '') {
      throw new BadRequestException('Missing required query parameter: classroomDefinitionId');
    }
    if (!academicYearId || academicYearId.trim() === '') {
      throw new BadRequestException(
        'Missing required query parameter: academicYearId',
      );
    }
    return this.studentsService.getEnrolledStudentsByClassroom(
      tenantSchoolId,
      academicYearId,
      adminUserId,
      classroomDefinitionId.trim(),
    );
  }

  /** The student's class moves (promote / repeat / complete), newest first, with who made them */
  @Get(':id/placement-history')
  placementHistory(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    return this.studentsService.placementHistory(id, req.user?.id as string);
  }

  @Get('identity/:identity')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR', 'SUPER_ADMIN')
  async getByIdentity(
    @Param('identity') identity: string,
    @Query('schoolId') schoolId: string,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    if (!schoolId || typeof schoolId !== 'string' || schoolId.trim() === '') {
      throw new BadRequestException(
        'Missing required query parameter: schoolId',
      );
    }
    // Pass schoolId and user info to service for permission check
    return this.studentsService.getByIdentity(identity, schoolId, req.user);
  }
}
