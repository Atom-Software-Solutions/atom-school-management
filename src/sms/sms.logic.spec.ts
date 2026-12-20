import { E164, isUgandaMobile, toE164 } from './phone.logic';
import { smsParts, toSmsFriendly } from './sms-parts.logic';

describe('toE164', () => {
  it.each([
    '0701234567',
    '0701 234-567',
    '701234567',
    '256701234567',
    '+256701234567',
    '+256 701 234 567',
    '00256701234567',
    '+256 0701234567',
    '(0701) 234.567',
  ])('%s -> +256701234567', (raw) => {
    expect(toE164(raw)).toBe('+256701234567');
  });

  it('keeps other countries given with + or 00', () => {
    expect(toE164('+254712345678')).toBe('+254712345678');
    expect(toE164('0044 7911 123456')).toBe('+447911123456');
  });

  it.each(['', '   ', '12345', '07012345', '070123456789', '+2567012345', 'call me', '+256-70x-123', null, undefined])('rejects %p', (raw) => {
    expect(toE164(raw as string)).toBeNull();
  });

  it('reads local numbers against another country when asked', () => {
    expect(toE164('0712345678', '254')).toBe('+254712345678');
  });

  it('isUgandaMobile tells mobiles from landlines', () => {
    expect(isUgandaMobile('+256701234567')).toBe(true);
    expect(isUgandaMobile('+256772000000')).toBe(true);
    expect(isUgandaMobile('+256414123456')).toBe(false);
    expect(isUgandaMobile('+254712345678')).toBe(false);
  });

  it('E164 matches what toE164 returns', () => {
    expect(E164.test(toE164('0701234567')!)).toBe(true);
    expect(E164.test('0701234567')).toBe(false);
  });
});

describe('smsParts', () => {
  it('plain text: 160 in one, then 153 a part', () => {
    expect(smsParts('')).toMatchObject({ encoding: 'GSM-7', parts: 1, remaining: 160 });
    expect(smsParts('x'.repeat(160))).toMatchObject({ parts: 1, remaining: 0 });
    expect(smsParts('x'.repeat(161))).toMatchObject({ parts: 2, remaining: 145 });
    expect(smsParts('x'.repeat(306))).toMatchObject({ parts: 2, remaining: 0 });
    expect(smsParts('x'.repeat(307))).toMatchObject({ parts: 3 });
  });

  it('extended characters take two slots and are never split', () => {
    expect(smsParts('€'.repeat(80))).toMatchObject({ encoding: 'GSM-7', parts: 1, length: 160 });
    expect(smsParts('€'.repeat(81)).parts).toBe(2);
    // 152 plain + "{" (2 wide) does not fit in part one's 153: it moves to part two
    expect(smsParts('x'.repeat(152) + '{' + 'x'.repeat(10))).toMatchObject({ parts: 2, length: 164 });
  });

  it('one emoji or curly quote turns the whole message UCS-2', () => {
    expect(smsParts('x'.repeat(70) + '’')).toMatchObject({ encoding: 'UCS-2', parts: 2, nonGsm: ['’'] });
    expect(smsParts('x'.repeat(70))).toMatchObject({ encoding: 'GSM-7', parts: 1 });
    expect(smsParts('é'.repeat(70)).encoding).toBe('GSM-7');
    expect(smsParts('x'.repeat(69) + 'ą')).toMatchObject({ encoding: 'UCS-2', parts: 1, remaining: 0 });
    expect(smsParts('x'.repeat(67 * 2 + 1) + 'ą').parts).toBe(3);
  });

  it('emoji count as two UTF-16 units and stay whole', () => {
    expect(smsParts('😀')).toMatchObject({ encoding: 'UCS-2', parts: 1, length: 2 });
    expect(smsParts('😀'.repeat(35))).toMatchObject({ parts: 1, length: 70 });
    // 66 units then an emoji: it goes whole into part two
    expect(smsParts('ą'.repeat(66) + '😀' + 'x'.repeat(3))).toMatchObject({ parts: 2, length: 71 });
  });

  it('toSmsFriendly keeps pasted text in GSM-7', () => {
    const pasted = '“Fees are due” – it’s Friday…\u00A0Thanks';
    expect(smsParts(pasted).encoding).toBe('UCS-2');
    const plain = toSmsFriendly(pasted);
    expect(plain).toBe('"Fees are due" - it\'s Friday... Thanks');
    expect(smsParts(plain).encoding).toBe('GSM-7');
  });
});
