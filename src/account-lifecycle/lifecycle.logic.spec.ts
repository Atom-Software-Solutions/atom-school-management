import {
  addMonths,
  canRestore,
  daysLeftToRestore,
  purgeCutoff,
  removalBlockReason,
  restoreDeadline,
  roleChangeBlockReason,
} from './lifecycle.logic';

const d = (s: string) => new Date(s + 'T00:00:00.000Z');

describe('restore window (6 months)', () => {
  it('adds months and clamps to the end of short months', () => {
    expect(addMonths(d('2026-01-15'), 6)).toEqual(d('2026-07-15'));
    expect(addMonths(d('2026-08-31'), 6)).toEqual(d('2027-02-28'));
    expect(addMonths(d('2026-07-15'), -6)).toEqual(d('2026-01-15'));
  });

  it('allows restoring up to the deadline and not after', () => {
    const deleted = d('2026-01-10');
    expect(restoreDeadline(deleted)).toEqual(d('2026-07-10'));
    expect(canRestore(deleted, d('2026-07-10'))).toBe(true);
    expect(canRestore(deleted, d('2026-07-11'))).toBe(false);
  });

  it('counts days left and never goes negative', () => {
    expect(daysLeftToRestore(d('2026-01-10'), d('2026-07-01'))).toBe(9);
    expect(daysLeftToRestore(d('2026-01-10'), d('2027-01-01'))).toBe(0);
  });

  it('purges records deleted before now minus 6 months', () => {
    expect(purgeCutoff(d('2026-12-01'))).toEqual(d('2026-06-01'));
  });
});

describe('removalBlockReason', () => {
  const base = { actorId: 'a1', targetId: 't1', targetRole: 'TEACHER', activeAdminIds: ['a1'] };

  it('lets an admin remove a teacher', () => {
    expect(removalBlockReason(base)).toBeNull();
  });

  it('blocks removing yourself', () => {
    expect(removalBlockReason({ ...base, targetId: 'a1', targetRole: 'SCHOOL_ADMIN' })).toMatch(/yourself/);
  });

  it("blocks removing the school's last admin", () => {
    expect(
      removalBlockReason({ actorId: 'super', targetId: 'a1', targetRole: 'SCHOOL_ADMIN', activeAdminIds: ['a1'] }),
    ).toMatch(/last admin/);
  });

  it('allows removing an admin when another admin remains', () => {
    expect(
      removalBlockReason({ actorId: 'a1', targetId: 'a2', targetRole: 'SCHOOL_ADMIN', activeAdminIds: ['a1', 'a2'] }),
    ).toBeNull();
  });
});

describe('roleChangeBlockReason', () => {
  const base = { actorId: 'a1', targetId: 't1', currentRole: 'TEACHER', newRole: 'BURSAR', activeAdminIds: ['a1'] };

  it('allows an admin to change a teacher to bursar', () => {
    expect(roleChangeBlockReason(base)).toBeNull();
  });
  it('refuses changing your own role', () => {
    expect(roleChangeBlockReason({ ...base, targetId: 'a1', currentRole: 'SCHOOL_ADMIN' })).toMatch(/your own role/);
  });
  it("refuses demoting the last admin", () => {
    expect(
      roleChangeBlockReason({ ...base, targetId: 'a2', currentRole: 'SCHOOL_ADMIN', newRole: 'TEACHER', activeAdminIds: ['a2'] }),
    ).toMatch(/last admin/);
  });
  it('allows promoting to admin and demoting when another admin remains', () => {
    expect(roleChangeBlockReason({ ...base, newRole: 'SCHOOL_ADMIN' })).toBeNull();
    expect(
      roleChangeBlockReason({ ...base, targetId: 'a2', currentRole: 'SCHOOL_ADMIN', newRole: 'TEACHER', activeAdminIds: ['a1', 'a2'] }),
    ).toBeNull();
  });
  it('refuses unknown roles and no-op changes', () => {
    expect(roleChangeBlockReason({ ...base, newRole: 'PARENT' })).toMatch(/Teacher, Bursar or School Admin/);
    expect(roleChangeBlockReason({ ...base, newRole: 'TEACHER' })).toMatch(/already/);
  });
});
