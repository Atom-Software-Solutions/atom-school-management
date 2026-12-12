import { corsOriginCheck } from './cors-config';

const prod = (CORS_ORIGIN?: string) => ({ NODE_ENV: 'production', CORS_ORIGIN });

describe('corsOriginCheck', () => {
  it('refuses to start in production without a list, or with "*"', () => {
    expect(() => corsOriginCheck(prod())).toThrow('CORS_ORIGIN');
    expect(() => corsOriginCheck(prod('*'))).toThrow('CORS_ORIGIN');
    expect(() => corsOriginCheck(prod('https://app.atom.com, *'))).toThrow('CORS_ORIGIN');
    expect(() => corsOriginCheck({ VERCEL: '1' })).toThrow('CORS_ORIGIN');
  });

  it('allows only the listed origins', () => {
    const ok = corsOriginCheck(prod('https://app.atom.com, https://admin.atom.com/'));
    expect(ok('https://app.atom.com')).toBe(true);
    expect(ok('https://admin.atom.com')).toBe(true);
    expect(ok('https://evil.com')).toBe(false);
    expect(ok('https://app.atom.com.evil.com')).toBe(false);
    expect(ok('http://app.atom.com')).toBe(false);
  });

  it('lets requests without an Origin through (not cross-site browser requests)', () => {
    expect(corsOriginCheck(prod('https://app.atom.com'))(undefined)).toBe(true);
  });

  it('matches Vercel Preview frontends with * inside one label only', () => {
    const ok = corsOriginCheck(prod('https://atom-frontend-*-atom-team.vercel.app'));
    expect(ok('https://atom-frontend-git-feature-x-atom-team.vercel.app')).toBe(true);
    expect(ok('https://atom-frontend-a.b-atom-team.vercel.app')).toBe(false);
    expect(ok('https://atom-frontend-x-atom-team.vercel.app.evil.com')).toBe(false);
    expect(ok('https://evil.com/atom-frontend-x-atom-team.vercel.app')).toBe(false);
  });

  it('treats dots in the list literally', () => {
    expect(corsOriginCheck(prod('https://app.atom.com'))('https://appxatom.com')).toBe(false);
  });

  it('allows any origin in local development when unset', () => {
    expect(corsOriginCheck({ NODE_ENV: 'development' })('http://localhost:5173')).toBe(true);
  });
});
