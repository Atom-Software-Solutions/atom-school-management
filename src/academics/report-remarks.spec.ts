import { headRemark, teacherRemark } from './report-remarks';

describe('report remarks', () => {
  const base = { average: 72, isFinalTerm: false, status: 'active', className: 'Senior 2 East', level: 'O-Level' };

  it("doesn't mention promotion before the final term", () => {
    expect(headRemark(base)).toBe('A good term. Aim higher next term.');
    expect(headRemark({ ...base, status: 'promoted', nextClassName: 'Senior 3 East' })).not.toMatch(/Promoted/);
  });

  it('gives the year-end outcome in the final term', () => {
    const t3 = { ...base, isFinalTerm: true };
    expect(headRemark({ ...t3, status: 'promoted', nextClassName: 'Senior 3 East' })).toBe('Promoted to Senior 3 East.');
    expect(headRemark({ ...t3, status: 'retained' })).toBe('To repeat Senior 2 East.');
    expect(headRemark({ ...t3, status: 'completed' })).toBe('Completed O-Level. Congratulations!');
    expect(headRemark({ ...t3, status: 'active' })).toBe('Promotion decision pending.');
  });

  it("comments on the teacher's side by average, nothing without marks", () => {
    expect(teacherRemark(85)).toMatch(/Excellent/);
    expect(teacherRemark(40)).toMatch(/Below expectations/);
    expect(teacherRemark(null)).toBe('');
  });
});
