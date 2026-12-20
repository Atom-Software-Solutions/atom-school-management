/**
 * Where a student stands now, from their class placements (pure: no database).
 *
 * IN_CLASS      an open, active placement (the one in the year running today, else the latest)
 * NOT_ENROLLED  never placed in a class
 * COMPLETED     their last class was finished (e.g. Senior 4 ends O-Level)
 * LEFT          marked as left the school (transfer, drop-out, expulsion)
 */
export type Standing = 'IN_CLASS' | 'NOT_ENROLLED' | 'COMPLETED' | 'LEFT';

export interface PlacementLike {
  status: string;
  start_date: Date;
  end_date: Date | null;
  classroom_definition: { name: string };
  academic_year: { name: string; start_date: Date; end_date: Date };
}

export function standingOf(
  placements: PlacementLike[],
  now = new Date(),
): {
  standing: Standing;
  className: string | null;
  yearName: string | null;
  /** When they left or completed */
  since: Date | null;
} {
  // Active and not yet ended: no end date, or one still ahead (an end date set in advance)
  const open = placements.filter((p) => p.status === 'active' && (!p.end_date || p.end_date >= now));
  if (open.length) {
    const current =
      open.find((p) => p.academic_year.start_date <= now && now <= p.academic_year.end_date) ??
      [...open].sort((a, b) => +b.academic_year.start_date - +a.academic_year.start_date)[0];
    return { standing: 'IN_CLASS', className: current.classroom_definition.name, yearName: current.academic_year.name, since: null };
  }
  const closed = placements
    // An active placement whose end date has passed finished like a completed one
    .filter((p) => p.end_date && (p.status === 'withdrawn' || p.status === 'completed' || p.status === 'active'))
    .sort((a, b) => +b.end_date! - +a.end_date!)[0];
  if (closed) {
    return {
      standing: closed.status === 'withdrawn' ? 'LEFT' : 'COMPLETED',
      className: closed.classroom_definition.name,
      yearName: closed.academic_year.name,
      since: closed.end_date,
    };
  }
  return { standing: 'NOT_ENROLLED', className: null, yearName: null, since: null };
}

export const LEAVE_REASONS = ['TRANSFERRED', 'DROPPED_OUT', 'EXPELLED', 'OTHER'] as const;
export type LeaveReason = (typeof LEAVE_REASONS)[number];
export const LEAVE_REASON_LABELS: Record<LeaveReason, string> = {
  TRANSFERRED: 'Transferred to another school',
  DROPPED_OUT: 'Dropped out',
  EXPELLED: 'Expelled',
  OTHER: 'Other',
};
