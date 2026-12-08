import { Module } from '@nestjs/common';
import { ActivityController } from './activity.controller';
import { ActivityService } from './activity.service';

/** Sign-ins and time on Atom, for the super-admin support view. */
@Module({ controllers: [ActivityController], providers: [ActivityService] })
export class ActivityModule {}
