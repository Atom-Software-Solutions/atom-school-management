import { decisionProblem, nextStep } from './promotions.logic';

const c = (id: string, ordinal: number, level: string | null, is_archived = false) => ({ id, name: id, ordinal, level, is_archived });
const senior = [c('S1', 1, 'O-Level'), c('S2', 2, 'O-Level'), c('S3', 3, 'O-Level'), c('S4', 4, 'O-Level'), c('S5', 5, 'A-Level'), c('S6', 6, 'A-Level')];

describe('year-end class steps', () => {
  it('promotes within a level', () => {
    expect(nextStep(senior, 'S1')).toMatchObject({ outcome: 'PROMOTE', next: { id: 'S2' } });
    expect(nextStep(senior, 'S5')).toMatchObject({ outcome: 'PROMOTE', next: { id: 'S6' } });
  });

  it('Senior 4 completes O-Level and Senior 6 completes A-Level', () => {
    expect(nextStep(senior, 'S4')).toEqual({ outcome: 'COMPLETE', next: null });
    expect(nextStep(senior, 'S6')).toEqual({ outcome: 'COMPLETE', next: null });
  });

  it('skips archived classes and copes with gaps in order numbers', () => {
    const p = [c('P1', 10, 'Primary'), c('P2', 20, 'Primary', true), c('P3', 30, 'Primary')];
    expect(nextStep(p, 'P1')).toMatchObject({ outcome: 'PROMOTE', next: { id: 'P3' } });
  });

  it('classes without a level form one sequence', () => {
    const p = [c('A', 1, null), c('B', 2, null)];
    expect(nextStep(p, 'A').next?.id).toBe('B');
    expect(nextStep(p, 'B').outcome).toBe('COMPLETE');
  });

  it('decisions must fit the class', () => {
    expect(decisionProblem('PROMOTE', 'COMPLETE', 'Senior 4')).toMatch(/last class of its level/);
    expect(decisionProblem('COMPLETE', 'PROMOTE', 'Senior 2')).toMatch(/only complete/);
    expect(decisionProblem('RETAIN', 'COMPLETE', 'Senior 4')).toBeNull();
  });
});
