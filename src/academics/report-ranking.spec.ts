import { describePosition, ordinal, positionOf, studentAverage, subjectFinalScore } from './report-ranking';

const g = (type: string, percentage: number, weight = 0.5, score = percentage) => ({ score, percentage, assessment: { type, weight } });

describe('report ranking', () => {
  it('scores a subject as CAT + mean of mid-term and end-of-term', () => {
    expect(subjectFinalScore([g('MIDTERM', 60), g('END_OF_TERM', 80)])).toBe(70);
    expect(subjectFinalScore([g('CAT', 15, 0.2, 15), g('END_OF_TERM', 70)])).toBe(85);
  });

  it('falls back to the weighted average for other assessment types', () => {
    expect(subjectFinalScore([g('QUIZ', 50, 1), g('ASSIGNMENT', 80, 3)])).toBe(72.5);
  });

  it("averages a student's subjects", () => {
    const m = new Map([
      ['maths', [g('END_OF_TERM', 80)]],
      ['english', [g('END_OF_TERM', 60)]],
    ]);
    expect(studentAverage(m)).toBe(70);
    expect(studentAverage(new Map())).toBeNull();
  });

  it('ranks highest first, sharing positions on ties and skipping students without marks', () => {
    const avgs = new Map<string, number | null>([
      ['a', 80],
      ['b', 90],
      ['c', 80],
      ['d', 70],
      ['e', null],
    ]);
    expect(positionOf(avgs, 'b')).toEqual({ position: 1, of: 4 });
    expect(positionOf(avgs, 'a')).toEqual({ position: 2, of: 4 });
    expect(positionOf(avgs, 'c')).toEqual({ position: 2, of: 4 });
    expect(positionOf(avgs, 'd')).toEqual({ position: 4, of: 4 });
    expect(positionOf(avgs, 'e')).toBeNull();
  });

  it('writes positions in words', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd']);
    expect(describePosition({ position: 3, of: 15 })).toBe('3rd of 15');
    expect(describePosition(null)).toBe('—');
  });
});
