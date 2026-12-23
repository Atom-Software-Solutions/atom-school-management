import { SmsSendService } from '../sms/sms-send.service';
import { SignupApprovalsService } from '../support/signup-approvals.service';
import { SkipThrottle } from '@nestjs/throttler';
import { UsageWarningsService } from '../subscriptions/usage-warnings.service';
import { CreditsService } from '../subscriptions/credits.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { LegalService } from '../legal/legal.service';
import { SupportTicketsService } from '../support/support-tickets.service';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Request,
  UnauthorizedException,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { AccountLifecycleService } from './account-lifecycle.service';
import { RestoreDto } from './dto/lifecycle.dto';

const body = () => new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

function actorOf(req: AuthenticatedRequest) {
  if (!req.user) throw new ForbiddenException('Authentication required');
  return { id: req.user.id, role: req.user.role };
}

/** Support (SUPER_ADMIN): deleted users and schools, and restoring them within 6 months. */
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class AccountLifecycleController {
  constructor(private readonly lifecycle: AccountLifecycleService) {}

  @Get('deleted/users')
  deletedUsers() {
    return this.lifecycle.listDeletedUsers();
  }

  @Get('deleted/schools')
  deletedSchools() {
    return this.lifecycle.listDeletedSchools();
  }

  @Post('users/:id/restore')
  @HttpCode(200)
  restoreUser(@Param('id') id: string, @Body(body()) dto: RestoreDto, @Request() req: AuthenticatedRequest) {
    return this.lifecycle.restoreUser(actorOf(req), id, dto.reason, dto.ticketNumber);
  }

  @Post('schools/:id/restore')
  @HttpCode(200)
  restoreSchool(@Param('id') id: string, @Body(body()) dto: RestoreDto, @Request() req: AuthenticatedRequest) {
    return this.lifecycle.restoreSchool(actorOf(req), id, dto.reason, dto.ticketNumber);
  }
}

/**
 * Daily clean-up, called by Vercel Cron (see vercel.json). Vercel sends
 * `Authorization: Bearer $CRON_SECRET` when the CRON_SECRET env variable is set.
 */
@Controller('internal/jobs')
export class JobsController {
  constructor(
    private readonly lifecycle: AccountLifecycleService,
    private readonly tickets: SupportTicketsService,
    private readonly signupApprovals: SignupApprovalsService,
    private readonly legal: LegalService,
    private readonly subscriptions: SubscriptionsService,
    private readonly credits: CreditsService,
    private readonly usageWarnings: UsageWarningsService,
    private readonly smsSend: SmsSendService,
  ) {}

  @SkipThrottle() // Vercel Cron, checked by CRON_SECRET
  @Get('daily-cleanup')
  async dailyCleanup(@Headers('authorization') authorization?: string) {
    const secret = process.env.CRON_SECRET;
    const expected = Buffer.from(`Bearer ${secret ?? ''}`);
    const got = Buffer.from(authorization ?? '');
    if (!secret || got.length !== expected.length || !timingSafeEqual(got, expected)) {
      throw new UnauthorizedException();
    }
    const cleanup = await this.lifecycle.runDailyCleanup();
    // Support emails that failed earlier (the tickets are already saved)
    const ticketEmailsRetried = await this.tickets.retryUnsentEmails();
    // Sign-up approval emails to support that failed earlier
    const signupNotificationsRetried = await this.signupApprovals.retryUnsentNotifications();
    // Terms: remind School Admins whose school still has to accept (terms plan, Phase 3)
    const termsRemindersSent = await this.legal.sendDeadlineReminders();
    // Subscriptions: update statuses (trial -> past due -> read-only) and send renewal reminders
    const subscriptions = await this.subscriptions.runDaily();
    // Message credits: each school's allowance for the month (once; unused allowance doesn't roll over)
    const credits = await this.credits.runMonthly();
    // Usage: email School Admins at 80% / 100% of the month's credits or Ask Atom questions (once each)
    const warnings = await this.usageWarnings.runDaily();
    // SMS: close credit holds open over 24h (unconfirmed messages, crashed sends); unconfirmed credits go back
    const sms = await this.smsSend.settleStaleBatches();
    return { ...cleanup, ticketEmailsRetried, signupNotificationsRetried, termsRemindersSent, ...subscriptions, ...credits, ...warnings, ...sms };
  }
}
