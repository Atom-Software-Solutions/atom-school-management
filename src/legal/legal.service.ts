import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';
import { SCHOOL_DOCUMENTS, USER_DOCUMENTS, type LegalDocumentType } from './legal-documents';
import {
  reminderKind,
  isTermsExempt,
  requirements,
  schoolStatus,
  staleAcceptance,
  userStatus,
  type PartyStatus,
  type PublishedDoc,
} from './legal.logic';

/** Roles that accept terms. Support (SUPER_ADMIN) works for Atom; parents and students never log in. */
const ACCEPTING_ROLES = ['SCHOOL_ADMIN', 'TEACHER', 'BURSAR'];
const CACHE_MS = 60_000;

export const TERMS_NOT_ACCEPTED = 'TERMS_NOT_ACCEPTED';

export interface LegalActor {
  id: string;
  /** Role at the acting school (or the account role when there's no school) */
  role: string;
  /** The account's own role (SUPER_ADMIN, SCHOOL_ADMIN...) */
  accountRole?: string;
  createdAt: Date;
  schoolId: string | null;
  email?: string;
  firstName?: string;
}

export interface AcceptanceMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export interface SchoolAcceptanceInput {
  documentIds: string[];
  signatoryName: string;
  signatoryTitle: string;
  confirmedAuthority: boolean;
}

export interface LegalStatus {
  /** Null when the person doesn't accept terms (support) or has no school */
  school: (PartyStatus & { schoolId: string; schoolName: string }) | null;
  user: PartyStatus | null;
  /** True when this person can accept the school's documents (School Admin there) */
  canAcceptForSchool: boolean;
  blocked: boolean;
}

