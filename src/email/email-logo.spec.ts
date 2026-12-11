import { withLogo } from './email.service';

describe('Atom logo in emails', () => {
  const page = '<div style="max-width: 600px; margin: 0 auto;"><h2>Set your password</h2></div>';

  it('sits inside the email content box, above the heading', () => {
    const out = withLogo(page, true);
    expect(out.startsWith('<div style="max-width: 600px; margin: 0 auto;"><div style="text-align: center')).toBe(true);
    expect(out.indexOf('cid:atom-logo@atom')).toBeLessThan(out.indexOf('<h2>'));
  });

  it('is wrapped in a link with no address (no Gmail buttons, clicking does nothing)', () => {
    const out = withLogo(page, true);
    expect(out).toMatch(/<a style="[^"]*"><img src="cid:atom-logo@atom"/);
    expect(out).not.toMatch(/href=|target=/);
  });

  it('keeps the 180px size and has no alt text for the inbox preview', () => {
    const out = withLogo(page, true);
    expect(out).toContain('width="180"');
    expect(out).toContain('alt=""');
  });

  it('is added once, and not at all without the logo file', () => {
    const once = withLogo(page, true);
    expect(withLogo(once, true)).toBe(once);
    expect(withLogo(page, false)).toBe(page);
  });
});

describe('Logo loaded from the web (no attachment in the Gmail inbox)', () => {
  const { publicLogoUrl } = require('./email.service');

  it('uses the public backend address', () => {
    expect(publicLogoUrl({ BACKEND_URL: 'https://atom-api.vercel.app/api' })).toBe('https://atom-api.vercel.app/static/atom-logo-email.png');
  });

  it('attaches instead when the backend is local or not https', () => {
    expect(publicLogoUrl({ BACKEND_URL: 'http://localhost:3030/api' })).toBeNull();
    expect(publicLogoUrl({ BACKEND_URL: 'https://localhost:3030/api' })).toBeNull();
    expect(publicLogoUrl({})).toBeNull();
  });

  it('EMAIL_LOGO_URL wins when set', () => {
    expect(publicLogoUrl({ EMAIL_LOGO_URL: 'https://cdn.example/logo.png', BACKEND_URL: 'https://x.app/api' })).toBe('https://cdn.example/logo.png');
  });

  it('puts the web address in the email', () => {
    const out = withLogo('<div><p>Hi</p></div>', false, 'https://x.app/static/atom-logo-email.png');
    expect(out).toContain('<img src="https://x.app/static/atom-logo-email.png"');
    expect(out).not.toContain('cid:');
  });
});
