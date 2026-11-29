import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Request,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ResetUserPasswordDto } from './dto/reset-user-password.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import { TenantId } from '../common/decorators/tenant-id.decorator';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';

const ADMIN_ROLES = ['SUPER_ADMIN', 'SCHOOL_ADMIN'];

/** Non-admins may only read or edit their own user record. */
function assertAdminOrSelf(req: AuthenticatedRequest, id: string) {
  if (!req.user) throw new ForbiddenException('Authentication required');
  if (!ADMIN_ROLES.includes(req.user.role) && req.user.id !== id) {
    throw new ForbiddenException('Insufficient permissions');
  }
}

@Controller('users')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...ADMIN_ROLES)
export class UsersController {
  constructor(private readonly usersService: UsersService) { }

  @Post()
  create(
    @Body() createUserDto: CreateUserDto,
    @TenantId() tenantId: string | null | undefined,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.usersService.create(
      createUserDto,
      tenantId,
      req.user.id,
      req.user.role,
    );
  }

  @Get()
  findAll(@TenantId() tenantId: string | null | undefined) {
    return this.usersService.findAll(tenantId);
  }

  @Get(':id')
  @Roles('SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'BURSAR', 'PARENT', 'STUDENT')
  findOne(
    @Param('id') id: string,
    @TenantId() tenantId: string | null | undefined,
    @Request() req: AuthenticatedRequest,
  ) {
    assertAdminOrSelf(req, id);
    return this.usersService.findOne(id, tenantId);
  }

  @Post(':id/reset-password')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('SUPER_ADMIN', 'SCHOOL_ADMIN')
  resetUserPassword(
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })) dto: Partial<ResetUserPasswordDto> = {},
    @TenantId() tenantId: string | null | undefined,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.usersService.resetUserPassword(
      id,
      dto?.newPassword,
      req.user.id,
      tenantId,
    );
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'BURSAR', 'PARENT', 'STUDENT')
  update(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @TenantId() tenantId: string | null | undefined,
    @Request() req: AuthenticatedRequest,
  ) {
    assertAdminOrSelf(req, id);
    return this.usersService.update(id, updateUserDto, tenantId);
  }

  @Delete(':id')
  remove(
    @Param('id') id: string,
    @TenantId() tenantId: string | null | undefined,
  ) {
    return this.usersService.remove(id, tenantId);
  }
}
