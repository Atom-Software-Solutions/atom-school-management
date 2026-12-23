import { Controller, Get, Param, Post, Request, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { assertIsSuperAdmin } from '../admin/assert-is-super-admin';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ActivityService } from './activity.service';

/** Support view of sign-ins and time on Atom (super admins only: it shows IP addresses and locations). */
@ApiTags('activity')
@Controller('platform/activity')
@UseGuards(JwtAuthGuard)
export class ActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get('users')
  users(@Request() req: any) {
    assertIsSuperAdmin(req.user);
    return this.activity.users();
  }

  @Get('users/:userId/sessions')
  sessions(@Param('userId') userId: string, @Request() req: any) {
    assertIsSuperAdmin(req.user);
    return this.activity.sessions(userId);
  }

  @Get('failures')
  failures(@Request() req: any) {
    assertIsSuperAdmin(req.user);
    return this.activity.recentFailures();
  }

  @Get('failed-registrations')
  failedRegistrations(@Request() req: any) {
    assertIsSuperAdmin(req.user);
    return this.activity.failedRegistrations();
  }

  @Post('sessions/:sessionId/revoke')
  revoke(@Param('sessionId') sessionId: string, @Request() req: any) {
    assertIsSuperAdmin(req.user);
    return this.activity.revokeSession(sessionId);
  }

  @Post('users/:userId/revoke-all')
  revokeAll(@Param('userId') userId: string, @Request() req: any) {
    assertIsSuperAdmin(req.user);
    return this.activity.revokeAll(userId);
  }
}
