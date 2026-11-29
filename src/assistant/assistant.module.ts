import { Module } from '@nestjs/common';
import { SupportModule } from '../support/support.module';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';

@Module({
  imports: [SupportModule],
  controllers: [AssistantController],
  providers: [AssistantService],
})
export class AssistantModule {}
