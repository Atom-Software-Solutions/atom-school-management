import { describe as describeTask, diff, recordLabel, sensitiveView, snapshot } from './audit.logic';

describe('audit trail rules', () => {
  it('never keeps secrets; drops housekeeping and related lists', () => {
    expect(snapshot({ id: 'u1', email: 'a@b.co', password_hash: 'x', verification_token: 'y', updated_at: new Date(), adminOf: [{}] })).toEqual({
      id: 'u1',
      email: 'a@b.co',
      password_hash: '••••',
      verification_token: '••••',
    });
  });

  it('an update keeps only the fields that changed, before and after', () => {
    const d = diff(
      { id: 's1', first_name: 'Brenda', phone: '0701', updated_at: new Date(1) },
      { id: 's1', first_name: 'Brenda', phone: '0772', updated_at: new Date(2) },
    );
    expect(d).toEqual({ before: { phone: '0701' }, after: { phone: '0772' }, changedFields: ['phone'] });
  });

  it('names records and describes the task in plain words', () => {
    expect(recordLabel({ first_name: 'Brenda', last_name: 'Nakato' })).toBe('Brenda Nakato');
    expect(recordLabel({ name: 'Senior 1' })).toBe('Senior 1');
    expect(recordLabel({ id: 'm1', status: 'ABSENT', student: { first_name: 'Brenda', last_name: 'Nakato' } })).toBe('Brenda Nakato');
    const upd = { model: 'Student', id: 's1', op: 'UPDATE' as const, label: 'Brenda Nakato', before: { phone: '0701' }, after: { phone: '0772' } };
    expect(describeTask('PATCH', '/api/students/s1', [upd])).toMatchObject({ description: 'Updated student Brenda Nakato (phone)', action: 'UPDATE' });
    expect(
      describeTask('POST', '/api/guardians/s1/guardians', [
        { model: 'Guardian', id: 'g1', op: 'CREATE', label: 'Ann Kato', after: {} },
        { model: 'StudentGuardian', id: 'l1', op: 'CREATE', label: null, after: {} },
      ]).description,
    ).toBe('Added guardian Ann Kato and 1 related change');
    expect(
      describeTask('POST', '/api/students/s1/leave', [{ model: 'Student', id: 's1', op: 'UPDATE', label: 'Brenda Nakato', after: { status: 'inactive' } }])
        .description,
    ).toBe('Marked Brenda Nakato as left the school');
  });

  it('records sensitive views (details, report cards, exports), not ordinary reads', () => {
    expect(sensitiveView('GET', '/api/students/identity/STU003')).toMatchObject({ action: 'VIEW', entityType: 'Student', entityId: 'STU003' });
    expect(sensitiveView('GET', '/api/schools/x/report-cards/by-identity/auto/pdf')).toMatchObject({ action: 'EXPORT' });
    expect(sensitiveView('GET', '/api/students/directory')).toBeNull();
    expect(sensitiveView('POST', '/api/students/identity/STU003')).toBeNull();
  });
});
