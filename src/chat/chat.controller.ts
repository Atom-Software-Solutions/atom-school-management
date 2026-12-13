import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Request, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ChatService, type ChatViewer } from './chat.service';
import { ChatsEnabledGuard } from './chats-enabled.guard';
import { AddMembersDto, CreateGroupDto, OpenDmDto, ReactDto, SendMessageDto, UpdateGroupDto, UploadTicketDto } from './dto/chat.dto';

/** Staff chat in the selected school (X-School-Id): DMs, private and public groups. */
@ApiTags('chats')
@Controller('chats')
@UseGuards(JwtAuthGuard, ChatsEnabledGuard)
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  private viewer(req: any): ChatViewer {
    const schoolId = req.user?.school_id;
    if (!schoolId) throw new BadRequestException('Choose a school first');
    return { userId: req.user.id, schoolId };
  }

  @Get()
  list(@Request() req: any) {
    return this.chat.list(this.viewer(req));
  }

  @Get('unread')
  unread(@Request() req: any) {
    return this.chat.unreadTotal(this.viewer(req));
  }

  @Get('people')
  people(@Request() req: any) {
    return this.chat.people(this.viewer(req));
  }

  @Get('public-groups')
  publicGroups(@Request() req: any) {
    return this.chat.publicGroups(this.viewer(req));
  }

  @Post('dm')
  openDm(@Request() req: any, @Body() dto: OpenDmDto) {
    return this.chat.openDm(this.viewer(req), dto.userId);
  }

  @Post('groups')
  createGroup(@Request() req: any, @Body() dto: CreateGroupDto) {
    return this.chat.createGroup(this.viewer(req), dto);
  }

  @Post('messages/:messageId/reactions')
  react(@Request() req: any, @Param('messageId', ParseUUIDPipe) messageId: string, @Body() dto: ReactDto) {
    return this.chat.toggleReaction(this.viewer(req), messageId, dto.emoji);
  }

  @Get(':chatId')
  detail(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string) {
    return this.chat.detail(this.viewer(req), chatId);
  }

  @Patch(':chatId')
  update(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string, @Body() dto: UpdateGroupDto) {
    return this.chat.updateGroup(this.viewer(req), chatId, dto);
  }

  @Post(':chatId/join')
  join(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string) {
    return this.chat.join(this.viewer(req), chatId);
  }

  @Post(':chatId/leave')
  leave(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string) {
    return this.chat.leave(this.viewer(req), chatId);
  }

  @Post(':chatId/members')
  addMembers(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string, @Body() dto: AddMembersDto) {
    return this.chat.addMembers(this.viewer(req), chatId, dto.userIds);
  }

  @Delete(':chatId/members/:userId')
  removeMember(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.chat.removeMember(this.viewer(req), chatId, userId);
  }

  @Get(':chatId/messages')
  messages(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string, @Query('before') before?: string) {
    return this.chat.messages(this.viewer(req), chatId, before || undefined);
  }

  @Post(':chatId/messages')
  send(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string, @Body() dto: SendMessageDto) {
    return this.chat.send(this.viewer(req), chatId, dto);
  }

  @Post(':chatId/upload-ticket')
  uploadTicket(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string, @Body() dto: UploadTicketDto) {
    return this.chat.uploadTicket(this.viewer(req), chatId, dto.kind, dto.name);
  }

  @Post(':chatId/read')
  read(@Request() req: any, @Param('chatId', ParseUUIDPipe) chatId: string) {
    return this.chat.markRead(this.viewer(req), chatId);
  }
}
