import { attendedFilter } from '../academics/enrollment-scope';
import { currentTermIndex } from '../academics/year-terms';
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { utcStartOfDay } from '../billing/invoice-generation.logic';
import { fillSeries, scopeMonths, yearToDateMonths } from './dashboard.logic';
import { BillingReportsService } from '../billing/billing-reports.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class DashboardService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly billingReports: BillingReportsService,
    ) { }

    // =========================================================================
    // Scoped dashboard (summary / finance / students). Metric definitions live
    // in DASHBOARD_IMPROVEMENT_IMPLEMENTATION_PLAN.md.
    // =========================================================================

    /**
     * Resolve and validate the reporting scope. The year must belong to the
     * school and the term to that year's term template. Default year: the
     * active one, else the one covering today, else the most recent by start.
     */
    async resolveScope(schoolId: string, yearId?: string, termId?: string): Promise<DashboardScope> {
        const years = await this.prisma.academicYear.findMany({
            where: { school_id: schoolId },
            select: { id: true, name: true, status: true, start_date: true, end_date: true, term_template_id: true },
            orderBy: { start_date: 'desc' },
        });
        const now = new Date();
        const activeYear = years.find((y) => y.status?.toLowerCase() === 'active') ?? null;

        let year: (typeof years)[number] | null;
        if (yearId) {
            year = years.find((y) => y.id === yearId) ?? null;
            if (!year) throw new BadRequestException('Academic year does not belong to this school');
        } else {
            year = activeYear ?? years.find((y) => y.start_date <= now && y.end_date >= now) ?? years[0] ?? null;
        }

        let term: DashboardScope['term'] = null;
        if (termId) {
            if (!year) throw new BadRequestException('A term needs an academic year');
            const t = await this.prisma.academicYearTerm.findUnique({
                where: { academic_year_id_term_template_item_id: { academic_year_id: year.id, term_template_item_id: termId } },
                select: { start_date: true, end_date: true, term_template_item: { select: { id: true, name: true } } },
            });
            if (!t) throw new BadRequestException('Term does not belong to the selected academic year');
            term = { id: t.term_template_item.id, name: t.term_template_item.name, start_date: t.start_date, end_date: t.end_date };
        } else if (!yearId && year && year.start_date <= now && now <= year.end_date) {
            // Opening the dashboard with nothing chosen: the term that's on today (in a holiday, the next one).
            // Choosing a year (or "Whole year") sends yearId, which shows the whole year.
            const dated = await this.prisma.academicYearTerm.findMany({
                where: { academic_year_id: year.id },
                orderBy: { term_template_item: { ordinal: 'asc' } },
                select: { start_date: true, end_date: true, term_template_item: { select: { id: true, name: true } } },
            });
            const i = currentTermIndex(dated.map((d) => ({ start: d.start_date, end: d.end_date })), now);
            if (i >= 0) {
                const d = dated[i];
                term = { id: d.term_template_item.id, name: d.term_template_item.name, start_date: d.start_date, end_date: d.end_date };
            }
        }

        // The year's terms feed the dashboard's term picker, under the dashboard's own access rules.
        const terms = year
            ? await this.prisma.termTemplateItem.findMany({
                where: { term_template_id: year.term_template_id },
                orderBy: { ordinal: 'asc' },
                select: { id: true, name: true, ordinal: true },
            })
            : [];

        return {
            year: year && { id: year.id, name: year.name, status: year.status, start_date: year.start_date, end_date: year.end_date },
            term,
            terms,
            has_active_year: !!activeYear,
            has_any_year: years.length > 0,
        };
    }

    /** Cards and actionable alerts. */
    async getSummary(schoolId: string, yearId?: string, termId?: string) {
        const scope = await this.resolveScope(schoolId, yearId, termId);
        const now = new Date();
        const since30 = new Date(utcStartOfDay(now).getTime() - 29 * DAY_MS);
        const activeEnrollment = scope.year
            ? { academic_year_id: scope.year.id, ...attendedFilter(scope.term) }
            : null;

        const [students, enrolled, classes, guardians, admins, sent, failed, finance] = await Promise.all([
            this.prisma.student.count({ where: { school_id: schoolId, is_active: true, deleted_at: null } }),
            activeEnrollment
                ? this.prisma.student.count({
                    where: { school_id: schoolId, is_active: true, deleted_at: null, enrollments: { some: activeEnrollment } },
                })
                : Promise.resolve(null),
            activeEnrollment
                ? this.prisma.classroomDefinition.count({
                    where: { school_id: schoolId, is_archived: false, enrollments: { some: activeEnrollment } },
                })
                : Promise.resolve(null),
            this.prisma.guardian.count({ where: { school_id: schoolId } }),
            this.prisma.user.count({
                where: { is_active: true, deleted_at: null, adminOf: { some: { school_id: schoolId, role: Role.SCHOOL_ADMIN } } },
            }),
            this.prisma.guardianMessage.count({ where: { school_id: schoolId, status: 'sent', created_at: { gte: since30 } } }),
            this.prisma.guardianMessage.count({ where: { school_id: schoolId, status: 'failed', created_at: { gte: since30 } } }),
            scope.year
                ? this.billingReports.summary(schoolId, { academicYearId: scope.year.id, termId: scope.term?.id })
                : Promise.resolve(null),
        ]);

        const alerts: DashboardAlert[] = [];
        const scopeLabel = scope.term ? `${scope.term.name}, ${scope.year!.name}` : scope.year?.name ?? '';
        const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
        if (!scope.has_any_year) {
            alerts.push({ type: 'no_academic_year', severity: 'warning', title: 'No academic years', message: 'Set up an academic year to enroll students and bill fees.', link: '/academic-structure' });
        } else if (!scope.has_active_year) {
            alerts.push({ type: 'no_active_year', severity: 'warning', title: 'No active academic year', message: `Showing ${scope.year?.name}. Mark the current year as active.`, link: '/academic-structure' });
        }
        if (finance && finance.overdue.count > 0) {
            alerts.push({ type: 'overdue_invoices', severity: 'critical', title: 'Overdue invoices', count: finance.overdue.count, amount: finance.overdue.amount, currency: finance.currency, message: `${plural(finance.overdue.count, 'invoice')} past due (${scopeLabel}).`, link: '/billing/invoices' });
        }
        if (finance && finance.due_next_14_days.count > 0) {
            alerts.push({ type: 'due_soon', severity: 'info', title: 'Due in the next 14 days', count: finance.due_next_14_days.count, amount: finance.due_next_14_days.amount, currency: finance.currency, message: `${plural(finance.due_next_14_days.count, 'invoice')} fall due soon (${scopeLabel}).`, link: '/billing/invoices' });
        }
        if (finance && finance.draft_count > 0) {
            alerts.push({ type: 'draft_invoices', severity: 'info', title: 'Draft invoices not issued', count: finance.draft_count, message: `${plural(finance.draft_count, 'draft invoice')} waiting to be issued (${scopeLabel}).`, link: '/billing/invoices' });
        }
        if (failed > 0) {
            alerts.push({ type: 'failed_messages', severity: 'warning', title: 'Guardian messages failed', count: failed, message: `${plural(failed, 'message')} failed to send in the last 30 days.`, link: '/guardians' });
        }

        return {
            generated_at: now.toISOString(),
            scope,
            students: { active_records: students, enrolled_in_year: enrolled, classes_with_enrollment: classes },
            guardians: { total: guardians },
            school_admins: admins,
            messages_last_30_days: { sent, failed, since: since30.toISOString() },
            finance,
            alerts,
        };
    }

    /** Chart 3 (billed vs collected by month) and chart 4 (invoice statuses). */
    async getFinanceCharts(schoolId: string, yearId?: string, termId?: string) {
        const scope = await this.resolveScope(schoolId, yearId, termId);
        const school = await this.prisma.school.findUnique({ where: { id: schoolId }, select: { currency: true } });
        const currency = school?.currency ?? 'UGX';
        if (!scope.year) return { generated_at: new Date().toISOString(), scope, currency, monthly: [], statuses: [] };

        const y = scope.year.id;
        const t = scope.term?.id ?? null;
        const [billedRows, collectedRows, statusRows] = await Promise.all([
            // Billed: in-scope issued/partially paid/paid invoices by issue month.
            this.prisma.$queryRaw<Array<{ month: string; value: string }>>`
                SELECT to_char(date_trunc('month', i.issue_date), 'YYYY-MM') AS month, SUM(i.total_amount)::text AS value
                FROM payment_mgt."Invoice" i
                WHERE i.school_id = ${schoolId} AND i.academic_year_id = ${y}
                  AND (${t}::text IS NULL OR i.term_template_item_id = ${t})
                  AND i.status::text IN ('ISSUED', 'PARTIALLY_PAID', 'PAID') AND i.issue_date IS NOT NULL
                GROUP BY 1`,
            // Collected: completed payments against those same invoices, by received month.
            // Σ equals Σ amount_paid in BillingReportsService.summary.
            this.prisma.$queryRaw<Array<{ month: string; value: string }>>`
                SELECT to_char(date_trunc('month', COALESCE(p.received_at, p.created_at)), 'YYYY-MM') AS month, SUM(p.amount)::text AS value
                FROM payment_mgt."Payment" p
                JOIN payment_mgt."Invoice" i ON i.id = p.invoice_id
                WHERE i.school_id = ${schoolId} AND i.academic_year_id = ${y}
                  AND (${t}::text IS NULL OR i.term_template_item_id = ${t})
                  AND i.status::text IN ('ISSUED', 'PARTIALLY_PAID', 'PAID') AND p.status = 'COMPLETED'
                GROUP BY 1`,
            this.prisma.invoice.groupBy({
                by: ['status'],
                where: { school_id: schoolId, academic_year_id: y, ...(t && { term_template_item_id: t }) },
                _count: true,
            }),
        ]);

        const start = scope.term?.start_date ?? scope.year.start_date;
        const end = scope.term?.end_date ?? scope.year.end_date;
        const keys = scopeMonths(start, end, new Date(), [...billedRows, ...collectedRows].map((r) => r.month));
        const billed = fillSeries(keys, billedRows, '0');
        const collected = new Map(fillSeries(keys, collectedRows, '0').map((r) => [r.month, r.value]));
        const counts = new Map<string, number>(statusRows.map((s) => [s.status as string, s._count]));

        return {
            generated_at: new Date().toISOString(),
            scope,
            currency,
            monthly: billed.map((b) => ({
                month: b.month,
                billed: new Prisma.Decimal(b.value).toFixed(2),
                collected: new Prisma.Decimal(collected.get(b.month) ?? '0').toFixed(2),
            })),
            // All statuses, drafts and cancelled included; the UI caption says so.
            statuses: INVOICE_STATUS_ORDER.map((status) => ({ status, count: counts.get(status) ?? 0 })),
        };
    }

    /** Chart 1 (registrations, calendar year to date) and chart 2 (enrollment by class). */
    async getStudentCharts(schoolId: string, yearId?: string, termId?: string) {
        const scope = await this.resolveScope(schoolId, yearId, termId);
        const now = new Date();
        const window = yearToDateMonths(now);

        const [regRows, byClass] = await Promise.all([
            this.prisma.$queryRaw<Array<{ month: string; value: number }>>`
                SELECT to_char(date_trunc('month', s.created_at), 'YYYY-MM') AS month, COUNT(*)::int AS value
                FROM student_mgt."Student" s
                WHERE s.school_id = ${schoolId} AND s.is_active = true AND s.deleted_at IS NULL
                  AND s.created_at >= ${window.from} AND s.created_at < ${window.toExclusive}
                GROUP BY 1`,
            scope.year
                ? this.prisma.studentEnrollment.groupBy({
                    by: ['classroom_definition_id'],
                    where: {
                        academic_year_id: scope.year.id,
                        ...attendedFilter(scope.term),
                        student: { school_id: schoolId, is_active: true, deleted_at: null },
                    },
                    _count: { student_id: true },
                })
                : Promise.resolve([] as Array<{ classroom_definition_id: string; _count: { student_id: number } }>),
        ]);

        // Streams count under their parent class (S1 East + S1 West → Senior 1)
        const placed = byClass.length
            ? await this.prisma.classroomDefinition.findMany({
                where: { school_id: schoolId, id: { in: byClass.map((c) => c.classroom_definition_id) } },
                select: { id: true, name: true, ordinal: true, parent_id: true },
            })
            : [];
        const parentIds = [...new Set(placed.map((c) => c.parent_id).filter((id): id is string => !!id))];
        const parents = parentIds.length
            ? await this.prisma.classroomDefinition.findMany({
                where: { school_id: schoolId, id: { in: parentIds } },
                select: { id: true, name: true, ordinal: true },
            })
            : [];
        const parentById = new Map(parents.map((c) => [c.id, c]));
        const topOf = new Map(placed.map((c) => [c.id, (c.parent_id && parentById.get(c.parent_id)) || c]));
        const totals = new Map<string, { cls: { id: string; name: string; ordinal: number }; students: number }>();
        for (const c of byClass) {
            const top = topOf.get(c.classroom_definition_id);
            if (!top) continue;
            const t = totals.get(top.id) ?? { cls: top, students: 0 };
            t.students += c._count.student_id;
            totals.set(top.id, t);
        }

        return {
            generated_at: now.toISOString(),
            scope,
            registrations: {
                from: window.from.toISOString(),
                to_exclusive: window.toExclusive.toISOString(),
                months: fillSeries(window.keys, regRows, 0).map((r) => ({ month: r.month, count: r.value })),
            },
            enrollment_by_class: [...totals.values()]
                .map(({ cls, students }) => ({ classroom_id: cls.id, name: cls.name, ordinal: cls.ordinal, students }))
                .sort((a, b) => a.ordinal - b.ordinal || a.name.localeCompare(b.name)),
        };
    }
}

const DAY_MS = 86_400_000;
const INVOICE_STATUS_ORDER = ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'] as const;

export interface DashboardScope {
    year: { id: string; name: string; status: string; start_date: Date; end_date: Date } | null;
    term: { id: string; name: string; start_date: Date; end_date: Date } | null;
    terms: Array<{ id: string; name: string; ordinal: number }>;
    has_active_year: boolean;
    has_any_year: boolean;
}

export interface DashboardAlert {
    type: string;
    severity: 'critical' | 'warning' | 'info';
    title: string;
    message: string;
    link: string;
    count?: number;
    amount?: string;
    currency?: string;
}
