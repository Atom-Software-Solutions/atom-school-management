import { BadRequestException } from '@nestjs/common';
import { activeStreamsOf, cleanStreamName, enrollTargetProblem, streamFullName } from './streams.logic';

describe('class streams', () => {
  it('names a stream after its class', () => {
    expect(streamFullName(' S1 ', ' East ')).toBe('S1 East');
  });

  it('cleans stream names and refuses empty or long ones', () => {
    expect(cleanStreamName('  North   Wing ')).toBe('North Wing');
    expect(() => cleanStreamName('  ')).toThrow(BadRequestException);
    expect(() => cleanStreamName('x'.repeat(31))).toThrow(BadRequestException);
  });

  it('lists only active streams of a class', () => {
    const classes = [
      { id: 's1', name: 'S1', parent_id: null },
      { id: 'e', name: 'S1 East', parent_id: 's1' },
      { id: 'w', name: 'S1 West', parent_id: 's1', is_archived: true },
      { id: 'x', name: 'S2 East', parent_id: 's2' },
    ];
    expect(activeStreamsOf(classes, 's1').map((c) => c.id)).toEqual(['e']);
  });

  it('refuses enrolling into a class that has streams, not into streams or plain classes', () => {
    expect(enrollTargetProblem({ id: 's1', name: 'S1', parent_id: null }, 2)).toMatch(/split into streams/);
    expect(enrollTargetProblem({ id: 's1', name: 'S1', parent_id: null }, 0)).toBeNull();
    expect(enrollTargetProblem({ id: 'e', name: 'S1 East', parent_id: 's1' }, 0)).toBeNull();
  });
});
