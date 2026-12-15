import { currentTermIndex, splitEvenly, termRangesProblem, yearRangeOf } from './year-terms';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const t = (name: string, start: string, end: string) => ({ name, start: d(start), end: d(end) });

describe('year terms', () => {
  it('accepts ordered terms with holidays between them', () => {
    expect(termRangesProblem([t('Term 1', '2026-02-02', '2026-04-24'), t('Term 2', '2026-05-18', '2026-08-07')])).toBeNull();
  });

  it('refuses overlapping, reversed or missing dates', () => {
    expect(termRangesProblem([t('Term 1', '2026-02-02', '2026-05-20'), t('Term 2', '2026-05-18', '2026-08-07')])).toBe('Term 2 must start after Term 1 ends');
    expect(termRangesProblem([t('Term 1', '2026-04-02', '2026-02-02')])).toBe('Term 1 must start before it ends');
    expect(termRangesProblem([{ name: 'Term 1', start: new Date('x'), end: d('2026-02-02') }])).toBe('Term 1 needs a start and an end date');
    expect(termRangesProblem([])).toBe('A year needs at least one term');
  });

  it('derives the year from the first and last terms', () => {
    const y = yearRangeOf([t('Term 1', '2026-02-02', '2026-04-24'), t('Term 3', '2026-09-07', '2026-11-27')]);
    expect(y).toEqual({ start: d('2026-02-02'), end: d('2026-11-27') });
  });

  it('splits a year evenly with no overlaps', () => {
    const r = splitEvenly(d('2026-01-01'), d('2026-12-31'), 3);
    expect(r).toHaveLength(3);
    expect(r[0].start).toEqual(d('2026-01-01'));
    expect(r[2].end).toEqual(d('2026-12-31'));
    expect(termRangesProblem(r.map((x, i) => ({ ...x, name: `T${i}` })))).toBeNull();
  });

  it('finds the current term, or the next one during a holiday', () => {
    const r = [t('Term 1', '2026-02-02', '2026-04-24'), t('Term 2', '2026-05-18', '2026-08-07')];
    expect(currentTermIndex(r, d('2026-03-01'))).toBe(0);
    expect(currentTermIndex(r, d('2026-05-01'))).toBe(1);
    expect(currentTermIndex(r, d('2026-12-01'))).toBe(1);
    expect(currentTermIndex(r, d('2026-01-01'))).toBe(0);
  });
});