@Injectable()
export class LegalService {
  private readonly logger = new Logger(LegalService.name);
  private cache: { at: number; docs: PublishedDoc[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  /** Published versions of every document (small; cached for a minute). */
  async publishedDocs(): Promise<PublishedDoc[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.docs;
    const rows = await this.prisma.legalDocument.findMany({
      where: { published_at: { not: null } },
      select: {
        id: true,
        type: true,
        version: true,
        title: true,
        is_material: true,
        effective_at: true,
        published_at: true,
        subprocessors: true,
        change_summary: true,
      },
    });
    const docs = rows as PublishedDoc[];
    this.cache = { at: Date.now(), docs };
    return docs;
  }

  /** Call after publishing a version. */
  clearCache() {
    this.cache = null;
  }

  /** Public: the current version of each document, with its text. */
  async currentDocuments(now = new Date()) {
    const reqs = requirements(await this.publishedDocs(), now);
    const ids = [...reqs.values()].map((r) => r.current.id);
    if (!ids.length) return [];
    return this.prisma.legalDocument.findMany({
      where: { id: { in: ids } },
      orderBy: { type: 'asc' },
      select: {
        id: true,
        type: true,
        version: true,
        title: true,
        content: true,
        change_summary: true,
        subprocessors: true,
        published_at: true,
        effective_at: true,
      },
    });
  }

  async status(actor: LegalActor, now = new Date()): Promise<LegalStatus> {
    const none: LegalStatus = { school: null, user: null, canAcceptForSchool: false, blocked: false };
    if (actor.accountRole === 'SUPER_ADMIN' || !ACCEPTING_ROLES.includes(actor.role)) return none;
    const docs = await this.publishedDocs();
    if (!docs.length) return none;
    const reqs = requirements(docs, now);

    const [userAccepted, school] = await Promise.all([
      this.prisma.userAgreement.findMany({ where: { user_id: actor.id }, select: { document_id: true } }),
      actor.schoolId
        ? this.prisma.school.findUnique({
            where: { id: actor.schoolId },
            select: {
              id: true,
              name: true,
              created_at: true,
              terms_deadline: true,
              agreements: { select: { document_id: true } },
            },
          })
        : null,
    ]);

    const user = userStatus({
      reqs,
      docs,
      acceptedIds: new Set(userAccepted.map((a) => a.document_id)),
      createdAt: actor.createdAt,
      // Existing users get the same grace as their school
      deadlineOverride: school?.terms_deadline ?? null,
      now,
    });
    const schoolPart = school
      ? {
          ...schoolStatus({
            reqs,
            docs,
            acceptedIds: new Set(school.agreements.map((a) => a.document_id)),
            createdAt: school.created_at,
            deadlineOverride: school.terms_deadline,
            now,
          }),
          schoolId: school.id,
          schoolName: school.name,
        }
      : null;

    return {
      school: schoolPart,
      user,
      canAcceptForSchool: !!school && actor.role === 'SCHOOL_ADMIN',
      blocked: user.blocked || !!schoolPart?.blocked,
    };
  }

  /**
   * Called on every authenticated request (JwtStrategy). Blocks with 403 TERMS_NOT_ACCEPTED
   * when the school or the user has terms past their deadline. Sign-in, the terms themselves
   * and support stay open.
   */
  async assertAccepted(actor: LegalActor, path: string) {
    if (isTermsExempt(path)) return;
    if (actor.accountRole === 'SUPER_ADMIN' || !ACCEPTING_ROLES.includes(actor.role)) return;
    if (!(await this.publishedDocs()).length) return;
    const s = await this.status(actor);
    if (!s.blocked) return;
    const schoolBlocked = !!s.school?.blocked;
    throw new ForbiddenException({
      code: TERMS_NOT_ACCEPTED,
      message: schoolBlocked
        ? s.canAcceptForSchool
          ? "Please review and accept Atom's terms for your school to continue."
          : "Your school admin needs to accept Atom's terms before you can continue."
        : "Please review and accept Atom's terms to continue.",
      details: {
        school: schoolBlocked,
        user: !!s.user?.blocked,
        canAcceptForSchool: s.canAcceptForSchool,
      },
    });
  }

  /**
   * Checks a school acceptance before it is recorded. Returns false when no school documents
   * are published (nothing to accept), true when `body` accepts exactly the current versions.
   * Throws when documents are published and `body` is missing or stale.
   */
  async validateSchoolAcceptance(body: SchoolAcceptanceInput | undefined | null): Promise<boolean> {
    const reqs = requirements(await this.publishedDocs(), new Date());
    if (!SCHOOL_DOCUMENTS.some((t) => reqs.has(t))) return false;
    if (!body) throw new BadRequestException("Please review and accept Atom's terms to create the school");
    if (body.confirmedAuthority !== true) {
      throw new BadRequestException('Please confirm you are authorised to accept these terms for the school');
    }
    if (!body.signatoryName?.trim() || !body.signatoryTitle?.trim()) {
      throw new BadRequestException('Please enter the name and title of the person accepting for the school');
    }
    const problem = staleAcceptance(SCHOOL_DOCUMENTS, reqs, body.documentIds);
    if (problem) throw new BadRequestException(problem);
    return true;
  }

  /** Records a validated school acceptance (inside the caller's transaction when given). */
  async recordSchoolAcceptance(
    params: { schoolId: string; actorId: string; body: SchoolAcceptanceInput; meta: AcceptanceMeta },
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    await db.schoolAgreement.createMany({
      data: params.body.documentIds.map((document_id) => ({
        school_id: params.schoolId,
        document_id,
        accepted_by: params.actorId,
        signatory_name: params.body.signatoryName.trim(),
        signatory_title: params.body.signatoryTitle.trim(),
        confirmed_authority: true,
        ip_address: params.meta.ip?.slice(0, 100) ?? null,
        user_agent: params.meta.userAgent?.slice(0, 500) ?? null,
      })),
      skipDuplicates: true,
    });
  }

  /** A School Admin accepts the school's documents for the school they're acting in. */
  async acceptForSchool(actor: LegalActor, body: SchoolAcceptanceInput, meta: AcceptanceMeta) {
    if (!actor.schoolId) throw new ForbiddenException('Select a school first');
    if (actor.role !== 'SCHOOL_ADMIN') throw new ForbiddenException("Only the school's admin can accept these terms");
    if (!(await this.validateSchoolAcceptance(body))) throw new BadRequestException('There are no terms to accept right now.');
    await this.recordSchoolAcceptance({ schoolId: actor.schoolId, actorId: actor.id, body, meta });
    await this.sendCopy(actor, body.documentIds);
    return this.status(actor);
  }

  /** After Create School: email the admin a copy of what they accepted. */
  async sendSchoolAcceptanceCopy(actor: { id: string; email?: string; firstName?: string; schoolId: string }, documentIds: string[]) {
    await this.sendCopy({ ...actor, role: 'SCHOOL_ADMIN', createdAt: new Date() }, documentIds);
  }

  /** Any staff user accepts the user-level documents. */
  async acceptForUser(actor: LegalActor, body: { documentIds: string[] }, meta: AcceptanceMeta) {
    if (actor.accountRole === 'SUPER_ADMIN' || !ACCEPTING_ROLES.includes(actor.role)) {
      throw new ForbiddenException('Your account does not need to accept these terms');
    }
    if (!(await this.validateUserAcceptance(body.documentIds, true))) {
      throw new BadRequestException('There are no terms to accept right now.');
    }
    await this.recordUserAcceptance({ userId: actor.id, schoolId: actor.schoolId ?? null, documentIds: body.documentIds, meta });
    return this.status(actor);
  }

  /**
   * Checks a user-level acceptance (Acceptable Use Policy, Privacy Policy) before it is recorded,
   * e.g. on Register or when an invited user sets their first password.
   * Returns false when there is nothing to record (no user documents published, or none given and
   * not `required`); true when `documentIds` are exactly the current versions. Throws otherwise.
   */
  async validateUserAcceptance(documentIds: string[] | undefined | null, required: boolean): Promise<boolean> {
    const reqs = requirements(await this.publishedDocs(), new Date());
    if (!USER_DOCUMENTS.some((t) => reqs.has(t))) return false;
    if (!documentIds?.length) {
      if (required) {
        throw new BadRequestException('Please accept the Acceptable Use Policy and confirm you have read the Privacy Policy.');
      }
      return false;
    }
    const problem = staleAcceptance(USER_DOCUMENTS, reqs, documentIds);
    if (problem) throw new BadRequestException(problem);
    return true;
  }

  /** Records a validated user-level acceptance (inside the caller's transaction when given). */
  async recordUserAcceptance(
    params: { userId: string; schoolId: string | null; documentIds: string[]; meta: AcceptanceMeta },
    tx?: Prisma.TransactionClient,
  ) {
    const db = tx ?? this.prisma;
    await db.userAgreement.createMany({
      data: params.documentIds.map((document_id) => ({
        user_id: params.userId,
        document_id,
        school_id: params.schoolId,
        ip_address: params.meta.ip?.slice(0, 100) ?? null,
        user_agent: params.meta.userAgent?.slice(0, 500) ?? null,
      })),
      skipDuplicates: true,
    });
  }

  /**
   * Has the school accepted (the current requirement for) a document? With `subprocessor`, the
   * accepted version must also list it, e.g. the assistant's data tools need a DPA listing Anthropic.
   */
  async schoolHasAccepted(schoolId: string, type: LegalDocumentType, subprocessor?: string, now = new Date()) {
    const docs = await this.publishedDocs();
    const req = requirements(docs, now).get(type);
    if (!req) return false;
    const eligible = docs.filter(
      (d) =>
        d.type === type &&
        (d.effective_at ?? d.published_at) >= (req.required.effective_at ?? req.required.published_at) &&
        (!subprocessor || d.subprocessors.some((s) => s.toLowerCase() === subprocessor.toLowerCase())),
    );
    if (!eligible.length) return false;
    const found = await this.prisma.schoolAgreement.findFirst({
      where: { school_id: schoolId, document_id: { in: eligible.map((d) => d.id) } },
      select: { id: true },
    });
    return !!found;
  }

  /**
   * Daily job: email School Admins of schools that still have terms to accept, on the day the
   * terms take effect, 7 days before the deadline and on the deadline day.
   */
  async sendDeadlineReminders(now = new Date()): Promise<number> {
    const docs = await this.publishedDocs();
    if (!docs.length) return 0;
    const reqs = requirements(docs, now);
    const schools = await this.prisma.school.findMany({
      where: { deleted_at: null, closed_at: null },
      select: {
        id: true,
        name: true,
        created_at: true,
        terms_deadline: true,
        agreements: { select: { document_id: true } },
        admins: {
          where: { role: 'SCHOOL_ADMIN', user: { deleted_at: null, is_active: true } },
          select: { user: { select: { email: true, first_name: true } } },
        },
      },
    });
    let sent = 0;
    for (const school of schools) {
      const st = schoolStatus({
        reqs,
        docs,
        acceptedIds: new Set(school.agreements.map((a) => a.document_id)),
        createdAt: school.created_at,
        deadlineOverride: school.terms_deadline,
        now,
      });
      const first = st.outstanding.find((o) => o.deadline);
      if (!first || !st.deadline) continue;
      const kind = reminderKind(now, first.effectiveAt, st.deadline);
      if (!kind) continue;
      const titles = st.outstanding.map((o) => o.title).join(' and ');
      const date = st.deadline.toDateString();
      const subject = {
        first: `Please review and accept Atom's updated terms by ${date}`,
        week: `7 days left to accept Atom's terms for ${school.name}`,
        final: `Today is the last day to accept Atom's terms for ${school.name}`,
      }[kind];
      for (const a of school.admins) {
        try {
          await this.email.sendEmail({
            to: a.user.email,
            subject,
            html: `<div style="font-family: Arial, sans-serif; max-width: 600px;">
              <p>Hello ${a.user.first_name},</p>
              <p>As a School Admin of <b>${school.name}</b>, please review and accept Atom's <b>${titles}</b> by <b>${date}</b>.</p>
              <p>Sign in to Atom and use <b>Review and accept</b> on the banner at the top of the page.${kind === 'final' ? ' After today, your school will not be able to use Atom until the terms are accepted. Your data is kept safe.' : ' Everything keeps working until then.'}</p>
              <p>Questions? Reply to this email or contact info.atomsoftware@gmail.com.</p>
            </div>`,
          });
          sent++;
        } catch (err) {
          this.logger.warn(`Could not send the terms reminder to an admin of ${school.id}: ${(err as Error).message}`);
        }
      }
    }
    return sent;
  }

  /** Support: evidence of who accepted what (optionally one school). */
  async acceptances(schoolId?: string) {
    const [schools, users] = await Promise.all([
      this.prisma.schoolAgreement.findMany({
        where: schoolId ? { school_id: schoolId } : {},
        orderBy: { accepted_at: 'desc' },
        take: 5000,
        include: {
          school: { select: { name: true, code: true } },
          document: { select: { type: true, version: true, content_hash: true } },
          acceptedBy: { select: { email: true } },
        },
      }),
      this.prisma.userAgreement.findMany({
        where: schoolId ? { school_id: schoolId } : {},
        orderBy: { accepted_at: 'desc' },
        take: 5000,
        include: {
          user: { select: { email: true, first_name: true, last_name: true } },
          document: { select: { type: true, version: true, content_hash: true } },
        },
      }),
    ]);
    return [
      ...schools.map((a) => ({
        kind: 'SCHOOL',
        school: a.school.name,
        school_code: a.school.code,
        document: a.document.type,
        version: a.document.version,
        content_hash: a.document.content_hash,
        accepted_by: a.acceptedBy?.email ?? '',
        signatory: `${a.signatory_name} (${a.signatory_title})`,
        accepted_at: a.accepted_at.toISOString(),
        ip_address: a.ip_address ?? '',
        user_agent: a.user_agent ?? '',
      })),
      ...users.map((a) => ({
        kind: 'USER',
        school: '',
        school_code: a.school_id ?? '',
        document: a.document.type,
        version: a.document.version,
        content_hash: a.document.content_hash,
        accepted_by: a.user.email,
        signatory: `${a.user.first_name} ${a.user.last_name}`,
        accepted_at: a.accepted_at.toISOString(),
        ip_address: a.ip_address ?? '',
        user_agent: a.user_agent ?? '',
      })),
    ];
  }

  /** Emails the person who accepted a copy for their records (never fails the acceptance). */
  private async sendCopy(actor: LegalActor, documentIds: string[]) {
    if (!actor.email) return;
    try {
      const docs = (await this.publishedDocs()).filter((d) => documentIds.includes(d.id));
      const school = actor.schoolId
        ? await this.prisma.school.findUnique({ where: { id: actor.schoolId }, select: { name: true } })
        : null;
      const list = docs.map((d) => `<li>${d.title}, version ${d.version}</li>`).join('');
      await this.email.sendEmail({
        to: actor.email,
        subject: `You accepted Atom's terms for ${school?.name ?? 'your school'}`,
        html: `<div style="font-family: Arial, sans-serif; max-width: 600px;">
          <p>Hello ${actor.firstName ?? ''},</p>
          <p>For your records: on ${new Date().toUTCString()} you accepted, on behalf of <b>${school?.name ?? 'your school'}</b>:</p>
          <ul>${list}</ul>
          <p>You can read them at any time in Atom. If you didn't do this, contact info.atomsoftware@gmail.com.</p>
        </div>`,
      });
    } catch (err) {
      this.logger.warn(`Could not email the school acceptance copy: ${(err as Error).message}`);
    }
  }
}
