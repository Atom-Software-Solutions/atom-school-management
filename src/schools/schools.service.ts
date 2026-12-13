import { firstFreeDomain, slugifySchoolName } from './school-domain';
import { canCreateSchool } from '../support/signup-approvals.service';
import { assertActingSchool } from '../common/request-context';
import { addDefaultTermTemplates } from '../academics/default-term-templates';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSchoolDto } from './dto/create-school.dto';
import { UpdateSchoolDto } from './dto/update-school.dto';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { LegalService, type AcceptanceMeta } from '../legal/legal.service';

@Injectable()
export class SchoolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly legal: LegalService,
  ) { }

  async create(createSchoolDto: CreateSchoolDto, creatorUserId?: string, meta: AcceptanceMeta = {}) {
    // If request originated from an authenticated user, enforce verification for SCHOOL_ADMINs
    if (creatorUserId) {
      const creator = await this.prisma.user.findUnique({
        where: { id: creatorUserId },
      });
      if (
        creator &&
        creator.role === 'SCHOOL_ADMIN' &&
        !creator.email_verified
      ) {
        throw new ForbiddenException(
          'Email must be verified before creating a school',
        );
      }
      if (creator && creator.role !== 'SUPER_ADMIN' && !canCreateSchool(creator.approval_status)) {
        throw new ForbiddenException(
          creator.approval_status === 'REJECTED'
            ? 'Your sign-up was not approved, so you cannot create a school. Contact support if you think this is a mistake.'
            : 'Your account is awaiting approval from Atom support. You can create a school once it is approved.',
        );
      }
    }

    // Check if school with code already exists
    const existingSchool = await this.prisma.school.findUnique({
      where: { code: createSchoolDto.code },
    });

    if (existingSchool) {
      throw new ConflictException('School with this code already exists');
    }

    // Check if email already exists
    const existingSchoolByEmail = await this.prisma.school.findFirst({
      where: { email: createSchoolDto.email },
    });

    if (existingSchoolByEmail) {
      throw new ConflictException('School with this email already exists');
    }

    // Once Atom's terms are published, a new school must accept them as it's created
    const acceptsTerms = await this.legal.validateSchoolAcceptance(createSchoolDto.terms);
    if (acceptsTerms && !creatorUserId) {
      throw new ForbiddenException('Sign in to create a school');
    }

    // Create the school, its one platform trial, its default term templates and (once published) its acceptance of the
    // terms together, so a school can never exist without them.
    const school = await this.prisma.$transaction(async (tx) => {
      // The domain is a unique slug of the name (any domain the client sent is ignored)
      const base = slugifySchoolName(createSchoolDto.name);
      const taken = await tx.school.findMany({
        where: { OR: [{ domain: base }, { domain: { startsWith: `${base}-` } }] },
        select: { domain: true },
      });
      const domain = firstFreeDomain(base, taken.map((t) => t.domain));
      const created = await tx.school.create({
      data: {
        code: createSchoolDto.code,
        name: createSchoolDto.name,
        domain,
        email: createSchoolDto.email,
        phone: createSchoolDto.phone,
        address: createSchoolDto.address,
        logo_url: createSchoolDto.logoUrl,
        institution_type: createSchoolDto.institutionType,
        currency: createSchoolDto.currency || 'UGX',
        time_zone: createSchoolDto.timeZone || 'Africa/Kampala',
        motto: createSchoolDto.motto,
      },
      });
      await this.subscriptions.startTrial(created.id, creatorUserId, tx);
      await addDefaultTermTemplates(tx, created.id);
      if (acceptsTerms) {
        await this.legal.recordSchoolAcceptance(
          { schoolId: created.id, actorId: creatorUserId!, body: createSchoolDto.terms!, meta },
          tx,
        );
      }
      return created;
    });

    // If created by a user (e.g., SCHOOL_ADMIN self-service), create SchoolAdmin relationship
    if (creatorUserId) {
      await this.prisma.schoolAdmin
        .upsert({
          where: {
            school_id_user_id: { school_id: school.id, user_id: creatorUserId },
          },
          create: {
            school_id: school.id,
            user_id: creatorUserId,
            role: 'SCHOOL_ADMIN', // the creator administers the new school
            is_super_admin: true,
          },
          update: {},
        })
        .catch(() => undefined);
    }

    if (acceptsTerms) {
      const creator = await this.prisma.user.findUnique({
        where: { id: creatorUserId! },
        select: { email: true, first_name: true },
      });
      await this.legal.sendSchoolAcceptanceCopy(
        { id: creatorUserId!, email: creator?.email, firstName: creator?.first_name, schoolId: school.id },
        createSchoolDto.terms!.documentIds,
      );
    }

    // Return with admins
    return this.prisma.school.findUnique({
      where: { id: school.id },
      include: {
        admins: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                first_name: true,
                last_name: true,
                phone: true,
              },
            },
          },
        },
      },
    });
  }

  async findAll() {
    return this.prisma.school.findMany({
      where: { deleted_at: null },
      orderBy: { created_at: 'desc' },
      include: {
        admins: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                first_name: true,
                last_name: true,
                phone: true,
              },
            },
          },
        },
      },
    });
  }

  async findOne(id: string) {
    const school = await this.prisma.school.findFirst({
      where: { id, deleted_at: null },
      include: {
        admins: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                first_name: true,
                last_name: true,
                phone: true,
              },
            },
          },
        },
      },
    });

    if (!school) {
      throw new NotFoundException(`School with ID ${id} not found`);
    }

    return school;
  }

  private async assertIsAdminOfSchool(schoolId: string, userId: string) {
    assertActingSchool(schoolId);
    const rel = await this.prisma.schoolAdmin.findUnique({
      where: { school_id_user_id: { school_id: schoolId, user_id: userId } },
    });
    if (!rel) {
      throw new ForbiddenException('Insufficient permissions for this school');
    }
  }

  async findIfAdmin(id: string, userId: string) {
    await this.assertIsAdminOfSchool(id, userId);
    return this.findOne(id);
  }

  async update(id: string, updateSchoolDto: UpdateSchoolDto) {
    await this.findOne(id); // Check if school exists

    const updateData: any = {};
    if (updateSchoolDto.name) updateData.name = updateSchoolDto.name;
    if (updateSchoolDto.email) updateData.email = updateSchoolDto.email;
    if (updateSchoolDto.phone) updateData.phone = updateSchoolDto.phone;
    if (updateSchoolDto.address !== undefined)
      updateData.address = updateSchoolDto.address.trim() || null;
    if (updateSchoolDto.logoUrl !== undefined)
      updateData.logo_url = updateSchoolDto.logoUrl || null;
    if (updateSchoolDto.currency)
      updateData.currency = updateSchoolDto.currency;
    if (updateSchoolDto.timeZone)
      updateData.time_zone = updateSchoolDto.timeZone;
    if (updateSchoolDto.isActive !== undefined)
      updateData.is_active = updateSchoolDto.isActive;
    if (updateSchoolDto.billingEnabled !== undefined)
      updateData.billing_enabled = updateSchoolDto.billingEnabled;
    if (updateSchoolDto.usesStreams !== undefined) {
      if (updateSchoolDto.usesStreams === false) await this.assertNoStudentsInStreams(id);
      updateData.uses_streams = updateSchoolDto.usesStreams;
    }
    if (updateSchoolDto.chatsEnabled !== undefined) {
      updateData.chats_enabled = updateSchoolDto.chatsEnabled;
    }
    if (updateSchoolDto.motto !== undefined)
      updateData.motto = updateSchoolDto.motto.trim() || null;
    if (updateSchoolDto.institutionType !== undefined)
      updateData.institution_type = updateSchoolDto.institutionType;

    return this.prisma.school.update({
      where: { id },
      data: updateData,
      include: {
        admins: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                first_name: true,
                last_name: true,
                phone: true,
              },
            },
          },
        },
      },
    });
  }

  /** Streams can only be turned off when no student is enrolled in one (they'd disappear from view). */
  private async assertNoStudentsInStreams(schoolId: string) {
    const enrolled = await this.prisma.studentEnrollment.count({
      where: {
        status: 'active',
        end_date: null,
        deleted_at: null,
        classroom_definition: { school_id: schoolId, parent_id: { not: null }, is_archived: false },
      },
    });
    if (enrolled > 0) {
      throw new BadRequestException(
        `${enrolled} student${enrolled === 1 ? ' is' : 's are'} enrolled in streams. Move them into classes without streams before turning streams off.`,
      );
    }
  }

  async updateIfAdmin(
    id: string,
    userId: string,
    updateSchoolDto: UpdateSchoolDto,
  ) {
    await this.assertIsAdminOfSchool(id, userId);
    if (updateSchoolDto.isActive !== undefined) {
      // Activating or deactivating a school is for support (SUPER_ADMIN) only
      throw new ForbiddenException('Only Atom support can change whether a school is active');
    }
    if (supportOnlyChange(updateSchoolDto)) {
      // These change how fees, dates and classes are read: support only
      throw new ForbiddenException('Ask Atom support to change the currency, time zone, school type or billing');
    }
    return this.update(id, updateSchoolDto);
  }

  async remove(id: string) {
    const school = await this.findOne(id); // Check if school exists

    // Soft delete by setting is_active to false and deleted_at timestamp
    await this.prisma.school.update({
      where: { id },
      data: {
        is_active: false,
        deleted_at: new Date(),
      },
    });

    return { message: 'School soft-deleted successfully' };
  }

  async getSettings(id: string) {
    const school = await this.findOne(id); // Check if school exists

    return {
      currency: school.currency,
      timeZone: school.time_zone,
      customSettings: school.settings || {},
    };
  }

  async getSettingsIfAdmin(id: string, userId: string) {
    await this.assertIsAdminOfSchool(id, userId);
    return this.getSettings(id);
  }

  async updateSettings(id: string, updateSettingsDto: UpdateSettingsDto) {
    await this.findOne(id); // Check if school exists

    const updateData: any = {};

    if (updateSettingsDto.currency) {
      updateData.currency = updateSettingsDto.currency;
    }
    if (updateSettingsDto.timeZone) {
      updateData.time_zone = updateSettingsDto.timeZone;
    }
    if (updateSettingsDto.customSettings !== undefined) {
      updateData.settings = updateSettingsDto.customSettings;
    }

    const updatedSchool = await this.prisma.school.update({
      where: { id },
      data: updateData,
    });

    return {
      currency: updatedSchool.currency,
      timeZone: updatedSchool.time_zone,
      customSettings: updatedSchool.settings || {},
    };
  }

  async updateSettingsIfAdmin(
    id: string,
    userId: string,
    updateSettingsDto: UpdateSettingsDto,
  ) {
    await this.assertIsAdminOfSchool(id, userId);
    return this.updateSettings(id, updateSettingsDto);
  }
}

/** Fields a School Admin can't change themselves */
export function supportOnlyChange(dto: UpdateSchoolDto): boolean {
  return (
    dto.currency !== undefined ||
    dto.timeZone !== undefined ||
    dto.institutionType !== undefined ||
    dto.billingEnabled !== undefined
  );
}
