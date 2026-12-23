import { directoryWhere, parseDirectoryQuery, smsStatus, studentCoverage, type CoverageStudent } from './guardian-directory.logic';

describe('smsStatus', () => {
  it('says why a guardian cannot get SMS', () => {
    expect(smsStatus({ phone: '+256701234567' })).toBe('ready');
    expect(smsStatus({ phone: '0701 234 567' })).toBe('ready');
    expect(smsStatus({ phone: '+256701234567', sms_opt_out: true })).toBe('opted_out');
    expect(smsStatus({ phone: '' })).toBe('no_phone');
    expect(smsStatus({ phone: null })).toBe('no_phone');
    expect(smsStatus({ phone: '+256414123456' })).toBe('not_mobile'); // Kampala landline
    expect(smsStatus({ phone: '+254712345678' })).toBe('not_mobile'); // Kenya
    expect(smsStatus({ phone: 'call the office' })).toBe('invalid');
  });
});

describe('parseDirectoryQuery', () => {
  it('falls back to safe defaults and caps the page size', () => {
    expect(parseDirectoryQuery({})).toMatchObject({ page: 1, pageSize: 25, contact: 'all', sortDesc: false });
    expect(parseDirectoryQuery({ page: '-3', pageSize: '5000', contact: 'nope', sort: 'desc' })).toMatchObject({
      page: 1,
      pageSize: 100,
      contact: 'all',
      sortDesc: true,
    });
    expect(parseDirectoryQuery({ search: '  ', classId: ' c1 ' })).toMatchObject({ search: undefined, classId: 'c1' });
  });
});

describe('directoryWhere', () => {
  const base = { page: 1, pageSize: 25, contact: 'all' as const, sortDesc: false };
  it('always scopes to the school', () => {
    expect(directoryWhere('s1', base, {})).toEqual({ AND: [{ school_id: 's1' }] });
  });
  it('needs every search word to match', () => {
    const w = directoryWhere('s1', { ...base, search: 'Jane Doe' }, {}) as { AND: object[] };
    expect(w.AND).toHaveLength(3);
  });
  it('filters by class and by missing contacts', () => {
    const w = directoryWhere('s1', { ...base, classIds: ['c1', 'c2'], contact: 'no_email' }, { status: 'active' }) as { AND: any[] };
    expect(JSON.stringify(w.AND[1])).toContain('"in":["c1","c2"]');
    expect(w.AND[2]).toEqual({ OR: [{ email: null }, { email: '' }] });
  });
});

describe('studentCoverage', () => {
  const g = (id: string, email: string | null, is_primary: boolean) => ({ is_primary, guardian: { id, first_name: 'G', last_name: id, email } });
  const s = (id: string, guardians: CoverageStudent['guardians']): CoverageStudent => ({
    id,
    first_name: id,
    last_name: 'X',
    student_no: null,
    className: 'S1',
    guardians,
  });
  it('sorts students into what is missing', () => {
    const r = studentCoverage([
      s('Ann', []),
      s('Ben', [g('g1', 'a@b.c', false)]),
      s('Cal', [g('g2', null, true)]),
      s('Dee', [g('g3', 'd@e.f', true)]),
    ]);
    expect(r.totalStudents).toBe(4);
    expect(r.noGuardian.students.map((x) => x.id)).toEqual(['Ann']);
    expect(r.noPrimary.students.map((x) => x.id)).toEqual(['Ben']);
    expect(r.noPrimary.students[0].guardians).toEqual([{ id: 'g1', name: 'G g1' }]);
    expect(r.primaryNoEmail.students.map((x) => x.id)).toEqual(['Cal']);
  });
  it('counts everyone but lists only up to the limit', () => {
    const r = studentCoverage([s('A', []), s('B', []), s('C', [])], 2);
    expect(r.noGuardian.count).toBe(3);
    expect(r.noGuardian.students).toHaveLength(2);
  });
});
