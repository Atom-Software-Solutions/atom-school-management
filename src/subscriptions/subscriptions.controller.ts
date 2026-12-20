import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { assertIsSuperAdmin } from '../admin/assert-is-super-admin';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { SchoolAccessService } from '../common/school-access.service';
import {
  CreatePlanDto,
  ExtendTrialDto,
  UpdatePlanDto,
  UpdateSubscriptionSettingsDto,
  RecordManualPaymentDto,
  AdjustCreditsDto,
  ChangePlanDto,
} from './dto/subscription.dto';
import { CreditsService } from './credits.service';
import { EntitlementsService } from './entitlements.service';
import { SubscriptionsService } from './subscriptions.service';
import { UsageWarningsService } from './usage-warnings.service';

/** What a school sees about its own platform subscription. */
@ApiTags('subscription')
@Controller('schools/:schoolId/subscription')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN', 'BURSAR', 'SUPER_ADMIN')
export class SchoolSubscriptionController {
  constructor(
    private readonly subs: SubscriptionsService,
    private readonly access: SchoolAccessService,
  ) {}

  @Get()
  async get(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Request() req) {
    await this.access.assertCanRead(schoolId, req.user);
    return this.subs.getForSchool(schoolId);
  }
}

/** The school's plan limits, this month's usage and message credits. */
@ApiTags('subscription')
@Controller('schools/:schoolId')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN', 'BURSAR', 'SUPER_ADMIN')
export class SchoolUsageController {
  constructor(
    private readonly entitlements: EntitlementsService,
    private readonly creditsService: CreditsService,
    private readonly warnings: UsageWarningsService,
    private readonly access: SchoolAccessService,
  ) {}

  @Get('usage')
  async usage(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Request() req) {
    await this.access.assertCanRead(schoolId, req.user);
    const [usage, current] = await Promise.all([this.entitlements.usage(schoolId), this.warnings.current(schoolId)]);
    return { ...usage, warnings: current.warnings, has_topup: current.hasTopup };
  }

  @Get('credits')
  async credits(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Request() req) {
    await this.access.assertCanRead(schoolId, req.user);
    return this.creditsService.summary(schoolId);
  }
}

/** Platform-operator administration. SUPER_ADMIN only. */
@ApiTags('platform-subscriptions')
@Controller('platform')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class PlatformSubscriptionsController {
  constructor(
    private readonly subs: SubscriptionsService,
    private readonly credits: CreditsService,
  ) {}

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
  list(@Query('status') status: string, @Query('search') search: string, @Query('page') page: string, @Query('pageSize') pageSize: string, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.listSubscriptions({
      status: status || undefined,
      search: search?.trim() || undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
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

  /** What a plan change would cost and when it would start. */
  @Get('subscriptions/:schoolId/plan-change-quote')
  quotePlanChange(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Query('planId') planId: string, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.quotePlanChange(schoolId, planId);
  }

  /** Upgrade now (difference recorded as a payment), downgrade at renewal, or cancel a waiting downgrade. Audited. */
  @Post('subscriptions/:schoolId/change-plan')
  changePlan(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Body() dto: ChangePlanDto, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.subs.changePlan(schoolId, dto, req.user.id);
  }

  /** Support adds (or removes) never-expiring message credits, with a reason. */
  @Post('subscriptions/:schoolId/credits/adjust')
  adjustCredits(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Body() dto: AdjustCreditsDto, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.credits.adjust(schoolId, dto.amount, dto.reason, req.user.id);
  }

  @Get('subscriptions/:schoolId/credits')
  schoolCredits(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Request() req) {
    assertIsSuperAdmin(req.user);
    return this.credits.summary(schoolId);
  }
}
