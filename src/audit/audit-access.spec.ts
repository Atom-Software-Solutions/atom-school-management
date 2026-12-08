import { presentActor, scopeFilter } from './audit-access';

const teacher = { id: 't1', role: 'TEACHER', accountRole: 'TEACHER', schoolId: 'A' };
const admin = { id: 'a1', role: 'SCHOOL_ADMIN', accountRole: 'SCHOOL_ADMIN', schoolId: 'A' };
const support = { id: 's1', role: 'SUPER_ADMIN', accountRole: 'SUPER_ADMIN', schoolId: null };

describe('who can read which audit entries', () => {
  it('everyone sees their own entries', () => {
    expect(scopeFilter(teacher, 'mine')).toEqual({ actor_id: 't1' });
  });

  it("a teacher can't see the school's trail, or another school's", () => {
    expect(() => scopeFilter(teacher, 'school')).toThrow(/Only a School Admin/);
    expect(() => scopeFilter(teacher, 'all')).toThrow(/Only Atom support/);
  });

  it("a School Admin sees their school only, never another school's", () => {
    expect(scopeFilter(admin, 'school')).toEqual({ school_id: 'A' });
    expect(() => scopeFilter(admin, 'school', 'B')).toThrow(/your own school/);
    expect(() => scopeFilter(admin, 'all')).toThrow(/Only Atom support/);
  });

  it('support sees any school, or all of them', () => {
    expect(scopeFilter(support, 'school', 'B')).toEqual({ school_id: 'B' });
    expect(scopeFilter(support, 'all')).toEqual({});
    expect(() => scopeFilter(support, 'school')).toThrow(/Choose a school/);
  });

  it('schools see support staff as "Atom support", and no IP addresses', () => {
    const row = { actor_id: 's1', actor_support: true, ip_address: '1.2.3.4' };
    expect(presentActor(row, 'Joel E', admin)).toEqual({ actorId: null, actorName: 'Atom support', isSupport: true, ipAddress: null });
    expect(presentActor(row, 'Joel E', support)).toEqual({ actorId: 's1', actorName: 'Joel E', isSupport: true, ipAddress: '1.2.3.4' });
    expect(presentActor({ actor_id: 'a1', actor_support: false, ip_address: '5.6.7.8' }, 'Ann K', admin).ipAddress).toBeNull();
  });
});
