import { Module } from '@nestjs/common';
import { StudentsModule } from '../students/students.module';
import { PromotionsController } from './promotions.controller';
import { PromotionsService } from './promotions.service';

/** Year-end class promotion (promote / retain / complete a whole class). */
@Module({ imports: [StudentsModule], controllers: [PromotionsController], providers: [PromotionsService] })
export class PromotionsModule {}
