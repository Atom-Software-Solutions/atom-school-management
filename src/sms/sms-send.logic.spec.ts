import { planSms, quietHoursMessage, rowUpdateFor, settlement, smsAllowedFor, smsPreview, SmsTooLongError, smsText } from './sms-send.logic';

const g = (guardianId: string, phone: string | null, name = guardianId) => ({ guardianId, name, phone });

describe('smsText', () => {
  it('prefixes the school and makes pasted characters plain', () => {
    expect(smsText('  It’s sports day…  ', 'St. Mary’s')).toBe("St. Mary's: It's sports day...");
    expect(smsText('Hi')).toBe('Hi');
  });
});

describe('planSms', () => {
  it('sends to valid mobiles once each, and says why others are skipped', () => {
    const plan = planSms(
      [
        g('a', '0701234567', 'Ann'),
        g('b', null, 'Ben'),
        g('c', '12345', 'Cal'),
        g('d', '0414123456', 'Dee'),
        g('e', '+256 701 234 567', 'Eve'),
        g('a', '0701234567', 'Ann'),
        g('f', '+254712345678', 'Fay'),
      ],
      'Hello',
      { schoolName: 'Kampala High' },
    );
    expect(plan.text).toBe('Kampala High: Hello');
    expect(plan.sendable.map((s) => [s.guardianId, s.phone])).toEqual([
      ['a', '+256701234567'],
      ['f', '+254712345678'],
    ]);
    expect(plan.skipped.map((s) => [s.guardianId, s.code])).toEqual([
      ['b', 'NO_PHONE'],
      ['c', 'INVALID_PHONE'],
      ['d', 'NOT_MOBILE'],
      ['e', 'SAME_PHONE'],
    ]);
    expect(plan.skipped[3].reason).toBe('Same phone as Ann: sent once');
    expect(plan.credits).toBe(2);
  });

  it('costs parts × recipients, including the prefix', () => {
    const two = [g('a', '0701234567'), g('b', '0772000001')];
    // "School: " is 8 characters: 152 + 8 = 160 fits one SMS, 153 + 8 = 161 needs two
    expect(planSms(two, 'x'.repeat(152), { schoolName: 'School' }).credits).toBe(2);
    expect(planSms(two, 'x'.repeat(153), { schoolName: 'School' }).credits).toBe(4);
  });

  it('refuses messages over the part limit, naming the characters to blame', () => {
    expect(() => planSms([g('a', '0701234567')], 'x'.repeat(700))).toThrow(SmsTooLongError);
    expect(() => planSms([g('a', '0701234567')], '😀'.repeat(150), { maxParts: 4 })).toThrow(/remove 😀/);
    expect(planSms([g('a', '0701234567')], 'x'.repeat(612), { maxParts: 4 }).parts.parts).toBe(4);
  });
});

describe('rowUpdateFor', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  it('accepted carries the credits, id and cost', () => {
    expect(rowUpdateFor({ to: 'x', status: 'accepted', providerMessageId: 'm1', cost: { amount: 25, currency: 'UGX' } }, 2, now)).toEqual({
      delivery_status: 'ACCEPTED',
      status: 'sent',
      sent_at: now,
      credits: 2,
      provider_message_id: 'm1',
      provider_cost: 25,
      provider_currency: 'UGX',
    });
  });
  it('rejected and unknown cost nothing', () => {
    expect(rowUpdateFor({ to: 'x', status: 'rejected', code: 'INVALID_PHONE', reason: 'bad' }, 2, now)).toMatchObject({
      delivery_status: 'REJECTED',
      status: 'failed',
      credits: 0,
    });
    expect(rowUpdateFor({ to: 'x', status: 'unknown' }, 2, now)).toMatchObject({ delivery_status: 'UNKNOWN', status: 'pending', credits: 0 });
    expect(rowUpdateFor(undefined, 2, now)).toMatchObject({ delivery_status: 'UNKNOWN', failure_code: 'NO_PROVIDER_ANSWER' });
  });
});

describe('settlement', () => {
  const row = (delivery_status: any, credits = 0) => ({ delivery_status, credits });
  it('charges accepted, delivered and network-failed messages; nothing for rejected', () => {
    expect(settlement([row('ACCEPTED', 2), row('DELIVERED', 2), row('FAILED', 2), row('REJECTED')])).toEqual({ canSettle: true, spent: 6, pending: 0 });
  });
  it('holds while anything is queued or unknown', () => {
    expect(settlement([row('ACCEPTED', 1), row('UNKNOWN')])).toEqual({ canSettle: false, spent: 1, pending: 1 });
    expect(settlement([row('QUEUED')]).canSettle).toBe(false);
  });
  it('forced (cron, after 24h): gives back what never confirmed', () => {
    expect(settlement([row('ACCEPTED', 1), row('UNKNOWN'), row('QUEUED')], true)).toEqual({ canSettle: true, spent: 1, pending: 2 });
  });
});

