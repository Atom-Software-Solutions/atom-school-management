import { Body, Controller, Get, Header, Post, Query, Request, Res, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsBoolean, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { LegalService, type AcceptanceMeta, type LegalActor } from './legal.service';

export class UserAcceptanceDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsUUID('all', { each: true }) documentIds: string[];
}

export class SchoolAcceptanceDto extends UserAcceptanceDto {
  @IsString() @MinLength(2) @MaxLength(120) signatoryName: string;
  /** e.g. "Director", "Head Teacher" */
  @IsString() @MinLength(2) @MaxLength(80) signatoryTitle: string;
  @IsBoolean()
  @Equals(true, { message: 'Please confirm you are authorised to accept for the school' })
  confirmedAuthority: boolean;
}

export const actorFrom = (req: AuthenticatedRequest): LegalActor => {
  const u = req.user! as AuthenticatedRequest['user'] & { account_role?: string };
  return {
    id: u!.id,
    role: u!.role,
    accountRole: u!.account_role ?? u!.role,
    createdAt: new Date(u!.created_at),
    schoolId: u!.school_id ?? null,
    email: u!.email,
    firstName: u!.first_name,
  };
};

const metaFrom = (req: AuthenticatedRequest): AcceptanceMeta => ({
  ip: (req as unknown as { ip?: string }).ip ?? null,
  userAgent: (req.headers as unknown as Record<string, string | undefined>)['user-agent'] ?? null,
});

@Controller('legal')
export class LegalController {
  constructor(private readonly legal: LegalService) {}

  /** Public: the current Terms, DPA, Privacy Policy and Acceptable Use Policy. */
  @Get('documents/current')
  current() {
    return this.legal.currentDocuments();
  }

  /** What you, and your school, still need to accept. */
  @Get('status')
  @UseGuards(JwtAuthGuard)
  status(@Request() req: AuthenticatedRequest) {
    return this.legal.status(actorFrom(req));
  }

  @Post('school-acceptance')
  @UseGuards(JwtAuthGuard)
  acceptForSchool(@Request() req: AuthenticatedRequest, @Body() dto: SchoolAcceptanceDto) {
    return this.legal.acceptForSchool(actorFrom(req), dto, metaFrom(req));
  }

  @Post('user-acceptance')
  @UseGuards(JwtAuthGuard)
  acceptForUser(@Request() req: AuthenticatedRequest, @Body() dto: UserAcceptanceDto) {
    return this.legal.acceptForUser(actorFrom(req), dto, metaFrom(req));
  }
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  // Quote, and stop spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** Support: evidence of acceptance, as JSON or CSV. */
@Controller('admin/legal')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class LegalAdminController {
  constructor(private readonly legal: LegalService) {}

  @Get('acceptances')
  acceptances(@Query('schoolId') schoolId?: string) {
    return this.legal.acceptances(schoolId || undefined);
  }

  @Get('acceptances.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async csv(@Res() res: Response, @Query('schoolId') schoolId?: string) {
    const rows = await this.legal.acceptances(schoolId || undefined);
    const cols = [
      'kind',
      'school',
      'school_code',
      'document',
      'version',
      'content_hash',
      'accepted_by',
      'signatory',
      'accepted_at',
      'ip_address',
      'user_agent',
    ] as const;
    const body = [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n');
    res.setHeader('Content-Disposition', `attachment; filename="atom-acceptances${schoolId ? `-${schoolId}` : ''}.csv"`);
    res.send(body);
  }
}
