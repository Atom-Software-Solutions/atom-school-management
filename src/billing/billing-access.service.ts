import { ForbiddenException, Injectable } from '@nestjs/common';
import { SchoolAccessService } from '../common/school-access.service';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';

/**
 * Tenant check for every billing endpoint. Same rules as SchoolAccessService, plus the school
 * must have billing switched on (School.billing_enabled, set by SUPER_ADMIN).
 */
@Injectable()
export class BillingAccessService extends SchoolAccessService {
  async assertCanRead(schoolId: string, user: AuthenticatedUser | undefined) {
    await super.assertCanRead(schoolId, user);
    await this.assertBillingEnabled(schoolId);
  }

  async assertCanWrite(schoolId: string, user: AuthenticatedUser | undefined) {
    await super.assertCanWrite(schoolId, user);
    await this.assertBillingEnabled(schoolId);
  }

  private async assertBillingEnabled(schoolId: string) {
    const school = await this.prisma.school.findUnique({
      where: { id: schoolId.trim() },
      select: { billing_enabled: true },
    });
    if (school && !school.billing_enabled) {
      throw new ForbiddenException('Billing is not enabled for this school');
    }
  }
}
