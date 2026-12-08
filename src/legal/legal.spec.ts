import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { isTermsExempt, reminderKind, requirements, schoolStatus, staleAcceptance, userStatus, type PublishedDoc } from './legal.logic';
import { LegalService, TERMS_NOT_ACCEPTED, type LegalActor } from './legal.service';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
function doc(id: string, type: PublishedDoc['type'], version: string, opts: Partial<PublishedDoc> = {}): PublishedDoc {
  return {
    id,
    type,
    version,
    title: `${type} ${version}`,
    is_material: true,
    effective_at: d(version),
    published_at: d(version),
    subprocessors: [],
    change_summary: null,
    ...opts,
  };
}

const TOS1 = doc('tos1', 'TERMS_OF_SERVICE', '2026-12-01');
const DPA1 = doc('dpa1', 'DPA', '2026-12-01', { subprocessors: ['Neon', 'Anthropic'] });
const AUP1 = doc('aup1', 'ACCEPTABLE_USE', '2026-12-01');
const PP1 = doc('pp1', 'PRIVACY_POLICY', '2026-12-01');
const V1 = [TOS1, DPA1, AUP1, PP1];

describe('requirements', () => {
  it('ignores versions not yet in effect, and a minor update keeps the material one required', () => {
    const minor = doc('tos2', 'TERMS_OF_SERVICE', '2027-01-01', { is_material: false });
    const future = doc('tos3', 'TERMS_OF_SERVICE', '2027-06-01');
    const r = requirements([TOS1, minor, future], d('2027-02-01')).get('TERMS_OF_SERVICE')!;
    expect(r.current.id).toBe('tos2');
    expect(r.required.id).toBe('tos1');
  });
});

describe('school and user status', () => {
  const reqs = requirements(V1, d('2026-12-10'));

  it('existing schools get one month from the effective date, then are blocked', () => {
    const base = { reqs, docs: V1, acceptedIds: new Set<string>(), createdAt: d('2026-01-01'), graceDays: 31 };
    const during = schoolStatus({ ...base, now: d('2026-12-10') });
    expect(during.outstanding.map((o) => o.type).sort()).toEqual(['DPA', 'TERMS_OF_SERVICE']);
    expect(during.blocked).toBe(false);
    expect(during.deadline).toEqual(d('2027-01-01'));
    expect(schoolStatus({ ...base, now: d('2027-01-01') }).blocked).toBe(true);
  });

  it('new schools get no grace', () => {
    const s = schoolStatus({ reqs, docs: V1, acceptedIds: new Set(), createdAt: d('2026-12-05'), now: d('2026-12-10') });
    expect(s.blocked).toBe(true);
  });

  it('support can extend the deadline', () => {
    const s = schoolStatus({
      reqs: requirements(V1, d('2027-01-15')),
      docs: V1,
      acceptedIds: new Set(),
      createdAt: d('2026-01-01'),
      deadlineOverride: d('2027-02-01'),
      now: d('2027-01-15'),
    });
    expect(s.blocked).toBe(false);
    expect(s.deadline).toEqual(d('2027-02-01'));
  });

  it('accepted documents are satisfied; a minor update only shows a notice', () => {
    const minor = doc('pp2', 'PRIVACY_POLICY', '2027-01-01', { is_material: false, change_summary: 'Clearer wording' });
    const docs = [...V1, minor];
    const s = userStatus({
      reqs: requirements(docs, d('2027-01-05')),
      docs,
      acceptedIds: new Set(['aup1', 'pp1']),
      createdAt: d('2026-01-01'),
      now: d('2027-01-05'),
    });
    expect(s.outstanding).toEqual([]);
    expect(s.blocked).toBe(false);
    expect(s.notices).toEqual([{ type: 'PRIVACY_POLICY', version: '2027-01-01', title: minor.title, changeSummary: 'Clearer wording' }]);
  });

  it('a material update asks again, with a fresh month of grace', () => {
    const tos2 = doc('tos2', 'TERMS_OF_SERVICE', '2027-03-01', { change_summary: 'New plans' });
    const docs = [...V1, tos2];
    const s = schoolStatus({
      reqs: requirements(docs, d('2027-03-05')),
      docs,
      acceptedIds: new Set(['tos1', 'dpa1']),
      createdAt: d('2026-01-01'),
      now: d('2027-03-05'),
      graceDays: 31,
    });
    expect(s.outstanding).toMatchObject([{ type: 'TERMS_OF_SERVICE', documentId: 'tos2', changeSummary: 'New plans' }]);
    expect(s.deadline).toEqual(d('2027-04-01'));
  });

  it('grace length comes from TERMS_GRACE_DAYS (0 = blocked straight away)', () => {
    const { graceDaysFromEnv, DEFAULT_GRACE_DAYS } = jest.requireActual('./legal.logic');
    // undefined falls back to process.env, so clear any local TERMS_GRACE_DAYS for this check.
    const saved = process.env.TERMS_GRACE_DAYS;
    delete process.env.TERMS_GRACE_DAYS;
    try {
      expect(graceDaysFromEnv(undefined)).toBe(DEFAULT_GRACE_DAYS);
    } finally {
      if (saved !== undefined) process.env.TERMS_GRACE_DAYS = saved;
    }
    expect(graceDaysFromEnv('14')).toBe(14);
    expect(graceDaysFromEnv('0')).toBe(0);
    expect(graceDaysFromEnv('abc')).toBe(DEFAULT_GRACE_DAYS);
    const base = { reqs, docs: V1, acceptedIds: new Set<string>(), createdAt: d('2026-01-01'), now: d('2026-12-10') };
    expect(schoolStatus({ ...base, graceDays: 0 }).blocked).toBe(true);
    expect(schoolStatus({ ...base, graceDays: 14 }).deadline).toEqual(d('2026-12-15'));
  });
});

