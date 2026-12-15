// Term dates of one academic year. The year runs from the first term's start
// to the last term's end, so year dates are always derived from these ranges.

export type TermRange = { start: Date; end: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Checks term ranges given in template order. Returns a message for the first
 * problem, or null when they're fine. Gaps between terms (holidays) are allowed.
 */
export function termRangesProblem(ranges: Array<TermRange & { name: string }>): string | null {
  if (!ranges.length) return 'A year needs at least one term';
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i];
    if (Number.isNaN(r.start.getTime()) || Number.isNaN(r.end.getTime())) return `${r.name} needs a start and an end date`;
    if (r.start > r.end) return `${r.name} must start before it ends`;
    const prev = ranges[i - 1];
    if (prev && r.start <= prev.end) return `${r.name} must start after ${prev.name} ends`;
  }
  return null;
}

/** The year's dates: first term's start to last term's end. */
export function yearRangeOf(ranges: TermRange[]): TermRange {
  return { start: ranges[0].start, end: ranges[ranges.length - 1].end };
}

/**
 * Splits a date range evenly into `count` terms, each starting on a UTC day
 * boundary and ending the day before the next starts. The last term ends with
 * the range. Used when a year is created without term dates.
 */
export function splitEvenly(start: Date, end: Date, count: number): TermRange[] {
  const span = end.getTime() - start.getTime();
  const dayStart = (ms: number) => new Date(Math.floor(ms / DAY_MS) * DAY_MS);
  const starts = Array.from({ length: count }, (_, k) =>
    k === 0 ? start : dayStart(start.getTime() + (span * k) / count),
  );
  return starts.map((s, k) => ({
    start: s,
    end: k === count - 1 ? end : new Date(starts[k + 1].getTime() - DAY_MS),
  }));
}

/**
 * The term that's on today, or during a holiday the next one. After the last
 * term ends, the last term. Ranges must be in order.
 */
export function currentTermIndex(ranges: TermRange[], today: Date): number {
  if (!ranges.length) return -1;
  const i = ranges.findIndex((r) => today <= r.end);
  return i === -1 ? ranges.length - 1 : i;
}

/** A year's dated term, by the template term's id. Null when the term isn't in that year. */
export function loadYearTerm(
  prisma: { academicYearTerm: { findUnique: (args: any) => Promise<{ start_date: Date; end_date: Date } | null> } },
  yearId: string,
  termId: string,
) {
  return prisma.academicYearTerm.findUnique({
    where: { academic_year_id_term_template_item_id: { academic_year_id: yearId, term_template_item_id: termId } },
    select: { start_date: true, end_date: true },
  });
}
