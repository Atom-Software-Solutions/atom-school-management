import { assertActingSchool } from '../common/request-context';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { splitEvenly, termRangesProblem, yearRangeOf, type TermRange } from './year-terms';

@Injectable()
export class AcademicsService {
  constructor(private readonly prisma: PrismaService) { }

  private async assertIsAdminOfSchool(schoolId: string, userId: string) {
    assertActingSchool(schoolId);
    const rel = await this.prisma.schoolAdmin.findUnique({
      where: { school_id_user_id: { school_id: schoolId, user_id: userId } },
    });
    if (!rel)
      throw new ForbiddenException('Insufficient permissions for this school');
  }

  /**
   * Validates term structure: ordinals must be sequential starting from 1, no duplicates, names must be non-empty
   */
  private validateTermStructure(
    structure: Array<{ ordinal: number; name: string }>,
  ): void {
    if (!Array.isArray(structure) || structure.length === 0) {
      throw new BadRequestException('structure must be a non-empty array');
    }

    // Check for duplicate ordinals
    const ordinals = structure.map((t) => t.ordinal);
    const uniqueOrdinals = new Set(ordinals);
    if (ordinals.length !== uniqueOrdinals.size) {
      throw new BadRequestException('structure contains duplicate ordinals');
    }

    // Validate that ordinals start from 1 and are sequential
    const sortedOrdinals = [...ordinals].sort((a, b) => a - b);
    for (let i = 0; i < sortedOrdinals.length; i++) {
      if (sortedOrdinals[i] !== i + 1) {
        throw new BadRequestException(
          'structure ordinals must start from 1 and be sequential',
        );
      }
    }

    // Validate term names are not empty
    for (const term of structure) {
      if (!term.name || term.name.trim() === '') {
        throw new BadRequestException('All terms must have a non-empty name');
      }
    }
  }

  /**
   * Validates that locked template preserves all existing terms (by ordinal)
   */
  private validateLockedTemplateStructure(
    existingStructure: Array<{ ordinal: number; name: string }>,
    newStructure: Array<{ ordinal: number; name: string }>,
  ): void {
    const existingOrdinals = new Set(existingStructure.map((t) => t.ordinal));
    const newOrdinals = new Set(newStructure.map((t) => t.ordinal));

    // Check if any existing terms were removed
    for (const existingTerm of existingStructure) {
      if (!newOrdinals.has(existingTerm.ordinal)) {
        throw new BadRequestException(
          `Cannot remove term with ordinal ${existingTerm.ordinal} from a locked template. Locked templates must preserve all existing terms.`,
        );
      }
    }
  }

  /**
   * Handles Prisma unique constraint errors and converts them to user-friendly messages
   */
  private handlePrismaUniqueError(error: any, fieldName: string): never {
    if (error?.code === 'P2002' && Array.isArray(error?.meta?.target)) {
      const target = error.meta.target as string[];
      if (target.includes(fieldName)) {
        throw new BadRequestException(
          `A term template with this ${fieldName} already exists for this school`,
        );
      }
    }
    throw error;
  }

  // Term templates
  async listTermTemplates(schoolId: string, adminUserId: string) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    const templates = await this.prisma.termTemplate.findMany({
      where: { school_id: schoolId },
      orderBy: { name: 'asc' },
      include: { term_template_items: { orderBy: { ordinal: 'asc' } } },
    });

