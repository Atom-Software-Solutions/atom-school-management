import { createHash } from 'crypto';

/** Staff roles a help article can apply to (`admin` = SCHOOL_ADMIN). */
export const HELP_ROLES = ['admin', 'teacher', 'bursar'] as const;
export type HelpRole = (typeof HELP_ROLES)[number];

export interface HelpArticle {
  /** File name without `.md`, e.g. `22-enrol-students`. */
  id: string;
  title: string;
  roles: HelpRole[];
  route: string;
  keywords: string[];
  body: string;
}

export interface HelpIndex {
  /** Hash of the articles; changes whenever any article changes. */
  version: string;
  articles: HelpArticle[];
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;

/** Parse `[a, b, c]` or a bare value from a frontmatter line. */
function parseValue(raw: string): string | string[] {
  const v = raw.trim();
  if (v.startsWith('[') && v.endsWith(']')) {
    return v
      .slice(1, -1)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return v;
}

/** Parse and validate one article. Throws with the file name on any problem. */
export function parseHelpArticle(fileName: string, source: string): HelpArticle {
  const fail = (msg: string): never => {
    throw new Error(`${fileName}: ${msg}`);
  };
  const m = FRONTMATTER.exec(source);
  if (!m) fail('missing --- frontmatter --- block');

  const meta: Record<string, string | string[]> = {};
  for (const line of m![1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i < 0) fail(`bad frontmatter line "${line}"`);
    meta[line.slice(0, i).trim()] = parseValue(line.slice(i + 1));
  }

  const title = meta.title;
  if (typeof title !== 'string' || !title) fail('title is required');

  const roles = meta.roles;
  if (!Array.isArray(roles) || roles.length === 0) fail('roles must be a non-empty list');
  for (const r of roles as string[]) {
    if (!(HELP_ROLES as readonly string[]).includes(r)) fail(`unknown role "${r}"`);
  }

  const route = meta.route;
  if (typeof route !== 'string' || !route.startsWith('/')) fail('route must start with /');

  const keywords = meta.keywords ?? [];
  if (!Array.isArray(keywords)) fail('keywords must be a list');

  const body = m![2].trim();
  if (!body) fail('article body is empty');

  return {
    id: fileName.replace(/\.md$/, ''),
    title: title as string,
    roles: roles as HelpRole[],
    route: route as string,
    keywords: keywords as string[],
    body,
  };
}

/**
 * Build the index from `{ fileName: contents }`. Articles are sorted by file name
 * so the output (and the cached chat prompt built from it) is identical between runs.
 */
export function buildHelpIndex(files: Record<string, string>): HelpIndex {
  const articles = Object.keys(files)
    .filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .sort()
    .map((f) => parseHelpArticle(f, files[f]));

  const ids = new Set<string>();
  for (const a of articles) {
    if (ids.has(a.id)) throw new Error(`duplicate article id ${a.id}`);
    ids.add(a.id);
  }

  const version = createHash('sha256').update(JSON.stringify(articles)).digest('hex').slice(0, 12);
  return { version, articles };
}

/** Render the articles as one text block for the assistant's system prompt. */
export function renderHelpArticles(index: HelpIndex): string {
  return index.articles
    .map(
      (a) =>
        `<article id="${a.id}" roles="${a.roles.join(',')}" route="${a.route}">\n` +
        `# ${a.title}\n${a.body}\n</article>`,
    )
    .join('\n\n');
}
