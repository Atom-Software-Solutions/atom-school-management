import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { SupportController } from './support.controller';
import { SupportTicketsService } from './support-tickets.service';
import { SignupApprovalsService } from './signup-approvals.service';
import { SignupsController } from './signups.controller';

@Module({
  imports: [EmailModule],
  controllers: [SupportController, SignupsController],
  providers: [SupportTicketsService, SignupApprovalsService],
  exports: [SupportTicketsService, SignupApprovalsService],
})
export class SupportModule {}
