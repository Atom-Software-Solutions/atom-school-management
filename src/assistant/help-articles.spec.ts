import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { buildHelpIndex, parseHelpArticle, renderHelpArticles } from './help-articles';

const valid = `---
title: How to do a thing
roles: [admin, teacher]
route: /students
keywords: [thing, stuff]
---
1. Click **Thing**.
`;

describe('parseHelpArticle', () => {
  it('parses frontmatter and body', () => {
    const a = parseHelpArticle('10-thing.md', valid);
    expect(a).toEqual({
      id: '10-thing',
      title: 'How to do a thing',
      roles: ['admin', 'teacher'],
      route: '/students',
      keywords: ['thing', 'stuff'],
      body: '1. Click **Thing**.',
    });
  });

  it.each([
    ['no frontmatter', 'just text'],
    ['unknown role', valid.replace('teacher', 'parent')],
    ['bad route', valid.replace('/students', 'students')],
    ['empty body', valid.replace('1. Click **Thing**.', '')],
  ])('rejects %s', (_name, src) => {
    expect(() => parseHelpArticle('x.md', src)).toThrow(/^x\.md: /);
  });
});

describe('buildHelpIndex', () => {
  it('sorts by file name, skips the README and is stable', () => {
    const files = { 'b.md': valid, 'a.md': valid, 'README.md': '# readme' };
    const one = buildHelpIndex(files);
    expect(one.articles.map((a) => a.id)).toEqual(['a', 'b']);
    expect(buildHelpIndex({ 'a.md': valid, 'b.md': valid }).version).toBe(one.version);
  });

  it('renders articles for the prompt', () => {
    const text = renderHelpArticles(buildHelpIndex({ 'a.md': valid }));
    expect(text).toContain('<article id="a" roles="admin,teacher" route="/students">');
    expect(text).toContain('# How to do a thing');
  });
});

describe('docs/help articles', () => {
  it('are all valid', () => {
    const dir = join(__dirname, '..', '..', 'docs', 'help');
    const files: Record<string, string> = {};
    for (const f of readdirSync(dir)) files[f] = readFileSync(join(dir, f), 'utf8');
    const index = buildHelpIndex(files);
    expect(index.articles.length).toBeGreaterThanOrEqual(20);
  });
});