describe('smsAllowedFor', () => {
  it('off unless SMS_ENABLED=true; pilot list limits schools', () => {
    expect(smsAllowedFor('s1', {})).toBe(false);
    expect(smsAllowedFor('s1', { SMS_ENABLED: 'true' })).toBe(true);
    expect(smsAllowedFor('s1', { SMS_ENABLED: 'true', SMS_PILOT_SCHOOL_IDS: 's2, s3' })).toBe(false);
    expect(smsAllowedFor('s3', { SMS_ENABLED: 'true', SMS_PILOT_SCHOOL_IDS: 's2, s3' })).toBe(true);
  });
});

describe('smsPreview', () => {
  const people = [g('a', '0701234567', 'Ann'), g('b', null, 'Ben'), g('c', '0772000001', 'Cal')];
  const unlimited = { schoolName: 'Kampala High', maxParts: Number.POSITIVE_INFINITY };

  it('shows text, parts, recipients, skipped and credits; no problems when all is well', () => {
    const p = smsPreview(planSms(people, 'Sports day Friday', unlimited), { maxParts: 4, balance: 100, enabled: true });
    expect(p).toMatchObject({
      text: 'Kampala High: Sports day Friday',
      encoding: 'GSM-7',
      parts: 1,
      tooLong: false,
      remainingInPart: 160 - 31,
      recipients: 2,
      credits: 2,
      balance: 100,
      enough: true,
      problems: [],
    });
    expect(p.skipped).toEqual([{ guardianId: 'b', name: 'Ben', reason: 'No phone number' }]);
  });

  it('lists every reason Send would be refused, without throwing', () => {
    const p = smsPreview(planSms(people, '😀'.repeat(200), unlimited), { maxParts: 4, balance: 3, enabled: false });
    expect(p.tooLong).toBe(true);
    expect(p.nonGsm).toEqual(['😀']);
    expect(p.enough).toBe(false);
    expect(p.problems).toEqual([
      'SMS isn’t available for your school yet.',
      expect.stringMatching(/^Too long: \d+ SMS parts, the most is 4\.$/),
      expect.stringMatching(/^This needs \d+ credits; your school has 3\.$/),
    ]);
  });

  it('text only (no target): just the counter, and says nobody is chosen', () => {
    const p = smsPreview(planSms([], 'Hi', unlimited), { maxParts: 4, balance: 10, enabled: true });
    expect(p).toMatchObject({ parts: 1, recipients: 0, credits: 0 });
    expect(p.problems).toEqual(['None of these guardians can get an SMS.']);
  });

  it('an empty message is a problem', () => {
    expect(smsPreview(planSms(people, '   ', unlimited), { maxParts: 4, balance: 10, enabled: true }).problems).toEqual(['Write a message.']);
  });
});

describe('opt-out', () => {
  it('opted-out guardians are skipped first and cost nothing', () => {
    const plan = planSms([{ ...g('a', '0701234567', 'Ann'), optOut: true }, g('b', '0772000001', 'Ben')], 'Hi');
    expect(plan.sendable.map((s) => s.guardianId)).toEqual(['b']);
    expect(plan.skipped).toMatchObject([{ guardianId: 'a', code: 'OPTED_OUT', reason: 'Asked not to get SMS' }]);
    expect(plan.credits).toBe(1);
  });
  it('their phone does not block another guardian sharing it', () => {
    const plan = planSms([{ ...g('a', '0701234567'), optOut: true }, g('b', '0701234567')], 'Hi');
    expect(plan.sendable.map((s) => s.guardianId)).toEqual(['b']);
  });
});

describe('quietHoursMessage (Kampala = UTC+3)', () => {
  const at = (kampalaHour: number, min = 0) => new Date(Date.UTC(2026, 11, 20, (kampalaHour - 3 + 24) % 24, min));
  it('off when unset or malformed', () => {
    expect(quietHoursMessage(at(23), undefined)).toBeNull();
    expect(quietHoursMessage(at(23), 'night')).toBeNull();
    expect(quietHoursMessage(at(23), '25-7')).toBeNull();
    expect(quietHoursMessage(at(23), '7-7')).toBeNull();
  });
  it('a window across midnight: 21-7', () => {
    expect(quietHoursMessage(at(20, 59), '21-7')).toBeNull();
    expect(quietHoursMessage(at(21), '21-7')).toBe('SMS can’t be sent between 9pm and 7am (Kampala time). Try again after 7am.');
    expect(quietHoursMessage(at(0), '21-7')).not.toBeNull();
    expect(quietHoursMessage(at(6, 59), '21-7')).not.toBeNull();
    expect(quietHoursMessage(at(7), '21-7')).toBeNull();
  });
  it('a window within a day: 12-14', () => {
    expect(quietHoursMessage(at(13), '12-14')).toMatch(/between 12pm and 2pm/);
    expect(quietHoursMessage(at(14), '12-14')).toBeNull();
  });
  it('the preview lists it as a problem', () => {
    const p = smsPreview(planSms([g('a', '0701234567')], 'Hi'), { maxParts: 4, balance: 5, enabled: true, quietMessage: 'Quiet' });
    expect(p.problems).toEqual(['Quiet']);
  });
});
