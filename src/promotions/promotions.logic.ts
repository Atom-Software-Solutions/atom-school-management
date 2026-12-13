/** Year-end moves between classes (pure: no database). */

export interface ClassStep {
  id: string;
  name: string;
  ordinal: number;
  level: string | null;
  is_archived?: boolean;
  /** Streams: the class this stream belongs to, and the stream's own name ("East") */
  parent_id?: string | null;
  stream_name?: string | null;
}

export type Outcome = 'PROMOTE' | 'COMPLETE';
export type Decision = 'PROMOTE' | 'RETAIN' | 'COMPLETE';

export interface Step {
  outcome: Outcome;
  /** The next class (a class, never a stream) */
  next: ClassStep | null;
  /** Where students can go: the next class's streams, or the next class itself when it has none */
  targets: ClassStep[];
  /** Where students go unless the admin picks otherwise: the stream with the same name (S2 East -> S3 East), or the class when it has no streams; null when the admin must choose */
  defaultTarget: ClassStep | null;
}

const activeStreamsOf = (classes: ClassStep[], classId: string) =>
  classes.filter((c) => c.parent_id === classId && !c.is_archived).sort((a, b) => a.name.localeCompare(b.name));

/** True for a class that's split into streams (students are in its streams, not in it). */
export const hasStreams = (classes: ClassStep[], classId: string) => activeStreamsOf(classes, classId).length > 0;

/**
 * What finishing this class leads to. The last class of a level completes it (Senior 4 ends
 * O-Level, Senior 6 ends A-Level); any other class promotes to the next class of the same level.
 * Classes without a level are treated as one sequence, so only the very last one completes.
 * A stream moves on like its class (streams share their class's order); if the next class has
 * streams, students go into one of them.
 */
export function nextStep(classes: ClassStep[], fromId: string): Step {
  const from = classes.find((c) => c.id === fromId);
  if (!from) throw new Error('Class not found');
  const next =
    classes
      .filter((c) => !c.is_archived && !c.parent_id && c.ordinal > from.ordinal && (c.level ?? null) === (from.level ?? null))
      .sort((a, b) => a.ordinal - b.ordinal)[0] ?? null;
  if (!next) return { outcome: 'COMPLETE', next: null, targets: [], defaultTarget: null };
  const streams = activeStreamsOf(classes, next.id);
  if (!streams.length) return { outcome: 'PROMOTE', next, targets: [next], defaultTarget: next };
  const same = from.stream_name
    ? streams.find((s) => (s.stream_name ?? '').toLowerCase() === from.stream_name!.toLowerCase()) ?? null
    : null;
  return { outcome: 'PROMOTE', next, targets: streams, defaultTarget: same };
}

/** Why a decision can't be used for this class, or null when it's fine. */
export function decisionProblem(decision: Decision, outcome: Outcome, className: string): string | null {
  if (decision === 'PROMOTE' && outcome === 'COMPLETE') return `${className} is the last class of its level, so students complete it instead of being promoted.`;
  if (decision === 'COMPLETE' && outcome === 'PROMOTE') return `Students only complete at the last class of a level; ${className} promotes to the next class.`;
  return null;
}
