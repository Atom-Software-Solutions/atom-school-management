import { allocate, messageCost, monthKey, splitSpend } from './credits.logic';

describe('credits logic', () => {
  it('monthKey follows Kampala time', () => {
    expect(monthKey(new Date('2026-11-30T20:59:00Z'))).toBe('2026-11');
    expect(monthKey(new Date('2026-11-30T21:00:00Z'))).toBe('2026-12');
    expect(monthKey(new Date('2026-12-31T21:30:00Z'))).toBe('2027-01');
  });

  describe('allocate', () => {
    it('uses the allowance before top-ups', () => {
      expect(allocate({ ALLOWANCE: 100, TOPUP: 500 }, 80)).toEqual([{ bucket: 'ALLOWANCE', amount: 80 }]);
      expect(allocate({ ALLOWANCE: 100, TOPUP: 500 }, 150)).toEqual([
        { bucket: 'ALLOWANCE', amount: 100 },
        { bucket: 'TOPUP', amount: 50 },
      ]);
    });

    it('takes nothing when the school is short (a bulk send never half-starts)', () => {
      expect(allocate({ ALLOWANCE: 100, TOPUP: 20 }, 121)).toBeNull();
      expect(allocate({ ALLOWANCE: 0, TOPUP: 0 }, 1)).toBeNull();
    });

    it('treats a negative bucket as empty', () => {
      expect(allocate({ ALLOWANCE: -5, TOPUP: 10 }, 10)).toEqual([{ bucket: 'TOPUP', amount: 10 }]);
    });
  });

  describe('splitSpend', () => {
    const held = [
      { bucket: 'ALLOWANCE' as const, amount: 100 },
      { bucket: 'TOPUP' as const, amount: 50 },
    ];
    it('charges the allowance first so unused top-ups go back', () => {
      expect(splitSpend(held, 120)).toEqual([
        { bucket: 'ALLOWANCE', amount: 100 },
        { bucket: 'TOPUP', amount: 20 },
      ]);
    });
    it('a failed send charges nothing', () => {
      expect(splitSpend(held, 0)).toEqual([
        { bucket: 'ALLOWANCE', amount: 0 },
        { bucket: 'TOPUP', amount: 0 },
      ]);
    });
  });

  it('messageCost: SMS per part, WhatsApp 2, email free', () => {
    expect(messageCost('SMS', 'x'.repeat(160))).toBe(1);
    expect(messageCost('SMS', 'x'.repeat(300))).toBe(2);
    expect(messageCost('SMS', 'x'.repeat(307))).toBe(3); // parts after the first hold 153
    expect(messageCost('SMS', 'x'.repeat(100) + '😀')).toBe(2); // emoji: 70 per SMS
    expect(messageCost('SMS', '')).toBe(1);
    expect(messageCost('WHATSAPP', 'hi')).toBe(2);
    expect(messageCost('EMAIL', 'x'.repeat(5000))).toBe(0);
  });
});