    return templates.map((tpl: any) => {
      const mapped = (tpl.term_template_items || []).map((it: any) => ({
        id: it.id,
        ordinal: it.ordinal,
        name: it.name,
      }));
      return { ...tpl, structure: mapped };
    });
  }

  async createTermTemplate(
    schoolId: string,
    adminUserId: string,
    data: { name: string; structure: Array<{ ordinal: number; name: string }> },
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    this.validateTermStructure(data.structure);

    try {
      // Create template and persist term template items relationally
      const created = await this.prisma.$transaction(
        async (tx: any) => {
          const tpl = await tx.termTemplate.create({
            data: {
              school_id: schoolId,
              name: data.name.trim(),
            },
          });

          // Insert term items
          const items = data.structure.map((s) => ({
            term_template_id: tpl.id,
            ordinal: s.ordinal,
            name: s.name.trim(),
          }));
          if (items.length > 0) {
            await tx.termTemplateItem.createMany({ data: items });
          }

          // return template with items
          return tx.termTemplate.findUnique({
            where: { id: tpl.id },
            include: { term_template_items: { orderBy: { ordinal: 'asc' } } },
          });
        },
      );
      // Map items into a `structure` shape for compatibility
      const mapped =
        created.term_template_items?.map((it: any) => ({
          ordinal: it.ordinal,
          name: it.name,
        })) || [];
      return { ...created, structure: mapped };
    } catch (e: any) {
      this.handlePrismaUniqueError(e, 'name');
    }
  }

  async updateTermTemplate(
    id: string,
    adminUserId: string,
    data: {
      name?: string;
      structure?: Array<{ ordinal: number; name: string }>;
    },
  ) {
    const tpl = await this.prisma.termTemplate.findUnique({
      where: { id },
    });
    if (!tpl) throw new NotFoundException('Term template not found');

    await this.assertIsAdminOfSchool(tpl.school_id, adminUserId);

    const updateData: any = {};

    // Handle name update - only check for duplicates if name actually changed
    if (data.name !== undefined) {
      const trimmedName = data.name.trim();
      if (trimmedName !== tpl.name) {
        const existing = await this.prisma.termTemplate.findUnique({
          where: {
            school_id_name: { school_id: tpl.school_id, name: trimmedName },
          },
        });
        if (existing) {
          throw new BadRequestException(
            'A term template with this name already exists for this school',
          );
        }
        updateData.name = trimmedName;
      }
    }

    // Handle structure update
    if (data.structure !== undefined) {
      const structure = data.structure;
      this.validateTermStructure(structure);

      // Load existing items to validate against (locked templates must preserve ordinals)
      const existingItems = await this.prisma.termTemplateItem.findMany({
        where: { term_template_id: tpl.id },
        orderBy: { ordinal: 'asc' },
      });
      const existingStructure: Array<{ ordinal: number; name: string }> =
        existingItems.map((it: any) => ({
          ordinal: it.ordinal,
          name: it.name,
        }));
      if (tpl.is_locked) {
        this.validateLockedTemplateStructure(existingStructure, data.structure);
      }

      // Change terms in place, matched by ordinal, so their ids (which years, assessments,
      // report cards and invoices point at) stay the same.
      const byOrdinal = new Map(existingItems.map((it: any) => [it.ordinal, it]));
      const added = data.structure.filter((s) => !byOrdinal.has(s.ordinal));
      const removed = existingItems.filter((it: any) => !structure.some((s) => s.ordinal === it.ordinal));
      if (tpl.is_locked && added.length) {
        throw new BadRequestException(
          'Terms cannot be added to a template that academic years use, because each year would need dates for the new term. Create a new template instead.',
        );
      }
      await this.prisma.$transaction(async (tx: any) => {
        for (const s of structure) {
          const it = byOrdinal.get(s.ordinal);
          if (it && it.name !== s.name.trim()) {
            await tx.termTemplateItem.update({ where: { id: it.id }, data: { name: s.name.trim() } });
          }
        }
        if (removed.length) {
          await tx.termTemplateItem.deleteMany({ where: { id: { in: removed.map((it: any) => it.id) } } });
        }
        if (added.length) {
          await tx.termTemplateItem.createMany({
            data: added.map((s) => ({ term_template_id: tpl.id, ordinal: s.ordinal, name: s.name.trim() })),
          });
        }
      });
    }

    if (Object.keys(updateData).length === 0 && data.structure === undefined) {
      throw new BadRequestException('No fields to update');
    }

    try {
      if (Object.keys(updateData).length) {
        await this.prisma.termTemplate.update({
          where: { id },
          data: updateData,
        });
      }

      const updated = await this.prisma.termTemplate.findUnique({
        where: { id },
        include: { term_template_items: { orderBy: { ordinal: 'asc' } } },
      });
      const mapped =
        updated?.term_template_items?.map((it: any) => ({
          ordinal: it.ordinal,
          name: it.name,
        })) || [];
      return { ...updated, structure: mapped };
    } catch (e: any) {
      this.handlePrismaUniqueError(e, 'name');
    }
  }

  async lockTemplate(id: string, adminUserId: string) {
    const tpl = await this.prisma.termTemplate.findUnique({
      where: { id },
    });
    if (!tpl) throw new NotFoundException('Term template not found');

    await this.assertIsAdminOfSchool(tpl.school_id, adminUserId);

    if (tpl.is_locked) {
      throw new BadRequestException('Template is already locked');
    }

    return this.prisma.termTemplate.update({
      where: { id },
      data: { is_locked: true },
    });
  }

  async getTermTemplate(id: string, adminUserId: string) {
    const tpl = await this.prisma.termTemplate.findUnique({
      where: { id },
      include: { term_template_items: { orderBy: { ordinal: 'asc' } } },
    });
    if (!tpl) throw new NotFoundException('Term template not found');

    await this.assertIsAdminOfSchool(tpl.school_id, adminUserId);
    const mapped =
      tpl.term_template_items?.map((it: any) => ({
        id: it.id,
        ordinal: it.ordinal,
        name: it.name,
      })) || [];
    return { ...tpl, structure: mapped };
  }

  async deleteTermTemplate(id: string, adminUserId: string) {
    const tpl = await this.prisma.termTemplate.findUnique({
      where: { id },
    });
    if (!tpl) throw new NotFoundException('Term template not found');

    await this.assertIsAdminOfSchool(tpl.school_id, adminUserId);

    if (tpl.is_locked) {
      throw new BadRequestException('Cannot delete a locked template');
    }

    const inUse = await this.prisma.academicYear.findFirst({
      where: { term_template_id: id },
      select: { id: true },
    });
    if (inUse) {
      throw new BadRequestException(
        'Cannot delete template in use by academic years',
      );
    }

    return this.prisma.termTemplate.delete({ where: { id } });
  }

  // Years
  async listYears(schoolId: string, adminUserId: string) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);
    return this.prisma.academicYear.findMany({
      where: { school_id: schoolId },
      orderBy: { start_date: 'desc' },
      include: {
        term_template: {
          select: {
            id: true,
            name: true,
            is_locked: true,
          },
        },
      },
    });
  }

  async createYear(
    schoolId: string,
    adminUserId: string,
    data: {
      name: string;
      terms?: Array<{ termId: string; startDate: Date; endDate: Date }>;
      startDate?: Date;
      endDate?: Date;
      termTemplateId: string;
    },
  ) {
    await this.assertIsAdminOfSchool(schoolId, adminUserId);

    const tpl = await this.prisma.termTemplate.findUnique({
      where: { id: data.termTemplateId },
      include: { term_template_items: { orderBy: { ordinal: 'asc' } } },
    });
    if (!tpl) throw new NotFoundException('Term template not found');
    if (tpl.school_id !== schoolId)
      throw new ForbiddenException('Template not accessible for this school');
    const items = tpl.term_template_items;
    if (!items.length) throw new BadRequestException('This term template has no terms');

    // Term dates, in template order. The year's dates come from them.
    let ranges: TermRange[];
    if (data.terms?.length) {
      const byId = new Map(data.terms.map((t) => [t.termId, t]));
      if (byId.size !== data.terms.length || data.terms.some((t) => !items.some((it) => it.id === t.termId))) {
        throw new BadRequestException("Terms must be this template's terms, each listed once");
      }
      const missing = items.filter((it) => !byId.has(it.id));
      if (missing.length) {
        throw new BadRequestException(`Give dates for every term: ${missing.map((m) => m.name).join(', ')}`);
      }
      ranges = items.map((it) => ({ start: byId.get(it.id)!.startDate, end: byId.get(it.id)!.endDate }));
    } else {
      if (!data.startDate || !data.endDate) {
        throw new BadRequestException('Give the dates of each term');
      }
      if (data.startDate >= data.endDate) {
        throw new BadRequestException('Start Date must be before End Date');
      }
      ranges = splitEvenly(data.startDate, data.endDate, items.length);
    }
    const problem = termRangesProblem(ranges.map((r, i) => ({ ...r, name: items[i].name })));
    if (problem) throw new BadRequestException(problem);
    const yearRange = yearRangeOf(ranges);

    // Check if template is locked (shouldn't prevent creation, but good to know)
    if (tpl.is_locked) {
      // Template is already locked, which is fine
    }

    // Check for duplicate year name in school
    const existingYear = await this.prisma.academicYear.findUnique({
      where: {
        school_id_name: { school_id: schoolId, name: data.name.trim() },
      },
    });
    if (existingYear) {
      throw new BadRequestException(
        'An academic year with this name already exists for this school',
      );
    }

    // Note: Overlapping academic years are allowed in rare cases (e.g., transition periods,
    // special programs, or administrative needs). No validation is enforced to prevent overlaps.

    // Create the year and its dated terms. Term names and order come from the template.
    const created = await this.prisma.$transaction(async (tx) => {
      const year = await tx.academicYear.create({
        data: {
          school_id: schoolId,
          name: data.name.trim(),
          start_date: yearRange.start,
          end_date: yearRange.end,
          status: 'planned',
          term_template_id: data.termTemplateId,
          terms: {
            create: items.map((it, i) => ({
              term_template_item_id: it.id,
              start_date: ranges[i].start,
              end_date: ranges[i].end,
            })),
          },
        },
      });

      // Lock template if not already locked (auto-lock on first use)
      if (!tpl.is_locked) {
        await (tx as any).termTemplate.update({
          where: { id: tpl.id },
          data: { is_locked: true },
        });
      }

      return year;
    });
    return created;
  }

  async getYear(yearId: string, adminUserId: string) {
    const year = await this.prisma.academicYear.findUnique({
      where: { id: yearId },
      include: {
        term_template: {
          include: {
            term_template_items: { orderBy: { ordinal: 'asc' } },
          },
        },
      },
    });
    if (!year) throw new NotFoundException('Academic year not found');

    await this.assertIsAdminOfSchool(year.school_id, adminUserId);
    return {
      ...year,
      terms: await this.datedTerms(yearId),
    };
  }

  /**
   * A year's terms in template order. `id` is the template term's id (what
   * assessments, invoices and report cards point at); dates are this year's.
   */
  async datedTerms(yearId: string) {
    const rows = await this.prisma.academicYearTerm.findMany({
      where: { academic_year_id: yearId },
      include: { term_template_item: { select: { id: true, ordinal: true, name: true } } },
      orderBy: { term_template_item: { ordinal: 'asc' } },
    });
    return rows.map((r) => ({
      id: r.term_template_item.id,
      ordinal: r.term_template_item.ordinal,
      name: r.term_template_item.name,
      startDate: r.start_date,
      endDate: r.end_date,
    }));
  }

  /**
   * Changes one term's dates in a year. The terms must stay in order without
   * overlapping; the year's dates follow the first and last terms.
   */
  async updateYearTerm(
    yearId: string,
    termId: string,
    adminUserId: string,
    dates: { startDate: Date; endDate: Date },
  ) {
    const year = await this.prisma.academicYear.findUnique({ where: { id: yearId } });
    if (!year) throw new NotFoundException('Academic year not found');
    await this.assertIsAdminOfSchool(year.school_id, adminUserId);
    if (year.status === 'closed') throw new BadRequestException("A closed year's terms can't be changed");

    const terms = await this.datedTerms(yearId);
    const i = terms.findIndex((t) => t.id === termId);
    if (i === -1) throw new NotFoundException('Term not found in this academic year');

    const ranges = terms.map((t, k) =>
      k === i ? { name: t.name, start: dates.startDate, end: dates.endDate } : { name: t.name, start: t.startDate, end: t.endDate },
    );
    const problem = termRangesProblem(ranges);
    if (problem) throw new BadRequestException(problem);
    const yr = yearRangeOf(ranges);

    await this.prisma.$transaction([
      this.prisma.academicYearTerm.update({
        where: { academic_year_id_term_template_item_id: { academic_year_id: yearId, term_template_item_id: termId } },
        data: { start_date: dates.startDate, end_date: dates.endDate },
      }),
      this.prisma.academicYear.update({
        where: { id: yearId },
        data: { start_date: yr.start, end_date: yr.end },
      }),
    ]);
    return this.datedTerms(yearId);
  }

  async listTerms(yearId: string, adminUserId: string) {
    const year = await this.prisma.academicYear.findUnique({
      where: { id: yearId },
      include: {
        term_template: {
          include: { term_template_items: { orderBy: { ordinal: 'asc' } } },
        },
      },
    });
    if (!year) throw new NotFoundException('Academic year not found');

    await this.assertIsAdminOfSchool(year.school_id, adminUserId);
    return this.datedTerms(yearId);
  }

  async updateYearStatus(
    yearId: string,
    adminUserId: string,
    status: 'planned' | 'active' | 'closed',
  ) {
    const year = await this.prisma.academicYear.findUnique({
      where: { id: yearId },
    });
    if (!year) throw new NotFoundException('Academic year not found');

    await this.assertIsAdminOfSchool(year.school_id, adminUserId);

    // Validate status transitions
    if (year.status === 'closed' && status !== 'closed') {
      throw new BadRequestException(
        'Cannot change status of a closed academic year',
      );
    }

    // Ensure only one ACTIVE academic year per school.
    // Note: This is an application-level guard. For full protection against race conditions,
    // consider adding a DB-level unique partial index on (school_id) where status = 'active'.
    if (status === 'active') {
      return this.prisma.$transaction(async (tx) => {
        const existingActive = await tx.academicYear.findFirst({
          where: {
            school_id: year.school_id,
            status: 'active',
            NOT: { id: yearId },
          },
          select: { id: true, name: true, start_date: true, end_date: true },
        });

        if (existingActive) {
          const now = new Date();
          const start: Date | null = existingActive.start_date as any;
          const end: Date | null = existingActive.end_date as any;

          // If the currently active year still covers today, prevent activation.
          if (start && end && now >= start && now <= end) {
            throw new BadRequestException(
              `Cannot activate this academic year because another year is currently active (${existingActive.name}) and its date range still includes today. Close the active year first.`,
            );
          }

          // Otherwise, the existing active year is out of its date range -> deactivate it
          await tx.academicYear.update({
            where: { id: existingActive.id },
            data: { status: 'closed' },
          });
        }

        return tx.academicYear.update({
          where: { id: yearId },
          data: { status },
        });
      });
    }

    return this.prisma.academicYear.update({
      where: { id: yearId },
      data: { status },
    });
  }
}
