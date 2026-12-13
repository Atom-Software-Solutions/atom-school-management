import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { ClassroomsService } from './classrooms.service';
import { CreateStreamDto, SetClassTeacherDto, UpdateClassroomDefinitionDto } from './dto/update-classroom-definition.dto';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';

@Controller('classroom-definitions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN')
export class ClassroomDefinitionsUpdateController {
  constructor(private readonly classroomsService: ClassroomsService) { }

  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  @Get(':id')
  getOne(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    const adminUserId = req.user.id;
    return this.classroomsService.getDefinitionById(id, adminUserId);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateClassroomDefinitionDto,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    const adminUserId = req.user.id;
    return this.classroomsService.updateDefinitionById(id, adminUserId, {
      name: dto.name,
      // Only change the level when it's sent ("" clears it)
      level: dto.level === undefined ? undefined : dto.level || null,
      isArchived: dto.isArchived,
      ordinal: dto.ordinal,
      streamName: dto.streamName,
    });
  }

  /** Who manages the class: a teacher (or School Admin) at the school, or null to clear. */
  @Patch(':id/class-teacher')
  setClassTeacher(@Param('id') id: string, @Body() dto: SetClassTeacherDto, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.classroomsService.setClassTeacher(id, req.user.id, dto.teacherId ?? null);
  }

  /** Split a class into streams: S1 + "East" -> "S1 East". */
  @Post(':id/streams')
  addStream(@Param('id') id: string, @Body() dto: CreateStreamDto, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.classroomsService.createStream(id, req.user.id, dto.streamName);
  }

  @Delete(':id')
  delete(@Param('id') id: string, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    const adminUserId = req.user.id;
    return this.classroomsService.deleteDefinitionById(id, adminUserId);
  }
}
