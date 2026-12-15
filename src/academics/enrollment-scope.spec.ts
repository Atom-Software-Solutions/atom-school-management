import { ATTENDED_STATUSES, IN_CLASS_NOW, IN_CLASS_THAT_YEAR, attendedFilter, inClassDuringTerm } from './enrollment-scope';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const term2 = { start_date: d('2026-05-18'), end_date: d('2026-08-07') };

/** Applies the filter the way the database does, for the fields it uses. */
function matches(f: ReturnType<typeof inClassDuringTerm>, e: { status: string; start_date: Date; end_date: Date | null; deleted_at?: Date | null }) {
  const orOk = f.AND[0].OR.some((c: any) =>
    'end_date' in c && c.end_date === null ? e.end_date === null : e.end_date !== null && e.end_date >= c.end_date.gte,
  );
  return f.status.in.includes(e.status) && (e.deleted_at ?? null) === null && e.start_date <= f.start_date.lte && orOk;
}

describe('who is in a class', () => {
  it('"now" means open, active placements only', () => {
    expect(IN_CLASS_NOW).toEqual({ status: 'active', end_date: null, deleted_at: null });
  });

  it('"that year" keeps students promoted, repeating or completed, but never withdrawn or deleted ones', () => {
    expect(ATTENDED_STATUSES).toEqual(['active', 'promoted', 'retained', 'completed']);
    expect(IN_CLASS_THAT_YEAR.status.in).not.toContain('withdrawn');
    expect(IN_CLASS_THAT_YEAR.deleted_at).toBeNull();
    expect('end_date' in IN_CLASS_THAT_YEAR).toBe(false);
  });
});

describe('inClassDuringTerm', () => {
  const f = inClassDuringTerm(term2);
  it('includes a student in class for the whole year', () => {
    expect(matches(f, { status: 'active', start_date: d('2026-02-02'), end_date: null })).toBe(true);
  });
  it('excludes a student who joins after the term', () => {
    expect(matches(f, { status: 'active', start_date: d('2026-09-07'), end_date: null })).toBe(false);
  });
  it('includes a student who joins during the term', () => {
    expect(matches(f, { status: 'active', start_date: d('2026-06-01'), end_date: null })).toBe(true);
  });
  it('excludes a student who left before the term', () => {
    expect(matches(f, { status: 'withdrawn', start_date: d('2026-02-02'), end_date: d('2026-04-24') })).toBe(false);
  });
  it('includes a student who left during or after the term', () => {
    expect(matches(f, { status: 'withdrawn', start_date: d('2026-02-02'), end_date: d('2026-06-30') })).toBe(true);
    expect(matches(f, { status: 'promoted', start_date: d('2026-02-02'), end_date: d('2026-11-27') })).toBe(true);
  });
  it('excludes deleted placements', () => {
    expect(matches(f, { status: 'active', start_date: d('2026-02-02'), end_date: null, deleted_at: d('2026-03-01') })).toBe(false);
  });
  it('falls back to the whole year without a term', () => {
    expect(attendedFilter(null)).toBe(IN_CLASS_THAT_YEAR);
  });
});
