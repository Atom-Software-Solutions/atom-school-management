import { jwtSecret } from './jwt-secret';

describe('jwtSecret', () => {
  it('refuses a missing secret', () => {
    expect(() => jwtSecret({})).toThrow('not set');
    expect(() => jwtSecret({ JWT_SECRET: '  ' })).toThrow('not set');
  });

  it('refuses the placeholders that shipped in this repo', () => {
    expect(() => jwtSecret({ JWT_SECRET: 'your-secret-key-change-in-production' })).toThrow('placeholder');
  });

  it('returns a real secret', () => {
    expect(jwtSecret({ JWT_SECRET: 'x'.repeat(48) })).toBe('x'.repeat(48));
  });
});
