import { Module } from '@nestjs/common';
import { SchoolAccessService } from '../common/school-access.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';

@Module({
  controllers: [AttendanceController],
  providers: [AttendanceService, SchoolAccessService],
})
export class AttendanceModule {}
