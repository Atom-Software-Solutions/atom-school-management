import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Request, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import {
  APPROVAL_DECISIONS,
  APPROVAL_STATUSES,
  SignupApprovalsService,
  type ApprovalDecision,
  type ApprovalStatusValue,
} from './signup-approvals.service';

export class DecideSignupDto {
  @IsIn(APPROVAL_DECISIONS) decision!: ApprovalDecision;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

/** Support (SUPER_ADMIN) approves or rejects self-registered accounts. */
@Controller('support/signups')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class SignupsController {
  constructor(private readonly signups: SignupApprovalsService) {}

  @Get()
  list(@Query('status') status?: string) {
    const s = (APPROVAL_STATUSES as readonly string[]).includes(status ?? '') ? (status as ApprovalStatusValue) : 'PENDING';
    return this.signups.list(s);
  }

  @Patch(':id')
  decide(
    @Request() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideSignupDto,
  ) {
    return this.signups.decide(req.user!.id, id, dto.decision, dto.reason);
  }
}
