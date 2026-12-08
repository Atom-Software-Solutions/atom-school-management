import { ATTENDED_STATUSES, IN_CLASS_NOW, IN_CLASS_THAT_YEAR } from './enrollment-scope';

describe('who is in a class', () => {
  it('"now" means open, active placements only', () => {
    expect(IN_CLASS_NOW).toEqual({ status: 'active', end_date: null, deleted_at: null });
  });

  it('"that year" keeps students promoted, repeating or completed, but never withdrawn or deleted ones', () => {
    expect(ATTENDED_STATUSES).toEqual(['active', 'promoted', 'retained', 'completed']);
    expect(IN_CLASS_THAT_YEAR.status.in).not.toContain('withdrawn');
    expect(IN_CLASS_THAT_YEAR.deleted_at).toBeNull();
    expect('end_date' in IN_CLASS_THAT_YEAR).toBe(false);
  });
});
