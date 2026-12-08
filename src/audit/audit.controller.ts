import { BadRequestException, Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuditScope, Viewer } from './audit-access';
import { AuditService } from './audit.service';

const SCOPES: AuditScope[] = ['mine', 'school', 'all'];
const ACTIONS = ['CREATE', 'UPDATE', 'DELETE', 'VIEW', 'EXPORT', 'ACTION'];

/** The audit trail: your own (everyone), your school's (School Admins), every school (support). */
@ApiTags('audit')
@Controller('audit')
@UseGuards(JwtAuthGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  private viewer(req: any): Viewer {
    return { id: req.user.id, role: req.user.role, accountRole: req.user.account_role, schoolId: req.user.school_id };
  }

  private scope(value?: string): AuditScope {
    const s = (value ?? 'mine') as AuditScope;
    if (!SCOPES.includes(s)) throw new BadRequestException(`scope must be one of ${SCOPES.join(', ')}`);
    return s;
  }

  @Get()
  list(@Request() req: any, @Query() q: Record<string, string>) {
    if (q.action && !ACTIONS.includes(q.action)) throw new BadRequestException(`action must be one of ${ACTIONS.join(', ')}`);
    for (const d of [q.from, q.to]) if (d && Number.isNaN(new Date(d).getTime())) throw new BadRequestException('Dates must be YYYY-MM-DD');
    return this.audit.list(this.viewer(req), {
      scope: this.scope(q.scope),
      schoolId: q.schoolId || undefined,
      actorId: q.actorId || undefined,
      action: q.action || undefined,
      entityType: q.entityType || undefined,
      entityId: q.entityId || undefined,
      from: q.from || undefined,
      to: q.to || undefined,
      q: q.q || undefined,
      cursor: q.cursor || undefined,
      limit: q.limit ? Number(q.limit) : undefined,
    });
  }

  @Get('people')
  people(@Request() req: any, @Query('scope') scope?: string, @Query('schoolId') schoolId?: string) {
    return this.audit.people(this.viewer(req), this.scope(scope), schoolId || undefined);
  }
}
