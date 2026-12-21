import { classifyEmail } from './email-lookup.logic';

const user = (over: Partial<Parameters<typeof classifyEmail>[1] & object> = {}) => ({
  first_name: 'Jane',
  last_name: 'Okello',
  role: 'TEACHER',
  deleted_at: null,
  password_set_at: new Date(),
  ...over,
});

describe('classifyEmail', () => {
  it('rejects something that is not an email', () => {
    expect(classifyEmail('jane', null, false)).toEqual({ status: 'invalid' });
  });
  it('is new when no account has the email', () => {
    expect(classifyEmail('jane@school.ug', null, false)).toEqual({ status: 'new' });
  });
  it('names the existing account that will be added back', () => {
    expect(classifyEmail('jane@school.ug', user(), false)).toEqual({ status: 'existing', firstName: 'Jane', lastName: 'Okello', hasPassword: true });
    expect(classifyEmail('jane@school.ug', user({ password_set_at: null }), false)).toMatchObject({ hasPassword: false });
  });
  it('says when they are already at this school', () => {
    expect(classifyEmail('jane@school.ug', user(), true)).toEqual({ status: 'member', firstName: 'Jane', lastName: 'Okello' });
  });
  it('does not name deleted or non-staff accounts', () => {
    expect(classifyEmail('jane@school.ug', user({ deleted_at: new Date() }), false)).toEqual({ status: 'deleted' });
    expect(classifyEmail('jane@school.ug', user({ role: 'PARENT' }), false)).toEqual({ status: 'not_staff' });
    expect(classifyEmail('jane@school.ug', user({ role: 'SUPER_ADMIN' }), false)).toEqual({ status: 'not_staff' });
  });
});
