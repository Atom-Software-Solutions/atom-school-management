/**
 * Pure helpers for dashboard time series. All months are UTC calendar months,
 * half-open: [first day 00:00 UTC, first day of next month).
 */

export type MonthKey = string; // 'YYYY-MM'

export function monthKey(d: Date): MonthKey {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export function addMonths(d: Date, n: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
}

/** Every month from `from`'s month to `to`'s month, inclusive. Empty if to < from. */
export function monthRange(from: Date, to: Date): MonthKey[] {
  const keys: MonthKey[] = [];
  const end = monthStart(to).getTime();
  for (let m = monthStart(from); m.getTime() <= end && keys.length < 240; m = addMonths(m, 1)) {
    keys.push(monthKey(m));
  }
  return keys;
}

/** The trailing `n` months ending with the month containing `now`. */
export function trailingMonths(now: Date, n: number): { keys: MonthKey[]; from: Date; toExclusive: Date } {
  const from = addMonths(now, -(n - 1));
  return { keys: monthRange(from, now), from, toExclusive: addMonths(now, 1) };
}

/** Calendar-year months from January through the month containing `now`. */
export function yearToDateMonths(now: Date): { keys: MonthKey[]; from: Date; toExclusive: Date } {
  const from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  return { keys: monthRange(from, now), from, toExclusive: addMonths(now, 1) };
}

const keyToDate = (k: MonthKey) => new Date(`${k}-01T00:00:00Z`);

/**
 * Month keys for a scope chart: the scope's own months, widened to include any
 * month that actually has data (e.g. invoices issued before the year started),
 * and not extending past the current month.
 */
export function scopeMonths(scopeStart: Date, scopeEnd: Date, now: Date, dataKeys: MonthKey[]): MonthKey[] {
  let from = scopeStart;
  let to = scopeEnd.getTime() < now.getTime() ? scopeEnd : now;
  for (const k of dataKeys) {
    const d = keyToDate(k);
    if (d < monthStart(from)) from = d;
    if (d > monthStart(to)) to = d;
  }
  if (to.getTime() < from.getTime()) to = from;
  return monthRange(from, to);
}

/** Zero-fill rows onto the given keys. Values are decimal strings or numbers. */
export function fillSeries<T extends string | number>(
  keys: MonthKey[],
  rows: Array<{ month: MonthKey; value: T }>,
  zero: T,
): Array<{ month: MonthKey; value: T }> {
  const map = new Map(rows.map((r) => [r.month, r.value]));
  return keys.map((month) => ({ month, value: map.get(month) ?? zero }));
}
