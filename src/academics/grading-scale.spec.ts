import { division, gradeRemark, gradingKey, letterGrade } from './grading-scale';

describe('grading scale', () => {
  it('grades, remarks and divisions from one scale', () => {
    expect([95, 87, 82, 72, 65, 55, 30].map(letterGrade)).toEqual(['A+', 'A', 'B+', 'B', 'C', 'D', 'F']);
    expect(gradeRemark(82)).toBe('Very Good');
    expect([80, 70, 60, 40].map(division)).toEqual(['I', 'II', 'III', 'IV']);
  });

  it('prints a key that matches the grades', () => {
    const key = gradingKey();
    expect(key.slice(0, 3)).toEqual([
      { label: 'A+', range: '90–100', description: 'Outstanding' },
      { label: 'A', range: '85–89', description: 'Excellent' },
      { label: 'B+', range: '75–84', description: 'Very Good' },
    ]);
    expect(key.find((k) => k.label === 'F')?.range).toBe('0–49');
    expect(key.find((k) => k.label === 'Div I')?.range).toBe('75–100 average');
    // Every band's lowest score really gets that grade
    for (const k of key.filter((k) => !k.label.startsWith('Div'))) {
      expect(letterGrade(Number(k.range.split('–')[0]))).toBe(k.label);
    }
  });
});
