import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { assertIsSuperAdmin } from '../admin/assert-is-super-admin';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { SchoolAccessService } from '../common/school-access.service';
import { CreatePlanDto, ExtendTrialDto, UpdatePlanDto, UpdateSubscriptionSettingsDto, RecordManualPaymentDto } from './dto/subscription.dto';
import { EntitlementsService } from './entitlements.service';
import { SubscriptionsService } from './subscriptions.service';

/** What a school sees about its own platform subscription. */
@ApiTags('subscription')
@Controller('schools/:schoolId/subscription')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN', 'SUPER_ADMIN')
export class SchoolSubscriptionController {
  constructor(private readonly subs: SubscriptionsService, private readonly access: SchoolAccessService) {}

  @Get()
  async get(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Request() req) {
    await this.access.assertCanRead(schoolId, req.user);
    return this.subs.getForSchool(schoolId);
  }
}

/** The school's plan limits and this month's usage (Ask Atom questions; message credits come next). */
@ApiTags('subscription')
@Controller('schools/:schoolId/usage')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN', 'BURSAR', 'SUPER_ADMIN')
export class SchoolUsageController {
  constructor(private readonly entitlements: EntitlementsService, private readonly access: SchoolAccessService) {}

  @Get()
  async get(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Request() req) {
    await this.access.assertCanRead(schoolId, req.user);
    return this.entitlements.usage(schoolId);
  }
}

/** Platform-operator administration. SUPER_ADMIN only. */
@ApiTags('platform-subscriptions')
@Controller('platform')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class PlatformSubscriptionsController {
  constructor(private readonly subs: SubscriptionsService) {}

  @Get('subscription-settings')
  getSettings(@Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.getSettings();
  }

  @Put('subscription-settings')
  updateSettings(@Body() dto: UpdateSubscriptionSettingsDto, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.updateSettings(dto, req.user.id);
  }

  @Get('subscription-plans')
  listPlans(@Query('includeInactive') includeInactive: string, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.listPlans(includeInactive === 'true');
  }

  @Post('subscription-plans')
  createPlan(@Body() dto: CreatePlanDto, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.createPlan(dto);
  }

  @Patch('subscription-plans/:id')
  updatePlan(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePlanDto, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.updatePlan(id, dto);
  }

  @Get('subscriptions')
  list(
    @Query('status') status: string, @Query('search') search: string,
    @Query('page') page: string, @Query('pageSize') pageSize: string, @Request() req,
  ) {
    assertIsSuperAdmin(req.user);
    return this.subs.listSubscriptions({
      status: status || undefined, search: search?.trim() || undefined,
      page: page ? Number(page) : undefined, pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get('subscriptions/:schoolId/audit')
  audit(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.auditLog(schoolId);
  }

  /** Start a trial for a school that somehow has none (idempotent). */
  @Post('subscriptions/:schoolId/trial')
  startTrial(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.startTrial(schoolId, req.user.id);
  }

  @Post('subscriptions/:schoolId/trial/extend')
  extendTrial(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Body() dto: ExtendTrialDto, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.extendTrial(schoolId, dto, req.user.id);
  }

  /** A payment received outside the app (bank transfer, cash...): activates or extends the subscription. Audited. */
  @Post('subscriptions/:schoolId/manual-payment')
  recordManualPayment(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Body() dto: RecordManualPaymentDto, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.recordManualPayment(schoolId, dto, req.user.id);
  }
}
