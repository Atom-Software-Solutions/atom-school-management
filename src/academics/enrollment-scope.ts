/**
 * Two different questions about a class, which used to share one filter:
 *
 * - "Who is in this class now?" — open, active placements only (the current class, the Promotions
 *   "to move" count, new-term work).
 * - "Who was in this class that year?" — everyone who attended it that year, including students
 *   since promoted, repeating the next year, or who completed it. Use this for anything about that
 *   year: its class list, results and class report cards, and its fees and invoices. Without it,
 *   promoting a class (e.g. after end-of-year exams) made its students vanish from that year's
 *   results and fees, although their marks and history were still there.
 *
 * Withdrawn or deleted placements are in neither.
 */
export const ATTENDED_STATUSES = ['active', 'promoted', 'retained', 'completed'];

export const IN_CLASS_NOW = { status: 'active', end_date: null, deleted_at: null } as const;

export const IN_CLASS_THAT_YEAR = { status: { in: ATTENDED_STATUSES }, deleted_at: null };

/**
 * "Who was in this class during this term?" — a placement counts when its dates overlap the
 * term's: it started by the term's end and hadn't ended before the term's start. A student who
 * joined in Term 2 isn't in Term 1, and one who left (withdrawn) after Term 1 still is in Term 1.
 *
 * Uses `AND`, so spread it into a where clause that has no `AND` of its own.
 */
export function inClassDuringTerm(term: { start_date: Date; end_date: Date }) {
  return {
    status: { in: [...ATTENDED_STATUSES, 'withdrawn'] },
    deleted_at: null,
    start_date: { lte: term.end_date },
    AND: [{ OR: [{ end_date: null }, { end_date: { gte: term.start_date } }] }],
  };
}

/** The term-aware filter when a term is chosen, otherwise everyone who attended that year. */
export function attendedFilter(term?: { start_date: Date; end_date: Date } | null) {
  return term ? inClassDuringTerm(term) : IN_CLASS_THAT_YEAR;
}
