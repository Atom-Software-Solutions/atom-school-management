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
