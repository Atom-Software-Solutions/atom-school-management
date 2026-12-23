// The Guardians page: one page of guardians (searched, filtered and sorted on the server) and the
// students the school can't reach, so staff can fix contacts before messaging parents.
import { isUgandaMobile, toE164 } from '../sms/phone.logic';

/** Whether an SMS can reach this guardian, and if not, why. */
export type SmsStatus = 'ready' | 'opted_out' | 'no_phone' | 'not_mobile' | 'invalid';

export function smsStatus(g: { phone?: string | null; sms_opt_out?: boolean | null }): SmsStatus {
  if (!g.phone?.trim()) return 'no_phone';
  const e164 = toE164(g.phone);
  if (!e164) return 'invalid';
  // Ugandan landlines can't receive SMS; numbers abroad aren't sent to
  if (!isUgandaMobile(e164)) return 'not_mobile';
  if (g.sms_opt_out) return 'opted_out';
  return 'ready';
}

/** Contact filters on the guardian list */
export const CONTACT_FILTERS = ['all', 'no_email', 'no_sms'] as const;
export type ContactFilter = (typeof CONTACT_FILTERS)[number];

export const MAX_PAGE_SIZE = 100;

export interface DirectoryQuery {
  page: number;
  pageSize: number;
  search?: string;
  classIds?: string[];
  studentId?: string;
  contact: ContactFilter;
  sortDesc: boolean;
}

/** Reads the query string; anything odd falls back to the first page of 25. */
export function parseDirectoryQuery(q: Record<string, string | undefined>): Omit<DirectoryQuery, 'classIds'> & { classId?: string } {
  const int = (v: string | undefined, d: number) => {
    const n = Number.parseInt(v ?? '', 10);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  const contact = (CONTACT_FILTERS as readonly string[]).includes(q.contact ?? '') ? (q.contact as ContactFilter) : 'all';
  return {
    page: int(q.page, 1),
    pageSize: Math.min(int(q.pageSize, 25), MAX_PAGE_SIZE),
    search: q.search?.trim() || undefined,
    classId: q.classId?.trim() || undefined,
    studentId: q.studentId?.trim() || undefined,
    contact,
    sortDesc: q.sort === 'desc',
  };
}

/** The Prisma `where` for guardians of one school matching the query. */
export function directoryWhere(schoolId: string, q: DirectoryQuery, inClassNow: object) {
  const and: object[] = [{ school_id: schoolId }];
  if (q.search) {
    // "Jane Doe": every word must match the guardian or one of their students
    const words = q.search.split(/\s+/).filter(Boolean).slice(0, 5);
    for (const w of words) {
      const hw = { contains: w, mode: 'insensitive' as const };
      and.push({
        OR: [
          { first_name: hw },
          { last_name: hw },
          { email: hw },
          { phone: { contains: w.replace(/^0/, '') } },
          { students: { some: { student: { OR: [{ first_name: hw }, { last_name: hw }, { student_no: hw }, { reg_no: hw }] } } } },
        ],
      });
    }
  }
  if (q.studentId) and.push({ students: { some: { student_id: q.studentId } } });
  if (q.classIds?.length) {
    and.push({
      students: {
        some: { student: { deleted_at: null, enrollments: { some: { classroom_definition_id: { in: q.classIds }, ...inClassNow } } } },
      },
    });
  }
  if (q.contact === 'no_email') and.push({ OR: [{ email: null }, { email: '' }] });
  if (q.contact === 'no_sms') {
    // No phone, opted out, or not a Ugandan mobile (+2567…): stored phones are E.164
    and.push({ OR: [{ phone: null }, { phone: '' }, { sms_opt_out: true }, { NOT: { phone: { startsWith: '+2567' } } }] });
  }
  return { AND: and };
}

export interface CoverageStudent {
  id: string;
  first_name: string;
  last_name: string;
  student_no: string | null;
  className: string | null;
  guardians: Array<{ is_primary: boolean; guardian: { id: string; first_name: string; last_name: string; email: string | null } }>;
}

export interface CoverageRow {
  id: string;
  name: string;
  student_no: string | null;
  className: string | null;
  /** The guardians the student has, for picking a primary */
  guardians: Array<{ id: string; name: string }>;
}

/** Students no message can reach: no guardian, no primary guardian, or a primary without email. */
export function studentCoverage(students: CoverageStudent[], limit = 200) {
  const row = (s: CoverageStudent): CoverageRow => ({
    id: s.id,
    name: `${s.first_name} ${s.last_name}`.trim(),
    student_no: s.student_no,
    className: s.className,
    guardians: s.guardians.map((g) => ({ id: g.guardian.id, name: `${g.guardian.first_name} ${g.guardian.last_name}`.trim() })),
  });
  const noGuardian: CoverageRow[] = [];
  const noPrimary: CoverageRow[] = [];
  const primaryNoEmail: CoverageRow[] = [];
  for (const s of students) {
    if (!s.guardians.length) noGuardian.push(row(s));
    else {
      const primary = s.guardians.find((g) => g.is_primary);
      if (!primary) noPrimary.push(row(s));
      else if (!primary.guardian.email?.trim()) primaryNoEmail.push(row(s));
    }
  }
  const byName = (a: CoverageRow, b: CoverageRow) => a.name.localeCompare(b.name);
  const cap = (rows: CoverageRow[]) => ({ count: rows.length, students: rows.sort(byName).slice(0, limit) });
  return {
    totalStudents: students.length,
    noGuardian: cap(noGuardian),
    noPrimary: cap(noPrimary),
    primaryNoEmail: cap(primaryNoEmail),
  };
}
