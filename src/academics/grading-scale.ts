/**
 * The report card's grading scale: one place for the letter grades, the subject remarks and the
 * divisions, and the key printed on the card is built from it, so the key always matches the
 * grades on the same card.
 */

export interface GradeBand {
  label: string;
  /** Lowest percentage for this band */
  min: number;
  description: string;
}

/** Highest first */
export const LETTER_BANDS: GradeBand[] = [
  { label: 'A+', min: 90, description: 'Outstanding' },
  { label: 'A', min: 85, description: 'Excellent' },
  { label: 'B+', min: 75, description: 'Very Good' },
  { label: 'B', min: 70, description: 'Good' },
  { label: 'C', min: 60, description: 'Credit' },
  { label: 'D', min: 50, description: 'Pass' },
  { label: 'F', min: 0, description: 'Fail' },
];

/** Divisions by the student's average (highest first) */
export const DIVISION_BANDS: GradeBand[] = [
  { label: 'I', min: 75, description: 'First Division' },
  { label: 'II', min: 65, description: 'Second Division' },
  { label: 'III', min: 55, description: 'Third Division' },
  { label: 'IV', min: 0, description: 'Fourth Division' },
];

const bandFor = (bands: GradeBand[], pct: number) => bands.find((b) => pct >= b.min) ?? bands[bands.length - 1];

export const letterGrade = (pct: number) => bandFor(LETTER_BANDS, pct).label;
export const gradeRemark = (pct: number) => bandFor(LETTER_BANDS, pct).description;
export const division = (average: number) => bandFor(DIVISION_BANDS, average).label;

/** "90–100", "85–89", …, "0–49" */
function ranges(bands: GradeBand[], suffix = '') {
  return bands.map((b, i) => ({
    label: b.label,
    range: `${i === 0 ? `${b.min}–100` : `${b.min}–${bands[i - 1].min - 1}`}${suffix}`,
    description: b.description,
  }));
}

/** The key printed on the card */
export function gradingKey() {
  return [...ranges(LETTER_BANDS), ...ranges(DIVISION_BANDS, ' average').map((d) => ({ ...d, label: `Div ${d.label}` }))];
}
