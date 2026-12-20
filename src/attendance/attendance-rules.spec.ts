import {
  formatDay,
  inClassOnDay,
  isWeekend,
  planMarkChanges,
  parseDay,
  registerDayProblem,
  schoolToday,
  summarise,
  teacherCanEdit,
  termOnDay,
} from './attendance-rules';

const day = (s: string) => parseDay(s)!;
const terms = [
  { term_template_item_id: 'T1', name: 'Term 1', start_date: day('2026-02-02'), end_date: day('2026-04-24') },
  { term_template_item_id: 'T2', name: 'Term 2', start_date: day('2026-05-18'), end_date: day('2026-08-07') },
];

describe('parseDay', () => {
  it('reads a calendar day as UTC midnight', () => {
    expect(day('2026-03-14').toISOString()).toBe('2026-03-14T00:00:00.000Z');
    expect(formatDay(day('2026-03-14'))).toBe('2026-03-14');
  });
  it('refuses malformed and impossible dates', () => {
    expect(parseDay('2026-02-30')).toBeNull();
    expect(parseDay('14/03/2026')).toBeNull();
    expect(parseDay(undefined)).toBeNull();
  });
});

describe('schoolToday', () => {
  it('is already the next day in Kampala late in the UTC evening', () => {
    expect(formatDay(schoolToday(new Date('2026-03-14T22:30:00Z')))).toBe('2026-03-15');
    expect(formatDay(schoolToday(new Date('2026-03-14T20:00:00Z')))).toBe('2026-03-14');
  });
});

describe('termOnDay and registerDayProblem', () => {
  const now = new Date('2026-06-01T08:00:00Z');
  it('finds the term, including its first and last day', () => {
    expect(termOnDay(terms, day('2026-02-02'))?.term_template_item_id).toBe('T1');
    expect(termOnDay(terms, day('2026-04-24'))?.term_template_item_id).toBe('T1');
    expect(termOnDay(terms, day('2026-05-20'))?.term_template_item_id).toBe('T2');
  });
  it('refuses holidays and future dates', () => {
    expect(registerDayProblem(terms, day('2026-05-01'), now)).toMatch(/not in a term/);
    expect(registerDayProblem(terms, day('2026-06-02'), now)).toMatch(/future/);
    expect(registerDayProblem(terms, day('2026-06-01'), now)).toBeNull();
  });
});

describe('teacherCanEdit', () => {
  const now = new Date('2026-06-10T08:00:00Z');
  it('allows a week back, not more', () => {
    expect(teacherCanEdit(day('2026-06-03'), now)).toBe(true);
    expect(teacherCanEdit(day('2026-06-02'), now)).toBe(false);
  });
});

describe('inClassOnDay', () => {
  it('covers placements that started by the day and had not ended before it', () => {
    const f: any = inClassOnDay(day('2026-03-14'));
    expect(f.start_date.lte.toISOString()).toBe('2026-03-14T23:59:59.999Z');
    expect(f.AND[0].OR[1].end_date.gte.toISOString()).toBe('2026-03-14T00:00:00.000Z');
  });
});

describe('summarise', () => {
  it('counts late as attended and excused as not', () => {
    expect(summarise(['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'])).toEqual({ days: 4, present: 1, late: 1, absent: 1, excused: 1, rate: 50 });
  });
  it('has no rate before any day is marked', () => {
    expect(summarise([]).rate).toBeNull();
  });
});

describe('isWeekend', () => {
  it('is Saturday and Sunday only', () => {
    expect(isWeekend(day('2026-03-14'))).toBe(true);
    expect(isWeekend(day('2026-03-15'))).toBe(true);
    expect(isWeekend(day('2026-03-13'))).toBe(false);
    expect(isWeekend(day('2026-03-16'))).toBe(false);
  });
});

describe('planMarkChanges', () => {
  const saved = [
    { id: 'm1', student_id: 's1', status: 'PRESENT', note: null },
    { id: 'm2', student_id: 's2', status: 'ABSENT', note: 'sick' },
    { id: 'm3', student_id: 's3', status: 'PRESENT', note: null },
  ];
  it('creates new marks, updates changed ones, removes those gone, and leaves the rest', () => {
    const plan = planMarkChanges(saved, [
      { studentId: 's1', status: 'PRESENT' },
      { studentId: 's2', status: 'ABSENT', note: ' fever ' },
      { studentId: 's4', status: 'LATE' },
    ]);
    expect(plan).toEqual({
      create: [{ student_id: 's4', status: 'LATE', note: null }],
      update: [{ id: 'm2', status: 'ABSENT', note: 'fever' }],
      remove: ['m3'],
    });
  });
  it('writes nothing when nothing changed', () => {
    expect(planMarkChanges(saved.slice(0, 1), [{ studentId: 's1', status: 'PRESENT', note: '  ' }])).toEqual({ create: [], update: [], remove: [] });
  });
});
