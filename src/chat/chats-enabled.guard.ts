import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Refuses every chat request when the selected school has staff chat switched off (School.chats_enabled). */
@Injectable()
export class ChatsEnabledGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const schoolId = context.switchToHttp().getRequest()?.user?.school_id;
    if (!schoolId) return true; // the controller asks the user to choose a school
    const school = await this.prisma.school.findUnique({ where: { id: schoolId }, select: { chats_enabled: true } });
    if (school && !school.chats_enabled) {
      throw new ForbiddenException('Chats are switched off for this school. A School Admin can turn them on in School profile.');
    }
    return true;
  }
}
