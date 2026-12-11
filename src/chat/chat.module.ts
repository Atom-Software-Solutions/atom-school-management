import { Module } from '@nestjs/common';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

/** Staff chat: DMs and groups between staff of one school. */
@Module({ controllers: [ChatController], providers: [ChatService] })
export class ChatModule {}
