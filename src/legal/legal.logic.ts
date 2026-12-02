import { SCHOOL_DOCUMENTS, USER_DOCUMENTS, type LegalDocumentType } from './legal-documents';

/** Default grace, in days, when TERMS_GRACE_DAYS isn't set in .env. */
export const DEFAULT_GRACE_DAYS = 30;

/**
 * Days existing schools and users get, from a version's effective date, to accept it.
 * Set with TERMS_GRACE_DAYS in .env (0 = no grace, useful for testing the block).
 */
export function graceDaysFromEnv(value: string | undefined = process.env.TERMS_GRACE_DAYS): number {
  if (value === undefined || value.trim() === '') return DEFAULT_GRACE_DAYS;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_GRACE_DAYS;
}

const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 24 * 60 * 60 * 1000);

export interface PublishedDoc {
  id: string;
  type: LegalDocumentType;
  version: string;
  title: string;
  is_material: boolean;
  /** When it applies; null = from publication */
  effective_at: Date | null;
  published_at: Date;
  subprocessors: string[];
  change_summary: string | null;
}

export interface Requirement {
  /** The current version: what an acceptance must be for */
  current: PublishedDoc;
  /** The latest material version: accepting this one or any later one satisfies the requirement */
  required: PublishedDoc;
}

export interface Outstanding {
  type: LegalDocumentType;
  /** The version to accept (always the current one) */
  documentId: string;
  version: string;
  title: string;
  changeSummary: string | null;
  /** When the required version took effect */
  effectiveAt: Date;
  /** Accept by this date; null = must accept now (no grace) */
  deadline: Date | null;
}

export interface PartyStatus {
  /** Material documents still to accept */
  outstanding: Outstanding[];
  /** Minor updates since the accepted version: show a notice, no acceptance needed */
  notices: { type: LegalDocumentType; version: string; title: string; changeSummary: string | null }[];
  /** True when access must be blocked until accepted (a deadline has passed or there's no grace) */
  blocked: boolean;
  /** Earliest deadline among outstanding documents still in grace */
  deadline: Date | null;
}

const effectiveDate = (d: PublishedDoc) => d.effective_at ?? d.published_at;

/**
 * Current and required version per document type. Only versions in effect at `now` count;
 * among those the newest is current, and the newest material one is required.
 */
export function requirements(docs: PublishedDoc[], now: Date): Map<LegalDocumentType, Requirement> {
  const inEffect = docs
    .filter((d) => effectiveDate(d) <= now)
    .sort((a, b) => effectiveDate(a).getTime() - effectiveDate(b).getTime() || a.version.localeCompare(b.version));
  const out = new Map<LegalDocumentType, Requirement>();
  for (const d of inEffect) {
    const prev = out.get(d.type);
    out.set(d.type, { current: d, required: d.is_material || !prev ? d : prev.required });
  }
  return out;
}

/**
 * What a school or user still has to accept.
 * - Satisfied by accepting the required version or any later one.
 * - Grace: a party that existed before the required version took effect has `graceDays` from
 *   that date (or until `deadlineOverride`, if later: support can extend). A newer party has no
 *   grace: it accepts when it signs up.
 */
export function partyStatus(params: {
  types: LegalDocumentType[];
  reqs: Map<LegalDocumentType, Requirement>;
  docs: PublishedDoc[];
  acceptedIds: Set<string>;
  createdAt: Date;
  deadlineOverride?: Date | null;
  now: Date;
  /** Defaults to TERMS_GRACE_DAYS from .env */
  graceDays?: number;
}): PartyStatus {
  const { types, reqs, docs, acceptedIds, createdAt, deadlineOverride, now } = params;
  const graceDays = params.graceDays ?? graceDaysFromEnv();
  const outstanding: Outstanding[] = [];
  const notices: PartyStatus['notices'] = [];

  for (const type of types) {
    const req = reqs.get(type);
    if (!req) continue;
    const later = docs.filter(
      (d) => d.type === type && effectiveDate(d) >= effectiveDate(req.required) && effectiveDate(d) <= now,
    );
    const accepted = later.filter((d) => acceptedIds.has(d.id));
    if (accepted.length === 0) {
      const effective = effectiveDate(req.required);
      let deadline: Date | null = createdAt < effective ? addDays(effective, graceDays) : null;
      if (deadlineOverride && (!deadline || deadlineOverride > deadline)) deadline = deadlineOverride;
      outstanding.push({
        type,
        documentId: req.current.id,
        effectiveAt: effective,
        version: req.current.version,
        title: req.current.title,
        changeSummary: req.current.change_summary,
        deadline,
      });
    } else if (!acceptedIds.has(req.current.id)) {
      notices.push({
        type,
        version: req.current.version,
        title: req.current.title,
        changeSummary: req.current.change_summary,
      });
    }
  }

  const blocked = outstanding.some((o) => !o.deadline || o.deadline <= now);
  const inGrace = outstanding.map((o) => o.deadline).filter((d): d is Date => !!d && d > now);
  const deadline = inGrace.length ? new Date(Math.min(...inGrace.map((d) => d.getTime()))) : null;
  return { outstanding, notices, blocked, deadline };
}

export const schoolStatus = (p: Omit<Parameters<typeof partyStatus>[0], 'types'>) =>
  partyStatus({ ...p, types: SCHOOL_DOCUMENTS });
export const userStatus = (p: Omit<Parameters<typeof partyStatus>[0], 'types'>) =>
  partyStatus({ ...p, types: USER_DOCUMENTS });

/**
 * Routes that stay open while terms are outstanding: signing in and out, the terms
 * themselves, your own profile and support. `path` is without the /api prefix.
 */
export function isTermsExempt(path: string): boolean {
  const p = path.replace(/^\/api(?=\/|$)/, '').split('?')[0];
  if (/^\/(auth|legal)(\/|$)/.test(p)) return true;
  if (/^\/support\/tickets(\/|$)/.test(p)) return true;
  return false;
}

/** Acceptances must be for exactly the current versions of the given document types. */
export function staleAcceptance(
  types: LegalDocumentType[],
  reqs: Map<LegalDocumentType, Requirement>,
  documentIds: string[],
): string | null {
  const current = types.map((t) => reqs.get(t)?.current).filter((d): d is PublishedDoc => !!d);
  if (current.length === 0) return 'There are no terms to accept right now.';
  const given = new Set(documentIds);
  const missing = current.filter((d) => !given.has(d.id));
  if (missing.length) {
    return `Please accept the current version of: ${missing.map((d) => d.title).join(', ')}. The page may be out of date; reload it.`;
  }
  const allowed = new Set(current.map((d) => d.id));
  if (documentIds.some((id) => !allowed.has(id))) return 'Some of these documents are not the current version. Reload the page.';
  return null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const utcDay = (d: Date) => Math.floor(d.getTime() / DAY_MS);

export type ReminderKind = 'first' | 'week' | 'final';

/**
 * Which reminder (if any) the daily job sends today for terms in grace: on the day they take
 * effect, 7 days before the deadline, and on the deadline day. Counted in whole UTC days so a
 * once-a-day job sends each one once.
 */
export function reminderKind(now: Date, effectiveAt: Date, deadline: Date | null): ReminderKind | null {
  if (!deadline) return null;
  const today = utcDay(now);
  const due = utcDay(deadline);
  if (today > due) return null;
  if (today === due) return 'final';
  if (due - today === 7) return 'week';
  if (today === utcDay(effectiveAt)) return 'first';
  return null;
}
