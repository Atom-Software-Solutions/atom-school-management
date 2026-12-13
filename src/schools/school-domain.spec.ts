import { firstFreeDomain, slugifySchoolName } from './school-domain';

describe('school domain', () => {
  it.each([
    ["St. Mary's College, Kampala", 'st-marys-college-kampala'],
    ['  Atom   High School  ', 'atom-high-school'],
    ['École Française', 'ecole-francaise'],
    ['Arts & Crafts Academy', 'arts-and-crafts-academy'],
    ['A1', 'school-a1'],
    ['!!!', 'school'],
  ])('%s -> %s', (name, slug) => expect(slugifySchoolName(name)).toBe(slug));

  it('caps the length without a trailing hyphen', () => {
    const s = slugifySchoolName('x'.repeat(49) + ' yyyy');
    expect(s.length).toBeLessThanOrEqual(50);
    expect(s.endsWith('-')).toBe(false);
  });

  it('adds a number when taken', () => {
    expect(firstFreeDomain('atom', [])).toBe('atom');
    expect(firstFreeDomain('atom', ['atom'])).toBe('atom-2');
    expect(firstFreeDomain('atom', ['atom', 'atom-2', 'atom-4'])).toBe('atom-3');
  });
});
