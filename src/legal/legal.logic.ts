import { addMonths } from '../account-lifecycle/lifecycle.logic';
import { SCHOOL_DOCUMENTS, USER_DOCUMENTS, type LegalDocumentType } from './legal-documents';

/** Existing schools and users get this long, from a version's effective date, to accept it. */
export const GRACE_MONTHS = 1;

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
 * - Grace: a party that existed before the required version took effect has GRACE_MONTHS from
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
}): PartyStatus {
  const { types, reqs, docs, acceptedIds, createdAt, deadlineOverride, now } = params;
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
      let deadline: Date | null = createdAt < effective ? addMonths(effective, GRACE_MONTHS) : null;
      if (deadlineOverride && (!deadline || deadlineOverride > deadline)) deadline = deadlineOverride;
      outstanding.push({
        type,
        documentId: req.current.id,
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
