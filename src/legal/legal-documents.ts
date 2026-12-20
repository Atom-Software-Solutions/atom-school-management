import { createHash } from 'crypto';

export const LEGAL_DOCUMENT_TYPES = ['TERMS_OF_SERVICE', 'DPA', 'PRIVACY_POLICY', 'ACCEPTABLE_USE'] as const;
export type LegalDocumentType = (typeof LEGAL_DOCUMENT_TYPES)[number];

/** Who must accept each document: the school (via its admin) or each user. */
export const SCHOOL_DOCUMENTS: LegalDocumentType[] = ['TERMS_OF_SERVICE', 'DPA'];
export const USER_DOCUMENTS: LegalDocumentType[] = ['ACCEPTABLE_USE', 'PRIVACY_POLICY'];

export interface LegalDocumentSource {
  type: LegalDocumentType;
  version: string;
  title: string;
  isMaterial: boolean;
  subprocessors: string[];
  changeSummary: string | null;
  content: string;
  contentHash: string;
}

export const hashContent = (content: string) => createHash('sha256').update(content, 'utf8').digest('hex');

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;

/** Parses a docs/legal/*.md file (frontmatter + Markdown). Throws with the file name on problems. */
export function parseLegalDocument(fileName: string, source: string): LegalDocumentSource {
  const fail = (msg: string): never => {
    throw new Error(`${fileName}: ${msg}`);
  };
  const m = FRONTMATTER.exec(source);
  if (!m) fail('missing --- frontmatter --- block');
  const meta: Record<string, string> = {};
  for (const line of m![1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i < 0) fail(`bad frontmatter line "${line}"`);
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  const type = meta.type as LegalDocumentType;
  if (!LEGAL_DOCUMENT_TYPES.includes(type)) fail(`unknown type "${meta.type}"`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.version ?? '')) fail('version must look like 2026-12-01');
  if (!meta.title) fail('title is required');
  const list = (v?: string) =>
    v
      ? v
          .replace(/^\[|\]$/g, '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const content = m![2].replace(/\r\n/g, '\n').trim() + '\n';
  return {
    type,
    version: meta.version,
    title: meta.title,
    isMaterial: meta.material !== 'false',
    subprocessors: list(meta.subprocessors),
    changeSummary: meta.change_summary || null,
    content,
    contentHash: hashContent(content),
  };
}
