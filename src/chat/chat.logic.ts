/** Staff chat rules (pure: no database). */

export type ChatKind = 'DM' | 'PRIVATE_GROUP' | 'PUBLIC_GROUP';

/** The reactions people can add (a small fixed set keeps it tidy) */
export const REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '✅'] as const;

export const MAX_BODY = 4000;
export const MAX_GROUP_NAME = 60;
export const MAX_DESCRIPTION = 300;
export const PAGE_SIZE = 50;

/** One DM per pair of people per school, whichever of them opens it */
export function dmKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** What's wrong with a message, or null */
export function messageProblem(body: string | undefined, hasAttachments = false): string | null {
  const text = (body ?? '').trim();
  if (!text && !hasAttachments) return 'Type a message first';
  if (text.length > MAX_BODY) return `Messages can be at most ${MAX_BODY} characters`;
  return null;
}

/** What's wrong with a group's name, or null */
export function groupNameProblem(name: string | undefined): string | null {
  const n = (name ?? '').trim();
  if (n.length < 2) return 'Give the group a name (at least 2 characters)';
  if (n.length > MAX_GROUP_NAME) return `Group names can be at most ${MAX_GROUP_NAME} characters`;
  return null;
}

/** Mentions kept: only people who are in the chat, each once, never yourself */
export function cleanMentions(mentions: string[] | undefined, memberIds: string[], senderId: string): string[] {
  const members = new Set(memberIds);
  return Array.from(new Set(mentions ?? [])).filter((id) => id !== senderId && members.has(id));
}

/** Who can do what in a chat they're an active member of */
export function can(action: 'post' | 'rename' | 'add' | 'remove' | 'leave', kind: ChatKind, role: 'OWNER' | 'MEMBER'): boolean {
  switch (action) {
    case 'post':
      return true;
    case 'leave':
      return kind !== 'DM';
    case 'add':
      // Public groups: any member can bring people in (anyone could join anyway)
      return kind === 'PUBLIC_GROUP' || (kind === 'PRIVATE_GROUP' && role === 'OWNER');
    case 'rename':
    case 'remove':
      return kind !== 'DM' && role === 'OWNER';
  }
}

/** When the last owner leaves, the longest-standing member takes over */
export function nextOwner(members: { user_id: string; role: string; joined_at: Date }[], leavingId: string): string | null {
  const rest = members.filter((m) => m.user_id !== leavingId);
  if (!rest.length || rest.some((m) => m.role === 'OWNER')) return null;
  return [...rest].sort((a, b) => a.joined_at.getTime() - b.joined_at.getTime())[0].user_id;
}

/** Who has seen a message: other members whose read point is at or after it */
export function seenBy(message: { sender_id: string; created_at: Date }, members: { user_id: string; last_read_at: Date | null }[]): string[] {
  return members
    .filter((m) => m.user_id !== message.sender_id && m.last_read_at && m.last_read_at >= message.created_at)
    .map((m) => m.user_id);
}

/** Reactions grouped for display: [{ emoji, count, userIds, mine }] in the fixed order */
export function groupReactions(reactions: { emoji: string; user_id: string }[], viewerId: string) {
  return REACTIONS.map((emoji) => {
    const userIds = reactions.filter((r) => r.emoji === emoji).map((r) => r.user_id);
    return { emoji, count: userIds.length, userIds, mine: userIds.includes(viewerId) };
  }).filter((r) => r.count > 0);
}

/** "📷 Photo", "📷 3 photos", "📎 Report.pdf", "📎 2 files" for a message with no text */
export function attachmentLabel(attachments: unknown): string {
  const list = Array.isArray(attachments) ? (attachments as { kind?: string; name?: string }[]) : [];
  if (!list.length) return '';
  const photos = list.filter((a) => a.kind === 'image').length;
  if (photos === list.length) return photos === 1 ? '📷 Photo' : `📷 ${photos} photos`;
  return list.length === 1 ? `📎 ${list[0].name ?? 'File'}` : `📎 ${list.length} files`;
}

/** A short preview of a message for the chat list */
export function preview(body: string, attachments: unknown, max = 80): string {
  const text = body.replace(/\s+/g, ' ').trim();
  if (!text) return attachmentLabel(attachments);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
