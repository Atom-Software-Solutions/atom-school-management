import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Refuses every attendance request when the school has attendance switched off (School.attendance_enabled). */
@Injectable()
export class AttendanceEnabledGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const schoolId = context.switchToHttp().getRequest()?.params?.schoolId?.trim();
    if (!schoolId) return true;
    const school = await this.prisma.school.findUnique({ where: { id: schoolId }, select: { attendance_enabled: true } });
    if (school && !school.attendance_enabled) {
      throw new ForbiddenException('Attendance is switched off for this school. A School Admin can turn it on in School profile.');
    }
    return true;
  }
}
