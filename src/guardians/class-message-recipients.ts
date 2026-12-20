// Who a message to a whole class goes to. Each student's primary guardian by default, or every
// guardian of theirs; a guardian of several students in the class gets one message. Students
// nobody can be reached for are listed with the reason, so staff can follow up.

export type RecipientMode = 'primary' | 'all';

export interface ClassStudent {
  id: string;
  name: string;
  guardians: Array<{ is_primary: boolean; guardian: { id: string; first_name: string; last_name: string; email: string | null } }>;
}

export interface ClassRecipient {
  guardianId: string;
  name: string;
  email: string;
  /** The students in the class this guardian is reached for */
  students: Array<{ id: string; name: string }>;
}

export interface UnreachedStudent {
  studentId: string;
  name: string;
  reason: string;
}

export function classRecipients(students: ClassStudent[], mode: RecipientMode = 'primary') {
  const byGuardian = new Map<string, ClassRecipient>();
  const unreached: UnreachedStudent[] = [];
  for (const s of students) {
    const pool = mode === 'primary' ? s.guardians.filter((g) => g.is_primary) : s.guardians;
    const reachable = pool.filter((g) => g.guardian.email?.trim());
    if (!reachable.length) {
      unreached.push({
        studentId: s.id,
        name: s.name,
        reason: !s.guardians.length
          ? 'No guardians'
          : mode === 'primary' && !pool.length
            ? 'No primary guardian'
            : mode === 'primary'
              ? 'Primary guardian has no email'
              : 'No guardian has an email',
      });
      continue;
    }
    for (const { guardian } of reachable) {
      const r = byGuardian.get(guardian.id) ?? {
        guardianId: guardian.id,
        name: `${guardian.first_name} ${guardian.last_name}`.trim(),
        email: guardian.email!.trim(),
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
