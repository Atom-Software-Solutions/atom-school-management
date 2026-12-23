// Who a message to a whole class goes to. Each student's primary guardian by default, or every
// guardian of theirs; a guardian of several students in the class gets one message. Students
// nobody can be reached for are listed with the reason, so staff can follow up.

export type RecipientMode = 'primary' | 'all';
export type ClassChannel = 'Email' | 'SMS';

export interface ClassStudent {
  id: string;
  name: string;
  guardians: Array<{
    is_primary: boolean;
    guardian: { id: string; first_name: string; last_name: string; email: string | null; phone?: string | null; sms_opt_out?: boolean };
  }>;
}

export interface ClassRecipient {
  guardianId: string;
  name: string;
  /** Email reaches them by this (null when the message goes by SMS and they have none) */
  email: string | null;
  /** Only for SMS: the phone as stored (SmsSendService checks and normalises it) */
  phone?: string;
  /** Only for SMS: Guardian.sms_opt_out (the send skips them, with the reason) */
  optOut?: boolean;
  /** The students in the class this guardian is reached for */
  students: Array<{ id: string; name: string }>;
}

export interface UnreachedStudent {
  studentId: string;
  name: string;
  reason: string;
}

/** Email reaches guardians with an email address; SMS those with a phone number (validated when sent). */
export function classRecipients(students: ClassStudent[], mode: RecipientMode = 'primary', channel: ClassChannel = 'Email') {
  const contact = channel === 'SMS' ? 'phone number' : 'email';
  const has = (g: ClassStudent['guardians'][number]['guardian']) => (channel === 'SMS' ? g.phone?.trim() : g.email?.trim());
  const byGuardian = new Map<string, ClassRecipient>();
  const unreached: UnreachedStudent[] = [];
  for (const s of students) {
    const pool = mode === 'primary' ? s.guardians.filter((g) => g.is_primary) : s.guardians;
    const reachable = pool.filter((g) => has(g.guardian));
    if (!reachable.length) {
      unreached.push({
        studentId: s.id,
        name: s.name,
        reason: !s.guardians.length
          ? 'No guardians'
          : mode === 'primary' && !pool.length
            ? 'No primary guardian'
            : mode === 'primary'
              ? `Primary guardian has no ${contact}`
              : `No guardian has ${contact === 'email' ? 'an email' : 'a phone number'}`,
      });
      continue;
    }
    for (const { guardian } of reachable) {
      const r = byGuardian.get(guardian.id) ?? {
        guardianId: guardian.id,
        name: `${guardian.first_name} ${guardian.last_name}`.trim(),
        email: guardian.email?.trim() || null,
        ...(channel === 'SMS' ? { phone: guardian.phone!.trim(), optOut: !!guardian.sms_opt_out } : {}),
        students: [],
      };
      r.students.push({ id: s.id, name: s.name });
      byGuardian.set(guardian.id, r);
    }
  }
  const recipients = [...byGuardian.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { recipients, unreached: unreached.sort((a, b) => a.name.localeCompare(b.name)) };
}

/** Runs `fn` over `items` with at most `limit` at a time, keeping the results in order. */
export async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
