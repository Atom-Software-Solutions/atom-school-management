import { Limits } from '../common/throttle';
import { Body, Controller, Get, Param, Post, Request, Res, UseGuards } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/guards/roles.guard';
import { TenantGuard } from '../common/guards/tenant.guard';
import type { AuthenticatedRequest } from '../common/middleware/tenant.middleware';
import { AssistantService, assertChatUser, type ChatEvent, type ChatUser } from './assistant.service';
import { CHAT_ROLES, MAX_QUESTION_CHARS } from './prompt';

export class AskDto {
  @IsString() @MinLength(1) @MaxLength(MAX_QUESTION_CHARS) question: string;
  /** Route the user is on, e.g. /billing/invoices */
  @IsOptional() @IsString() @MaxLength(200) page?: string;
}

export class FeedbackDto {
  @IsBoolean() helpful: boolean;
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
}

const chatUser = (req: AuthenticatedRequest): ChatUser => ({
  id: req.user!.id,
  role: req.user!.role,
  schoolId: req.user!.school_id ?? null,
  firstName: req.user!.first_name,
});

@Controller('assistant')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...CHAT_ROLES)
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Post('conversations')
  start(@Request() req: AuthenticatedRequest) {
    return this.assistant.startConversation(chatUser(req));
  }

  @Get('conversations')
  list(@Request() req: AuthenticatedRequest) {
    return this.assistant.listConversations(chatUser(req));
  }

  @Get('conversations/:id/messages')
  messages(@Request() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.assistant.getMessages(chatUser(req), id);
  }

  /** Streams the answer as Server-Sent Events: text, ticket, done, error. */
  @Limits.assistant()
  @Post('conversations/:id/messages')
  async ask(
    @Request() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: AskDto,
    @Res() res: Response,
  ) {
    const user = chatUser(req);
    const question = dto.question.trim();
    // Access, limits and saving the question happen first, so errors are normal HTTP errors.
    const prepared = await this.assistant.prepareQuestion(user, id, question, dto.page);
    assertChatUser(user);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const emit = (e: ChatEvent) => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    try {
      await this.assistant.answer(user, id, question, prepared, dto.page, emit);
    } catch {
      emit({ type: 'error', message: 'Something went wrong. Please try again.' });
    } finally {
      res.end();
    }
  }

  @Post('messages/:id/feedback')
  feedback(@Request() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: FeedbackDto) {
    return this.assistant.giveFeedback(chatUser(req), id, dto.helpful, dto.comment);
  }
}
