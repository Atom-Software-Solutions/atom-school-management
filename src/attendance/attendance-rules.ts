// Rules for daily registers: which day a date string means, which term it falls in, who is on
// a class's register that day, and how long a teacher may still correct a register.

import { inClassDuringTerm } from '../academics/enrollment-scope';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Schools are in East Africa (UTC+3, no daylight saving): "today" is their calendar day. */
const SCHOOL_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

/** How many days after a register's date a teacher may still change it. Admins always can. */
export const TEACHER_EDIT_DAYS = 7;

export type DatedTerm = { term_template_item_id: string; name: string; start_date: Date; end_date: Date };

/** "2026-03-14" as that day at UTC midnight (how @db.Date values come back). Null if it isn't a real date. */
export function parseDay(value: string | undefined | null): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value ?? '').trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}

/** The day as "YYYY-MM-DD". */
export const formatDay = (d: Date) => d.toISOString().slice(0, 10);

/** Today in the school's time zone, at UTC midnight. */
export function schoolToday(now = new Date()): Date {
  const local = new Date(now.getTime() + SCHOOL_UTC_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
}

/** Calendar day of a stored term date (term dates are saved at or near UTC midnight). */
const dayOf = (d: Date) => new Date(Math.floor(d.getTime() / DAY_MS) * DAY_MS);

/** The term a day falls in, or null when it's in a holiday or outside the year. */
export function termOnDay<T extends DatedTerm>(terms: T[], day: Date): T | null {
  return terms.find((t) => dayOf(t.start_date) <= day && day <= dayOf(t.end_date)) ?? null;
}

/**
 * Why a register can't be taken for this day, or null when it can: not in the future, and inside
 * one of the year's terms.
 */
export function registerDayProblem(terms: DatedTerm[], day: Date, now = new Date()): string | null {
  if (day > schoolToday(now)) return "You can't take a register for a future date";
  if (!termOnDay(terms, day)) return 'That date is not in a term (it falls in a holiday or outside the year)';
  return null;
}

/** Saturday or Sunday. A register may still be taken then, but none is expected. */
export const isWeekend = (day: Date) => day.getUTCDay() === 0 || day.getUTCDay() === 6;

/** Whether a teacher may still change a register for this day. */
export function teacherCanEdit(day: Date, now = new Date()): boolean {
  return schoolToday(now).getTime() - day.getTime() <= TEACHER_EDIT_DAYS * DAY_MS;
}

/** Enrollment filter: placements that cover this day (joined by it, not left before it). */
export function inClassOnDay(day: Date) {
  return inClassDuringTerm({ start_date: day, end_date: new Date(day.getTime() + DAY_MS - 1) });
}

export type Marks = { PRESENT: number; ABSENT: number; LATE: number; EXCUSED: number };

/** Totals for a set of marks. Attendance % counts present and late as attended. */
export function summarise(statuses: Array<keyof Marks>) {
  const counts: Marks = { PRESENT: 0, ABSENT: 0, LATE: 0, EXCUSED: 0 };
  for (const s of statuses) counts[s]++;
  const days = statuses.length;
  const attended = counts.PRESENT + counts.LATE;
  return {
    days,
    present: counts.PRESENT,
    late: counts.LATE,
    absent: counts.ABSENT,
    excused: counts.EXCUSED,
    rate: days ? Math.round((attended / days) * 1000) / 10 : null,
  };
}

export type SavedMark = { id: string; student_id: string; status: string; note: string | null };
export type NewMark<S extends string = string> = { studentId: string; status: S; note?: string | null };

/** What to write to turn the saved marks into the new ones: only what differs. */
export function planMarkChanges<S extends string>(saved: SavedMark[], marks: NewMark<S>[]) {
  const before = new Map(saved.map((m) => [m.student_id, m]));
  const keep = new Set(marks.map((m) => m.studentId));
  const create: Array<{ student_id: string; status: S; note: string | null }> = [];
  const update: Array<{ id: string; status: S; note: string | null }> = [];
  for (const m of marks) {
    const note = m.note?.trim() || null;
    const old = before.get(m.studentId);
    if (!old) create.push({ student_id: m.studentId, status: m.status, note });
    else if (old.status !== m.status || old.note !== note) update.push({ id: old.id, status: m.status, note });
  }
  const remove = saved.filter((m) => !keep.has(m.student_id)).map((m) => m.id);
  return { create, update, remove };
}
