import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { AccountLifecycleModule } from '../account-lifecycle/account-lifecycle.module';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';

@Module({
  imports: [EmailModule, AccountLifecycleModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
