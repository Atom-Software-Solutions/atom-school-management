import { fillSeries, monthRange, scopeMonths, trailingMonths, yearToDateMonths } from './dashboard.logic';

const d = (s: string) => new Date(s);

describe('dashboard month helpers (UTC)', () => {
  it('crosses year boundaries inclusively', () => {
    expect(monthRange(d('2025-11-20T00:00:00Z'), d('2026-02-01T00:00:00Z'))).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('uses UTC, not local time, at month edges', () => {
    expect(monthRange(d('2026-03-31T23:30:00Z'), d('2026-03-31T23:30:00Z'))).toEqual(['2026-03']);
  });

  it('trailing 12 months ends at the current month with an exclusive upper bound', () => {
    const t = trailingMonths(d('2026-11-13T10:00:00Z'), 12);
    expect(t.keys).toHaveLength(12);
    expect(t.keys[0]).toBe('2025-12');
    expect(t.keys[11]).toBe('2026-11');
    expect(t.from.toISOString()).toBe('2025-12-01T00:00:00.000Z');
    expect(t.toExclusive.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('year-to-date months begin in January and end at the current month', () => {
    const ytd = yearToDateMonths(d('2026-11-13T10:00:00Z'));
    expect(ytd.keys).toEqual([
      '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
      '2026-07', '2026-08', '2026-09', '2026-10', '2026-11',
    ]);
    expect(ytd.from.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(ytd.toExclusive.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('scope months stop at the current month but widen to include data', () => {
    const keys = scopeMonths(d('2026-02-01T00:00:00Z'), d('2026-12-15T00:00:00Z'), d('2026-05-10T00:00:00Z'), ['2026-01']);
    expect(keys).toEqual(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05']);
  });

  it('a future scope still yields its first month', () => {
    expect(scopeMonths(d('2027-02-01T00:00:00Z'), d('2027-12-01T00:00:00Z'), d('2026-11-13T00:00:00Z'), [])).toEqual(['2027-02']);
  });

  it('zero-fills missing months', () => {
    expect(fillSeries(['2026-01', '2026-02'], [{ month: '2026-02', value: '10.00' }], '0.00')).toEqual([
      { month: '2026-01', value: '0.00' },
      { month: '2026-02', value: '10.00' },
    ]);
  });
});
