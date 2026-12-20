import { Limits } from '../common/throttle';
import { Body, Controller, Get, Headers, Param, Post, Query, BadRequestException, Request, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { BulkSendGuardianMessagesDto } from './dto/bulk-send-guardian-messages.dto';
import { SendGuardianMessageDto } from './dto/send-guardian-message.dto';
import { SendClassMessageDto } from './dto/send-class-message.dto';
import { SmsPreviewDto } from './dto/sms-preview.dto';
import { GuardianMessagesService } from './guardian-messages.service';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SCHOOL_ADMIN')
export class GuardianMessagesController {
  constructor(private readonly guardianMessagesService: GuardianMessagesService) {}

  @Limits.sendMessages()
  @Post('guardians/:guardianId/messages')
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      stopAtFirstError: false,
    }),
  )
  sendToGuardian(
    @Param('guardianId') guardianId: string,
    @Body() body: SendGuardianMessageDto,
    @Request() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const adminUserId = req.user?.id as string;
    return this.guardianMessagesService.sendMessageToGuardian(guardianId, adminUserId, body, { idempotencyKey });
  }

  @Limits.sendMessages()
  @Post('students/:studentId/guardians/messages')
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      stopAtFirstError: false,
    }),
  )
  sendToStudentGuardians(
    @Param('studentId') studentId: string,
    @Body() body: SendGuardianMessageDto,
    @Request() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const adminUserId = req.user?.id as string;
    return this.guardianMessagesService.sendMessageToStudentGuardians(studentId, adminUserId, body, { idempotencyKey });
  }

  @Limits.sendMessages()
  @Post('guardians/bulk-messages')
  @UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      stopAtFirstError: false,
    }),
  )
  bulkSend(@Body() body: BulkSendGuardianMessagesDto, @Request() req: AuthenticatedRequest, @Headers('idempotency-key') idempotencyKey?: string) {
    const adminUserId = req.user?.id as string;
    return this.guardianMessagesService.bulkSendMessages(body, adminUserId, { idempotencyKey });
  }

  @Get('guardians/:guardianId/messages')
  listForGuardian(@Param('guardianId') guardianId: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    return this.guardianMessagesService.listMessagesForGuardian(guardianId, adminUserId);
  }

  @Get('guardians/:guardianId/messages/:messageId')
  getMessage(@Param('guardianId') guardianId: string, @Param('messageId') messageId: string, @Request() req: AuthenticatedRequest) {
    const adminUserId = req.user?.id as string;
    return this.guardianMessagesService.getMessage(guardianId, messageId, adminUserId);
  }

  /**
   * Before an SMS send: the exact text, parts, recipients and skipped guardians, credits needed
   * and the school's balance. Holds, saves and sends nothing. `problems` lists what would stop Send.
   */
  @Post('schools/:schoolId/guardians/sms-preview')
  @UsePipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
  previewSms(@Param('schoolId') schoolId: string, @Body() body: SmsPreviewDto, @Request() req: AuthenticatedRequest) {
    return this.guardianMessagesService.previewSms(schoolId, body, req.user?.id as string);
  }

  /** Who a message to a whole class would reach, before sending */
  @Get('schools/:schoolId/guardians/class-messages/preview')
  previewClassMessage(
    @Param('schoolId') schoolId: string,
    @Query('classId') classId: string,
    @Query('mode') mode: string,
    @Request() req: AuthenticatedRequest,
    @Query('channel') channel?: string,
  ) {
    if (!classId) throw new BadRequestException('classId is required');
    return this.guardianMessagesService.previewClassMessage(
      schoolId,
      classId,
      mode === 'all' ? 'all' : 'primary',
      req.user?.id as string,
      channel === 'SMS' ? 'SMS' : 'Email',
    );
  }

  /** Emails or texts (channel: SMS) the guardians of every student in a class (one message per guardian) */
  @Limits.sendMessages()
  @Post('schools/:schoolId/guardians/class-messages')
  sendClassMessage(
    @Param('schoolId') schoolId: string,
    @Body() body: SendClassMessageDto,
    @Request() req: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.guardianMessagesService.sendClassMessage(
      schoolId,
      {
        classId: body.classId,
        mode: body.mode ?? 'primary',
        channel: body.channel ?? 'Email',
        subject: body.subject?.trim(),
        message: body.message,
        category: body.category || undefined,
      },
      req.user?.id as string,
      { idempotencyKey },
    );
  }
}
