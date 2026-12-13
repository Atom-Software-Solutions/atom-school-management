/**
 * Report-card remarks. Promotion is decided at the end of the year, so only the final term's card
 * talks about it; earlier terms comment on the term's work.
 */

export interface RemarkInput {
  /** The student's average this term (null when they have no marks) */
  average: number | null;
  /** This is the last term of the academic year (e.g. Term 3) */
  isFinalTerm: boolean;
  /** What happened to their class placement that year */
  status: string;
  className: string;
  level?: string | null;
  /** Where they go next, when promoted */
  nextClassName?: string | null;
}

const byAverage = (avg: number | null, lines: [string, string, string, string]) =>
  avg === null ? '' : avg >= 80 ? lines[0] : avg >= 65 ? lines[1] : avg >= 50 ? lines[2] : lines[3];

/** The class teacher's remark: about the term's work. */
export function teacherRemark(average: number | null): string {
  return byAverage(average, [
    'Excellent work this term. Keep it up!',
    'Good work. Keep pushing for more.',
    'Fair effort. Work harder on your weaker subjects.',
    'Below expectations. Much more effort is needed.',
  ]);
}

/** The head teacher's remark: promotion news in the final term, otherwise about the term's work. */
export function headRemark(r: RemarkInput): string {
  if (r.isFinalTerm) {
    if (r.status === 'promoted') return r.nextClassName ? `Promoted to ${r.nextClassName}.` : 'Promoted to the next class.';
    if (r.status === 'retained') return `To repeat ${r.className}.`;
    if (r.status === 'completed') return `Completed ${r.level ?? r.className}. Congratulations!`;
    return 'Promotion decision pending.';
  }
  return byAverage(r.average, [
    'An excellent term. Well done.',
    'A good term. Aim higher next term.',
    'A fair term. More effort is expected next term.',
    'A weak term. Must improve next term.',
  ]);
}
