import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { hashContent, LEGAL_DOCUMENT_TYPES, parseLegalDocument } from './legal-documents';

describe('legal documents', () => {
  const dir = join(__dirname, '..', '..', 'docs', 'legal');
  const docs = readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => parseLegalDocument(f, readFileSync(join(dir, f), 'utf8')));

  it('has exactly one draft of each document type', () => {
    expect(docs.map((d) => d.type).sort()).toEqual([...LEGAL_DOCUMENT_TYPES].sort());
  });

  it('the DPA lists Anthropic as a sub-processor (needed before Ask Atom reads school data)', () => {
    const dpa = docs.find((d) => d.type === 'DPA')!;
    expect(dpa.subprocessors).toContain('Anthropic');
    expect(dpa.content).toContain('Anthropic');
  });

  it('states the agreed retention rules', () => {
    const all = docs.map((d) => d.content).join('\n');
    expect(all).toMatch(/restored for \*{0,2}6 months/);
    expect(all).toMatch(/12 months/);
  });

  it('hashes ignore line endings, so the same text always has the same hash', () => {
    const src = '---\ntype: DPA\nversion: 2026-12-01\ntitle: X\n---\nHello\nWorld\n';
    const a = parseLegalDocument('a.md', src);
    const b = parseLegalDocument('b.md', src.replace(/\n/g, '\r\n'));
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).toBe(hashContent('Hello\nWorld\n'));
  });

  it('rejects bad frontmatter', () => {
    expect(() => parseLegalDocument('x.md', '---\ntype: NOPE\nversion: 2026-12-01\ntitle: X\n---\nbody')).toThrow(
      'x.md: unknown type',
    );
    expect(() => parseLegalDocument('x.md', '---\ntype: DPA\nversion: v1\ntitle: X\n---\nbody')).toThrow('version');
  });
});
