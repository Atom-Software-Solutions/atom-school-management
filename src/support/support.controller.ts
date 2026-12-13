import { Body, Controller, Get, Param, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import {
  SupportTicketsService,
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  type TicketActor,
  type TicketCategory,
  type TicketStatus,
} from './support-tickets.service';

export class CreateTicketDto {
  @IsString() @MinLength(3) @MaxLength(200) subject!: string;
  @IsString() @MinLength(3) @MaxLength(5000) description!: string;
  @IsOptional() @IsIn(TICKET_CATEGORIES) category?: TicketCategory;
}

export class UpdateTicketDto {
  @IsOptional() @IsIn(TICKET_STATUSES) status?: TicketStatus;
  @IsOptional() @IsString() @MaxLength(5000) reply?: string;
  /** Internal note: visible to support only, the user isn't emailed */
  @IsOptional() @IsBoolean() internal?: boolean;
}

export const actorOf = (req: AuthenticatedRequest): TicketActor => ({
  id: req.user!.id,
  role: req.user!.role,
  schoolId: req.user!.role === 'SUPER_ADMIN' ? null : (req.user!.school_id ?? null),
});

@Controller('support/tickets')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles('SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
export class SupportController {
  constructor(private readonly tickets: SupportTicketsService) {}

  @Get()
  list(@Request() req: AuthenticatedRequest, @Query('status') status?: string) {
    const s = (TICKET_STATUSES as readonly string[]).includes(status ?? '') ? (status as TicketStatus) : undefined;
    return this.tickets.list(actorOf(req), s);
  }

  @Get(':id')
  get(@Request() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.tickets.get(actorOf(req), id);
  }

  /** A ticket opened by hand (not from the chat). */
  @Post()
  @Roles('SCHOOL_ADMIN', 'TEACHER', 'BURSAR')
  create(@Request() req: AuthenticatedRequest, @Body() dto: CreateTicketDto) {
    const actor = actorOf(req);
    return this.tickets.create({
      schoolId: actor.schoolId,
      userId: actor.id,
      subject: dto.subject,
      description: dto.description,
      category: dto.category,
      source: 'MANUAL',
    });
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN')
  update(@Request() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: UpdateTicketDto) {
    return this.tickets.update(actorOf(req), id, dto);
  }
}
