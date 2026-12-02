import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { LegalAdminController, LegalController } from './legal.controller';
import { LegalService } from './legal.service';

@Module({
  imports: [EmailModule],
  controllers: [LegalController, LegalAdminController],
  providers: [LegalService],
  exports: [LegalService],
})
export class LegalModule {}
