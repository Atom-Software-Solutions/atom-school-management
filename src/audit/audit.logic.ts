/** Audit trail rules (pure: no database). One entry per task; each lists the records it changed. */

/** Bookkeeping, or already a record of something else: not shown as changes */
export const NOT_AUDITED_MODELS = new Set([
  'AuditEvent',
  'Session',
  'NumberSequence',
  'ChatConversation',
  'ChatMessage',
  'ChatFeedback',
  'SubscriptionProviderEvent',
  'SubscriptionAuditLog',
  'AccountLifecycleEvent',
  'PlacementEvent',
  'CreditLedgerEntry',
  // Staff chat: message text never goes into the audit trail
  'StaffChatMessage',
  'StaffChatReaction',
]);

/** Never stored, even as "before" values */
const SECRET_KEY = /password|token|secret|jti|api_?key|otp|signature/i;
/** Housekeeping fields that change on every write and say nothing */
const NOISE_KEYS = new Set(['updated_at', 'created_at']);

export type Op = 'CREATE' | 'UPDATE' | 'DELETE';
export interface Change {
  model: string;
  id: string | null;
  op: Op;
  /** Readable name of the record, e.g. "Brenda Nakato" */
  label: string | null;
  /** Changed fields only (for updates); everything for create/delete, minus secrets */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** For bulk writes (updateMany/deleteMany): how many rows */
  count?: number;
}

const plain = (v: unknown): unknown => {
  if (v === null || v === undefined) return v ?? null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'object' && v && 'toNumber' in (v as object) && typeof (v as any).toNumber === 'function') return (v as any).toNumber(); // Decimal
  if (Array.isArray(v)) return undefined; // related lists aren't fields of this record
  if (typeof v === 'object') return undefined;
  return v;
};

/** A record's own fields, with secrets masked and housekeeping dropped. */
export function snapshot(row: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!row) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (NOISE_KEYS.has(k)) continue;
    const p = plain(v);
    if (p === undefined) continue;
    out[k] = SECRET_KEY.test(k) ? '••••' : p;
  }
  return out;
}

