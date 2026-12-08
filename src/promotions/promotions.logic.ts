/** Year-end moves between classes (pure: no database). */

export interface ClassStep {
  id: string;
  name: string;
  ordinal: number;
  level: string | null;
  is_archived?: boolean;
}

export type Outcome = 'PROMOTE' | 'COMPLETE';
export type Decision = 'PROMOTE' | 'RETAIN' | 'COMPLETE';

/**
 * What finishing this class leads to. The last class of a level completes it (Senior 4 ends
 * O-Level, Senior 6 ends A-Level); any other class promotes to the next class of the same level.
 * Classes without a level are treated as one sequence, so only the very last one completes.
 */
export function nextStep(classes: ClassStep[], fromId: string): { outcome: Outcome; next: ClassStep | null } {
  const from = classes.find((c) => c.id === fromId);
  if (!from) throw new Error('Class not found');
  const next =
    classes
      .filter((c) => !c.is_archived && c.ordinal > from.ordinal && (c.level ?? null) === (from.level ?? null))
      .sort((a, b) => a.ordinal - b.ordinal)[0] ?? null;
  return next ? { outcome: 'PROMOTE', next } : { outcome: 'COMPLETE', next: null };
}

/** Why a decision can't be used for this class, or null when it's fine. */
export function decisionProblem(decision: Decision, outcome: Outcome, className: string): string | null {
  if (decision === 'PROMOTE' && outcome === 'COMPLETE') return `${className} is the last class of its level, so students complete it instead of being promoted.`;
  if (decision === 'COMPLETE' && outcome === 'PROMOTE') return `Students only complete at the last class of a level; ${className} promotes to the next class.`;
  return null;
}
