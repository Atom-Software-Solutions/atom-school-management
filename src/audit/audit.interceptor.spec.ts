import { RequestContext } from '../common/request-context';
import { AuditInterceptor } from './audit.interceptor';

const run = (user: any, method: string, path: string, changes: any[], ctxSchool: string | null = null) => {
  const create = jest.fn().mockResolvedValue({});
  const interceptor = new AuditInterceptor({ auditEvent: { create } } as any);
  RequestContext.run(() => {
    RequestContext.set({ userId: user.id, schoolId: ctxSchool, role: user.role, auditChanges: changes });
    (interceptor as any).record({ user, method, ip: '1.2.3.4', params: {}, query: {} }, { statusCode: 200 }, method, path);
  });
  return create;
};

describe('writing audit entries', () => {
  const admin = { id: 'a1', role: 'SCHOOL_ADMIN', account_role: 'SCHOOL_ADMIN' };
  const support = { id: 's1', role: 'SUPER_ADMIN', account_role: 'SUPER_ADMIN' };

  it('one entry for a task with changes, in the school being worked in', () => {
    const create = run(
      admin,
      'PATCH',
      '/api/students/x',
      [{ model: 'Student', id: 'x', op: 'UPDATE', label: 'Ann', before: { phone: '1' }, after: { phone: '2' } }],
      'A',
    );
    expect(create.mock.calls[0][0].data).toMatchObject({
      school_id: 'A',
      actor_id: 'a1',
      actor_support: false,
      action: 'UPDATE',
      description: 'Updated student Ann (phone)',
    });
  });

  it("support's change to a school is filed under that school (so its School Admin sees it)", () => {
    const create = run(support, 'PATCH', '/api/schools/A', [
      { model: 'School', id: 'A', op: 'UPDATE', label: 'Ntare', before: { address: 'x' }, after: { address: 'y' } },
    ]);
    expect(create.mock.calls[0][0].data).toMatchObject({ school_id: 'A', actor_support: true });
  });

  it('no entry for reads, sign-in, or requests that changed nothing', () => {
    expect(run(admin, 'GET', '/api/students/directory', [])).not.toHaveBeenCalled();
    expect(run(admin, 'POST', '/api/auth/login', [{ model: 'User', id: 'a1', op: 'UPDATE', label: null }])).not.toHaveBeenCalled();
    expect(run(admin, 'POST', '/api/something', [])).not.toHaveBeenCalled();
  });

  it('sensitive views get an entry', () => {
    expect(run(admin, 'GET', '/api/students/identity/STU003', [], 'A').mock.calls[0][0].data).toMatchObject({ action: 'VIEW', entity_id: 'STU003' });
  });
});
