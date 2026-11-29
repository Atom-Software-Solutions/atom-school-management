import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { AccountLifecycleController, JobsController } from './account-lifecycle.controller';
import { AccountLifecycleService } from './account-lifecycle.service';

@Module({
  imports: [EmailModule],
  controllers: [AccountLifecycleController, JobsController],
  providers: [AccountLifecycleService],
  exports: [AccountLifecycleService],
})
export class AccountLifecycleModule {}
