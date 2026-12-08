import { BadRequestException, Body, Controller, Get, Post, Query, Request, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { ApplyPromotionsDto, UndoPromotionsDto } from './promotions.dto';
import { PromotionsService } from './promotions.service';

/** Year-end class promotion for the acting school (School Admins). */
@ApiTags('promotions')
@Controller('promotions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN')
export class PromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  private schoolId(req: AuthenticatedRequest) {
    const id = req.user?.school_id as string | undefined;
    if (!id) throw new BadRequestException('Missing school context');
    return id;
  }

  @Get('overview')
  overview(@Query('fromYearId') fromYearId: string, @Request() req: AuthenticatedRequest) {
    if (!fromYearId) throw new BadRequestException('Choose an academic year');
    return this.promotions.overview(this.schoolId(req), req.user!.id as string, fromYearId);
  }

  @Get('preview')
  preview(@Query('fromYearId') fromYearId: string, @Query('fromDefinitionId') fromDefinitionId: string, @Request() req: AuthenticatedRequest) {
    if (!fromYearId || !fromDefinitionId) throw new BadRequestException('Choose an academic year and a class');
    return this.promotions.preview(this.schoolId(req), req.user!.id as string, fromYearId, fromDefinitionId);
  }

  @Post('apply')
  apply(@Body() dto: ApplyPromotionsDto, @Request() req: AuthenticatedRequest) {
    return this.promotions.apply(this.schoolId(req), req.user!.id as string, dto);
  }

  /** Reverse a batch from its apply results (within 24 hours, if nothing changed since) */
  @Post('undo')
  undo(@Body() dto: UndoPromotionsDto, @Request() req: AuthenticatedRequest) {
    return this.promotions.undo(this.schoolId(req), req.user!.id as string, dto.moves);
  }
}
