import { deviceLabel, nextActivity, sessionEnd } from './activity.logic';

const t = (iso: string) => new Date(`2026-12-08T${iso}:00Z`);

describe('time on Atom', () => {
  it('counts time between requests, writing at most every 2 minutes', () => {
    const s = { created_at: t('08:00'), last_active_at: null, active_seconds: 0 };
    expect(nextActivity(s, t('08:01'))).toEqual({ last_active_at: t('08:01'), active_seconds: 60 });
    expect(nextActivity({ ...s, last_active_at: t('08:10'), active_seconds: 600 }, new Date('2026-12-08T08:11:00Z'))).toBeNull();
    expect(nextActivity({ ...s, last_active_at: t('08:10'), active_seconds: 600 }, t('08:15'))).toEqual({ last_active_at: t('08:15'), active_seconds: 900 });
  });

  it('a gap over 30 minutes is a break, not time on', () => {
    expect(nextActivity({ created_at: t('08:00'), last_active_at: t('08:10'), active_seconds: 600 }, t('10:00'))).toEqual({
      last_active_at: t('10:00'),
      active_seconds: 600,
    });
  });

  it('how a session stands or ended', () => {
    const base = { is_active: true, revoked_at: null, ended_reason: null, expires_at: t('23:00'), created_at: t('08:00') };
    expect(sessionEnd({ ...base, last_active_at: t('09:58') }, t('10:00'))).toBe('ON_NOW');
    expect(sessionEnd({ ...base, last_active_at: t('09:00') }, t('10:00'))).toBe('IDLE');
    expect(sessionEnd({ ...base, last_active_at: null, expires_at: t('09:00') }, t('10:00'))).toBe('TIMED_OUT');
    expect(sessionEnd({ ...base, is_active: false, revoked_at: t('09:00'), ended_reason: 'SIGNED_OUT', last_active_at: null }, t('10:00'))).toBe('SIGNED_OUT');
    expect(sessionEnd({ ...base, is_active: false, revoked_at: t('09:00'), ended_reason: 'REVOKED', last_active_at: null }, t('10:00'))).toBe('REVOKED');
    // closed before reasons were recorded
    expect(sessionEnd({ ...base, is_active: false, revoked_at: t('09:00'), last_active_at: null }, t('10:00'))).toBe('ENDED');
  });

  it('device labels', () => {
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe(
      'Chrome on Windows',
    );
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')).toBe('Chrome on Android');
    expect(deviceLabel(null)).toBe('Unknown device');
  });
});

describe('unusual sign-ins', () => {
  const { flagsFor } = require('./activity.logic');
  const { countryOf } = require('../auth/request-origin');
  const now = new Date('2026-12-08T12:00:00Z');
  const at = (h: number, location: string | null = null) => ({ created_at: new Date(now.getTime() - h * 3600e3), location });

  it('flags 5 or more failed sign-ins in a day', () => {
    expect(flagsFor([], [at(1), at(2), at(3), at(4), at(5)], now, countryOf)).toEqual([{ kind: 'FAILED_SIGN_INS', count: 5 }]);
    expect(flagsFor([], [at(1), at(2), at(3), at(4), at(30)], now, countryOf)).toEqual([]);
  });

  it('flags a sign-in from a country not seen before; not when there is no earlier location', () => {
    expect(flagsFor([at(1, 'Nairobi, KE'), at(48, 'Kampala, UG'), at(96, 'Mbarara, UG')], [], now, countryOf)).toEqual([
      { kind: 'NEW_COUNTRY', country: 'KE' },
    ]);
    expect(flagsFor([at(1, 'Entebbe, UG'), at(48, 'Kampala, UG')], [], now, countryOf)).toEqual([]);
    expect(flagsFor([at(1, 'Nairobi, KE'), at(48, null)], [], now, countryOf)).toEqual([]);
  });
});
