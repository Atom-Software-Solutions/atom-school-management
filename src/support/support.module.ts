import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { SupportController } from './support.controller';
import { SupportTicketsService } from './support-tickets.service';

@Module({
  imports: [EmailModule],
  controllers: [SupportController],
  providers: [SupportTicketsService],
  exports: [SupportTicketsService],
})
export class SupportModule {}
