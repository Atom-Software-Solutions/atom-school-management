import { Module } from '@nestjs/common';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { SupportModule } from '../support/support.module';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';

@Module({
  imports: [SupportModule, SubscriptionsModule],
  controllers: [AssistantController],
  providers: [AssistantService],
})
export class AssistantModule {}
