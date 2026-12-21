import { Controller, Get, Post, Query, Body, Patch, Param, Delete, UseGuards, Request, ForbiddenException, ValidationPipe } from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ResetUserPasswordDto } from './dto/reset-user-password.dto';
import { AccountLifecycleService } from '../account-lifecycle/account-lifecycle.service';
import { ChangeRoleDto, DeletionReasonDto } from '../account-lifecycle/dto/lifecycle.dto';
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
  constructor(
    private readonly usersService: UsersService,
    private readonly lifecycle: AccountLifecycleService,
  ) {}

  @Post()
  create(@Body() createUserDto: CreateUserDto, @TenantId() tenantId: string | null | undefined, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.usersService.create(createUserDto, tenantId, req.user.id, req.user.role);
  }

  @Get()
  findAll(@TenantId() tenantId: string | null | undefined) {
    return this.usersService.findAll(tenantId);
  }

  /** Before adding someone: GET /users/lookup?email=... (new, existing account to add back, or not possible) */
  @Get('lookup')
  lookup(@Query('email') email: string, @TenantId() tenantId: string | null | undefined, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.usersService.lookupEmail(email, tenantId, req.user.id, req.user.role);
  }

  @Get(':id')
  @Roles('SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'BURSAR', 'PARENT', 'STUDENT')
  findOne(@Param('id') id: string, @TenantId() tenantId: string | null | undefined, @Request() req: AuthenticatedRequest) {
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
    return this.usersService.resetUserPassword(id, dto?.newPassword, req.user.id, tenantId);
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'BURSAR', 'PARENT', 'STUDENT')
  update(@Param('id') id: string, @Body() updateUserDto: UpdateUserDto, @TenantId() tenantId: string | null | undefined, @Request() req: AuthenticatedRequest) {
    assertAdminOrSelf(req, id);
    return this.usersService.update(id, updateUserDto, tenantId);
  }

  /** School admins change someone's role at their school (other schools are unaffected). */
  @Patch(':id/membership')
  changeRole(
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })) dto: ChangeRoleDto,
    @TenantId() tenantId: string | null | undefined,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.lifecycle.changeRole({ id: req.user.id, role: req.user.role }, id, tenantId, dto.role);
  }

  /** School admins remove a person from their school only; the account is untouched. */
  @Delete(':id/membership')
  removeFromSchool(@Param('id') id: string, @TenantId() tenantId: string | null | undefined, @Request() req: AuthenticatedRequest) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.lifecycle.removeFromSchool({ id: req.user.id, role: req.user.role }, id, tenantId);
  }

  /** Deleting a whole account is for support (SUPER_ADMIN) only, with a reason. */
  @Delete(':id')
  @Roles('SUPER_ADMIN')
  remove(
    @Param('id') id: string,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })) dto: DeletionReasonDto,
    @Request() req: AuthenticatedRequest,
  ) {
    if (!req.user) throw new ForbiddenException('Authentication required');
    return this.lifecycle.deleteUser({ id: req.user.id, role: req.user.role }, id, dto.reason);
  }
}
