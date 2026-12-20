import { decisionProblem, nextStep } from './promotions.logic';

const c = (id: string, ordinal: number, level: string | null, is_archived = false) => ({ id, name: id, ordinal, level, is_archived });
const senior = [c('S1', 1, 'O-Level'), c('S2', 2, 'O-Level'), c('S3', 3, 'O-Level'), c('S4', 4, 'O-Level'), c('S5', 5, 'A-Level'), c('S6', 6, 'A-Level')];

describe('year-end class steps', () => {
  it('promotes within a level', () => {
    expect(nextStep(senior, 'S1')).toMatchObject({ outcome: 'PROMOTE', next: { id: 'S2' } });
    expect(nextStep(senior, 'S5')).toMatchObject({ outcome: 'PROMOTE', next: { id: 'S6' } });
  });

  it('Senior 4 completes O-Level and Senior 6 completes A-Level', () => {
    expect(nextStep(senior, 'S4')).toMatchObject({ outcome: 'COMPLETE', next: null });
    expect(nextStep(senior, 'S6')).toMatchObject({ outcome: 'COMPLETE', next: null });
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

  describe('streams', () => {
    const st = (id: string, parent: string, ordinal: number, stream: string, is_archived = false) => ({
      id,
      name: `${parent} ${stream}`,
      ordinal,
      level: 'O-Level',
      is_archived,
      parent_id: parent,
      stream_name: stream,
    });
    const classes = [
      c('S2', 2, 'O-Level'),
      st('S2E', 'S2', 2, 'East'),
      st('S2N', 'S2', 2, 'North'),
      c('S3', 3, 'O-Level'),
      st('S3W', 'S3', 3, 'West'),
      st('S3E', 'S3', 3, 'East'),
      st('S3X', 'S3', 3, 'Old', true),
      c('S4', 4, 'O-Level'),
    ];

    it('a stream goes to the stream of the same name in the next class, never to the class itself', () => {
      const s = nextStep(classes, 'S2E');
      expect(s.next?.id).toBe('S3');
      expect(s.defaultTarget?.id).toBe('S3E');
      expect(s.targets.map((t) => t.id).sort()).toEqual(['S3E', 'S3W']);
    });

    it('no stream of the same name, or coming from a class without streams: the admin chooses', () => {
      expect(nextStep(classes, 'S2N').defaultTarget).toBeNull();
      expect(nextStep([c('S2', 2, 'O-Level'), ...classes.slice(3)], 'S2').defaultTarget).toBeNull();
    });

    it('from a stream into a class without streams', () => {
      const s = nextStep(classes, 'S3W');
      expect(s.next?.id).toBe('S4');
      expect(s.defaultTarget?.id).toBe('S4');
      expect(s.targets.map((t) => t.id)).toEqual(['S4']);
    });
  });

  it('decisions must fit the class', () => {
    expect(decisionProblem('PROMOTE', 'COMPLETE', 'Senior 4')).toMatch(/last class of its level/);
    expect(decisionProblem('COMPLETE', 'PROMOTE', 'Senior 2')).toMatch(/only complete/);
    expect(decisionProblem('RETAIN', 'COMPLETE', 'Senior 4')).toBeNull();
  });
});
