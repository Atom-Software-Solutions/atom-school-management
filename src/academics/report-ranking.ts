/**
 * Report-card scoring and positions. Pure, so the card's subject scores and the class / stream
 * positions are always worked out the same way.
 */

export interface ScoredGrade {
  score: unknown;
  percentage: unknown;
  assessment: { type?: string | null; weight?: unknown; max_score?: unknown } | null;
}

/** The value a grade contributes: CAT counts as its raw score, everything else as a percentage. */
export function gradeValue(g: ScoredGrade): number | undefined {
  const raw = Number(g.score);
  const pct = Number(g.percentage);
  const v = g.assessment?.type === 'CAT' ? raw : Number.isFinite(pct) ? pct : raw;
  return Number.isFinite(v) ? Math.round(v * 10) / 10 : undefined;
}

/**
 * A subject's score on the card: CAT + the mean of mid-term and end-of-term (when those types are
 * there), else the weight-averaged percentage of its grades.
 */
export function subjectFinalScore(grades: ScoredGrade[]): number {
  const byType = (t: string) => {
    const g = grades.find((x) => x.assessment?.type === t);
    return g ? gradeValue(g) : undefined;
  };
  const cat = byType('CAT');
  const mot = byType('MIDTERM');
  const eot = byType('END_OF_TERM');
  const motEot = typeof mot === 'number' && typeof eot === 'number' ? Math.round(((mot + eot) / 2) * 10) / 10 : (mot ?? eot);
  if (typeof cat === 'number' || typeof motEot === 'number') {
    return Math.round(((cat ?? 0) + (motEot ?? 0)) * 10) / 10;
  }
  let total = 0;
  let weight = 0;
  for (const g of grades) {
    const w = Number(g.assessment?.weight) || 0;
    total += (Number(g.percentage) || 0) * w;
    weight += w;
  }
  return weight > 0 ? Math.round((total / weight) * 100) / 100 : 0;
}

/** A student's average: the mean of their subject scores (as "Average" on the card). */
export function studentAverage(gradesBySubject: Map<string, ScoredGrade[]>): number | null {
  const scores = [...gradesBySubject.values()].filter((g) => g.length).map(subjectFinalScore);
  if (!scores.length) return null;
  return Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100;
}

export interface Position {
  position: number;
  of: number;
}

/**
 * Where a student stands among others by average, highest first. Equal averages share a position
 * (1, 2, 2, 4). Students without marks aren't ranked; null when this student has none.
 */
export function positionOf(averages: Map<string, number | null>, studentId: string): Position | null {
  const mine = averages.get(studentId);
  if (mine === null || mine === undefined) return null;
  const ranked = [...averages.values()].filter((a): a is number => a !== null && a !== undefined);
  return { position: ranked.filter((a) => a > mine).length + 1, of: ranked.length };
}

/** 1 -> "1st", 22 -> "22nd", 13 -> "13th" */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
}

/** "3rd of 15" */
export const describePosition = (p: Position | null) => (p ? `${ordinal(p.position)} of ${p.of}` : '—');