/** For an update: only the fields that actually changed, before and after. */
export function diff(before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
  const b = snapshot(before) ?? {};
  const a = snapshot(after) ?? {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  return {
    before: Object.fromEntries(keys.map((k) => [k, b[k] ?? null])),
    after: Object.fromEntries(keys.map((k) => [k, a[k] ?? null])),
    changedFields: keys,
  };
}

/** "Brenda Nakato", "Senior 1", "INV-0042" — whatever names the record best. */
export function recordLabel(row: Record<string, unknown> | null | undefined): string | null {
  if (!row) return null;
  const s = (k: string) => (typeof row[k] === 'string' && (row[k] as string).trim() ? (row[k] as string).trim() : null);
  const person = [s('first_name'), s('last_name')].filter(Boolean).join(' ');
  const own = person || s('name') || s('title') || s('invoice_number') || s('receipt_number') || s('reference') || s('student_no') || s('code');
  // A record about a student with no name of its own (an attendance mark): the student's, if loaded with it
  const student = row.student && typeof row.student === 'object' ? recordLabel(row.student as Record<string, unknown>) : null;
  return own || student || null;
}

/** "StudentGuardian" → "student guardian" */
export const modelWords = (model: string) => model.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

const FIELD_WORDS: Record<string, string> = {
  first_name: 'first name',
  last_name: 'last name',
  date_of_birth: 'date of birth',
  avatar_url: 'photo',
  reg_no: 'reg no',
  student_no: 'student no',
  logo_url: 'logo',
};
const fieldWords = (f: string) => FIELD_WORDS[f] ?? f.replace(/_id$/, '').replace(/_/g, ' ');

/** One readable sentence for the task. Specific wording for a few tasks; otherwise from its main change. */
export function describe(
  method: string,
  path: string,
  changes: Change[],
): { description: string; action: 'CREATE' | 'UPDATE' | 'DELETE' | 'ACTION'; main: Change | null } {
  const main = changes.find((c) => c.op === 'CREATE') ?? changes.find((c) => c.op === 'UPDATE') ?? changes[0] ?? null;
  const n = changes.length;
  for (const r of NAMED_TASKS) {
    if (r.method === method && r.path.test(path)) return { description: r.text(changes), action: 'ACTION', main };
  }
  if (!main) return { description: `${method} ${path}`, action: 'ACTION', main: null };
  const thing = modelWords(main.model);
  const name = main.label ? ` ${main.label}` : '';
  let text: string;
  if (main.op === 'CREATE') text = `Added ${thing}${name}`;
  else if (main.op === 'DELETE') text = `Deleted ${thing}${name}`;
  else {
    const fields = main.after ? Object.keys(main.after).map(fieldWords) : [];
    text = `Updated ${thing}${name}${fields.length ? ` (${fields.slice(0, 4).join(', ')}${fields.length > 4 ? ', …' : ''})` : ''}`;
  }
  if (main.count && main.count > 1) text += ` (${main.count} records)`;
  if (n > 1) text += ` and ${n - 1} related change${n - 1 === 1 ? '' : 's'}`;
  return { description: text, action: main.op, main };
}

const count = (changes: Change[], model: string, op?: Op) => changes.filter((c) => c.model === model && (!op || c.op === op)).length;

/** Tasks worth naming in their own words */
const NAMED_TASKS: { method: string; path: RegExp; text: (c: Change[]) => string }[] = [
  { method: 'POST', path: /^\/api\/promotions\/apply$/, text: (c) => `Year-end promotion: moved ${count(c, 'StudentEnrollment', 'UPDATE')} student(s)` },
  { method: 'POST', path: /^\/api\/promotions\/undo$/, text: (c) => `Undid a year-end promotion (${count(c, 'StudentEnrollment', 'UPDATE')} student(s))` },
  { method: 'POST', path: /^\/api\/students\/[^/]+\/promote$/, text: (c) => `Promoted ${firstLabel(c, 'Student') ?? 'a student'}` },
  { method: 'POST', path: /^\/api\/students\/[^/]+\/retain$/, text: (c) => `Kept ${firstLabel(c, 'Student') ?? 'a student'} in the same class (repeat)` },
  { method: 'POST', path: /^\/api\/students\/[^/]+\/leave$/, text: (c) => `Marked ${firstLabel(c, 'Student') ?? 'a student'} as left the school` },
  {
    method: 'POST',
    path: /^\/api\/platform\/activity\/sessions\/[^/]+\/revoke$/,
    text: (c) => `Signed out a session of ${firstLabel(c, 'Session') ?? 'a user'}`,
  },
  {
    method: 'POST',
    path: /^\/api\/platform\/activity\/users\/[^/]+\/revoke-all$/,
    text: (c) => `Signed ${firstLabel(c, 'Session') ?? 'a user'} out everywhere`,
  },
];
const firstLabel = (c: Change[], model: string) => c.find((x) => x.model === model && x.label)?.label ?? null;

/** Reads worth recording: viewing personal details, downloading documents, exports. */
const SENSITIVE_VIEWS: { path: RegExp; action: 'VIEW' | 'EXPORT'; entity: string; text: (m: RegExpMatchArray) => string }[] = [
  { path: /^\/api\/students\/identity\/([^/?]+)$/, action: 'VIEW', entity: 'Student', text: (m) => `Viewed details of student ${decodeURIComponent(m[1])}` },
  { path: /^\/api\/students\/([^/?]+)\/(invoices|payments)$/, action: 'VIEW', entity: 'Student', text: (m) => `Viewed a student's ${m[2]}` },
  { path: /\/report-cards?\/.*pdf/, action: 'EXPORT', entity: 'ReportCard', text: () => 'Downloaded a report card' },
  { path: /\/results\/.*pdf/, action: 'EXPORT', entity: 'ReportCard', text: () => 'Downloaded a report card' },
  { path: /\/(export|csv)(\/|$)/, action: 'EXPORT', entity: 'Export', text: () => 'Exported data' },
];

export function sensitiveView(method: string, path: string) {
  if (method !== 'GET') return null;
  for (const v of SENSITIVE_VIEWS) {
    const m = path.match(v.path);
    if (m) return { action: v.action, entityType: v.entity, entityId: v.action === 'VIEW' && m[1] ? decodeURIComponent(m[1]) : null, description: v.text(m) };
  }
  return null;
}

/** Requests never recorded as tasks (signing in, chat with the assistant, scheduled jobs) */
export const NOT_AUDITED_PATHS = [
  // Staff chat messages, reactions and read points: everyday conversation, not changes to records
  /^\/api\/chats\/[^/]+\/(messages|read|upload-ticket)$/,
  /^\/api\/chats\/messages\//,
  /^\/api\/auth\//,
  /^\/api\/assistant\//,
  /^\/api\/internal\//,
  /^\/api\/uploads\/image-ticket$/,
];

/** Largest number of changes kept on one entry (a year-end promotion can touch hundreds) */
export const MAX_CHANGES = 200;