describe('isTermsExempt', () => {
  it('keeps sign-in, the terms and support open', () => {
    for (const p of ['/api/auth/login', '/api/auth/profile', '/api/legal/status', '/api/support/tickets', '/api/support/tickets/1'])
      expect(isTermsExempt(p)).toBe(true);
    for (const p of ['/api/students', '/api/legalese', '/api/assistant/conversations', '/api/schools/1'])
      expect(isTermsExempt(p)).toBe(false);
  });
});

describe('staleAcceptance', () => {
  const reqs = requirements(V1, d('2026-12-10'));
  it('requires exactly the current versions', () => {
    expect(staleAcceptance(['TERMS_OF_SERVICE', 'DPA'], reqs, ['tos1', 'dpa1'])).toBeNull();
    expect(staleAcceptance(['TERMS_OF_SERVICE', 'DPA'], reqs, ['tos1'])).toMatch(/current version/);
    expect(staleAcceptance(['TERMS_OF_SERVICE', 'DPA'], reqs, ['tos1', 'dpa1', 'old'])).toMatch(/not the current/);
    expect(staleAcceptance(['TERMS_OF_SERVICE'], requirements([], d('2026-12-10')), [])).toMatch(/no terms/);
  });
});

describe('LegalService', () => {
  // The test documents take effect on 2026-12-01
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(d('2026-12-10')));
  afterEach(() => jest.useRealTimers());

  function setup(opts: { docs?: PublishedDoc[]; schoolAccepted?: string[]; userAccepted?: string[]; schoolCreated?: Date } = {}) {
    const prisma: any = {
      legalDocument: { findMany: jest.fn(async () => opts.docs ?? V1) },
      userAgreement: {
        findMany: jest.fn(async () => (opts.userAccepted ?? []).map((document_id) => ({ document_id }))),
        createMany: jest.fn(async () => ({ count: 2 })),
      },
      schoolAgreement: { createMany: jest.fn(async () => ({ count: 2 })), findFirst: jest.fn(async () => ({ id: 'a' })) },
      school: {
        findUnique: jest.fn(async () => ({
          id: 's1',
          name: 'Kira High',
          created_at: opts.schoolCreated ?? d('2020-01-01'),
          terms_deadline: null,
          agreements: (opts.schoolAccepted ?? []).map((document_id) => ({ document_id })),
        })),
      },
    };
    const email = { sendEmail: jest.fn(async () => undefined) };
    return { service: new LegalService(prisma, email as any), prisma, email };
  }
  const admin: LegalActor = { id: 'u1', role: 'SCHOOL_ADMIN', accountRole: 'SCHOOL_ADMIN', createdAt: d('2020-01-01'), schoolId: 's1', email: 'a@x.com' };
  const teacher: LegalActor = { ...admin, id: 'u2', role: 'TEACHER', accountRole: 'TEACHER' };

  it('does nothing while nothing is published', async () => {
    const { service, prisma } = setup({ docs: [] });
    await expect(service.assertAccepted(teacher, '/api/students')).resolves.toBeUndefined();
    expect(prisma.school.findUnique).not.toHaveBeenCalled();
  });

  it("blocks after the deadline with TERMS_NOT_ACCEPTED, telling teachers it's the admin's job", async () => {
    const { service } = setup();
    jest.useFakeTimers().setSystemTime(d('2027-02-01'));
    try {
      const err = await service.assertAccepted(teacher, '/api/students').catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      const body = err.getResponse();
      expect(body.code).toBe(TERMS_NOT_ACCEPTED);
      expect(body.message).toMatch(/school admin needs to accept/);
      await expect(service.assertAccepted(teacher, '/api/legal/status')).resolves.toBeUndefined();
      // Support is never asked
      await expect(service.assertAccepted({ ...admin, accountRole: 'SUPER_ADMIN', role: 'SUPER_ADMIN' }, '/api/students')).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('only a School Admin can accept for the school, and only the current versions', async () => {
    const { service, prisma, email } = setup();
    const body = { documentIds: ['tos1', 'dpa1'], signatoryName: 'Jane N', signatoryTitle: 'Director', confirmedAuthority: true };
    await expect(service.acceptForSchool(teacher, body, {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.acceptForSchool(admin, { ...body, documentIds: ['tos1'] }, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.acceptForSchool(admin, { ...body, confirmedAuthority: false }, {})).rejects.toBeInstanceOf(BadRequestException);

    await service.acceptForSchool(admin, body, { ip: '1.2.3.4', userAgent: 'UA' });
    const rows = prisma.schoolAgreement.createMany.mock.calls[0][0];
    expect(rows.skipDuplicates).toBe(true);
    expect(rows.data).toEqual([
      expect.objectContaining({ school_id: 's1', document_id: 'tos1', accepted_by: 'u1', signatory_title: 'Director', ip_address: '1.2.3.4' }),
      expect.objectContaining({ document_id: 'dpa1' }),
    ]);
    expect(email.sendEmail).toHaveBeenCalled();
  });

  it('users accept their own documents in the school they act in', async () => {
    const { service, prisma } = setup();
    await service.acceptForUser(teacher, { documentIds: ['aup1', 'pp1'] }, {});
    expect(prisma.userAgreement.createMany.mock.calls[0][0].data[0]).toMatchObject({ user_id: 'u2', school_id: 's1' });
    await expect(service.acceptForUser(teacher, { documentIds: ['tos1', 'dpa1'] }, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('schoolHasAccepted checks the sub-processor list (Ask Atom data tools need Anthropic)', async () => {
    const { service, prisma } = setup();
    expect(await service.schoolHasAccepted('s1', 'DPA', 'Anthropic', d('2026-12-10'))).toBe(true);
    expect(prisma.schoolAgreement.findFirst.mock.calls[0][0].where.document_id.in).toEqual(['dpa1']);
    expect(await service.schoolHasAccepted('s1', 'DPA', 'OpenAI', d('2026-12-10'))).toBe(false);
  });
});

describe('reminderKind', () => {
  const eff = d('2026-12-01');
  const deadline = d('2027-01-01');
  it('sends on the effective day, 7 days before and on the deadline day only', () => {
    expect(reminderKind(new Date('2026-12-01T09:00:00Z'), eff, deadline)).toBe('first');
    expect(reminderKind(d('2026-12-02'), eff, deadline)).toBeNull();
    expect(reminderKind(new Date('2026-12-25T23:00:00Z'), eff, deadline)).toBe('week');
    expect(reminderKind(new Date('2027-01-01T00:00:00Z'), eff, deadline)).toBe('final');
    expect(reminderKind(d('2027-01-02'), eff, deadline)).toBeNull();
    expect(reminderKind(d('2026-12-10'), eff, null)).toBeNull();
  });
});

describe('validateSchoolAcceptance (Create School)', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(d('2026-12-10')));
  afterEach(() => jest.useRealTimers());
  const make = (docs: PublishedDoc[]) =>
    new LegalService({ legalDocument: { findMany: jest.fn(async () => docs) } } as any, {} as any);
  const body = { documentIds: ['tos1', 'dpa1'], signatoryName: 'Jane N', signatoryTitle: 'Director', confirmedAuthority: true };

  it('is not needed before the terms are published', async () => {
    await expect(make([]).validateSchoolAcceptance(undefined)).resolves.toBe(false);
  });
  it('is required once they are, and must be complete and current', async () => {
    const s = make(V1);
    await expect(s.validateSchoolAcceptance(undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.validateSchoolAcceptance({ ...body, signatoryTitle: ' ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.validateSchoolAcceptance({ ...body, documentIds: ['tos1'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.validateSchoolAcceptance(body)).resolves.toBe(true);
  });
});

describe('validateUserAcceptance (Register, invited user setting a password)', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(d('2026-12-10')));
  afterEach(() => jest.useRealTimers());
  const make = (docs: PublishedDoc[]) =>
    new LegalService({ legalDocument: { findMany: jest.fn(async () => docs) } } as any, {} as any);

  it('records nothing before the user documents are published', async () => {
    await expect(make([TOS1, DPA1]).validateUserAcceptance(undefined, true)).resolves.toBe(false);
  });
  it('is required on Register and activation, and must be exactly the current versions', async () => {
    const s = make(V1);
    await expect(s.validateUserAcceptance(undefined, true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.validateUserAcceptance([], true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.validateUserAcceptance(['aup1'], true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.validateUserAcceptance(['aup1', 'pp1', 'tos1'], true)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.validateUserAcceptance(['aup1', 'pp1'], true)).resolves.toBe(true);
  });
  it('is optional on a normal password reset, but still checked when given', async () => {
    const s = make(V1);
    await expect(s.validateUserAcceptance(undefined, false)).resolves.toBe(false);
    await expect(s.validateUserAcceptance(['aup1'], false)).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.validateUserAcceptance(['aup1', 'pp1'], false)).resolves.toBe(true);
  });
});
