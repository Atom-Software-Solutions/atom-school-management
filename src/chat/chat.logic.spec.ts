import { can, cleanMentions, dmKey, groupNameProblem, groupReactions, messageProblem, nextOwner, preview, seenBy } from './chat.logic';

describe('Staff chat rules', () => {
  it('one DM per pair, whoever opens it', () => {
    expect(dmKey('b', 'a')).toBe(dmKey('a', 'b'));
    expect(dmKey('a', 'b')).toBe('a:b');
  });

  it('refuses empty and over-long messages', () => {
    expect(messageProblem('   ')).toBe('Type a message first');
    expect(messageProblem('', true)).toBeNull();
    expect(messageProblem('x'.repeat(4001))).toMatch(/at most 4000/);
    expect(messageProblem('Hello')).toBeNull();
  });

  it('group names: 2 to 60 characters', () => {
    expect(groupNameProblem(' a ')).toMatch(/at least 2/);
    expect(groupNameProblem('x'.repeat(61))).toMatch(/at most 60/);
    expect(groupNameProblem('P.5 teachers')).toBeNull();
  });

  it('mentions: only people in the chat, once each, never yourself', () => {
    expect(cleanMentions(['u2', 'u2', 'me', 'outsider'], ['me', 'u2', 'u3'], 'me')).toEqual(['u2']);
    expect(cleanMentions(undefined, ['me'], 'me')).toEqual([]);
  });

  it('who can do what', () => {
    expect(can('leave', 'DM', 'MEMBER')).toBe(false);
    expect(can('rename', 'DM', 'OWNER')).toBe(false);
    expect(can('leave', 'PRIVATE_GROUP', 'MEMBER')).toBe(true);
    expect(can('add', 'PRIVATE_GROUP', 'MEMBER')).toBe(false);
    expect(can('add', 'PRIVATE_GROUP', 'OWNER')).toBe(true);
    expect(can('add', 'PUBLIC_GROUP', 'MEMBER')).toBe(true);
    expect(can('remove', 'PUBLIC_GROUP', 'MEMBER')).toBe(false);
    expect(can('rename', 'PUBLIC_GROUP', 'OWNER')).toBe(true);
  });

  it('the longest-standing member takes over when the last owner leaves', () => {
    const d = (n: number) => new Date(2026, 0, n);
    const members = [
      { user_id: 'owner', role: 'OWNER', joined_at: d(1) },
      { user_id: 'late', role: 'MEMBER', joined_at: d(5) },
      { user_id: 'early', role: 'MEMBER', joined_at: d(2) },
    ];
    expect(nextOwner(members, 'owner')).toBe('early');
    expect(nextOwner([...members, { user_id: 'co', role: 'OWNER', joined_at: d(3) }], 'owner')).toBeNull();
    expect(nextOwner([members[0]], 'owner')).toBeNull();
  });

  it('seen by: other members who read up to or past the message', () => {
    const at = new Date('2026-12-09T10:00:00Z');
    const members = [
      { user_id: 'sender', last_read_at: new Date('2026-12-09T11:00:00Z') },
      { user_id: 'read', last_read_at: at },
      { user_id: 'behind', last_read_at: new Date('2026-12-09T09:00:00Z') },
      { user_id: 'never', last_read_at: null },
    ];
    expect(seenBy({ sender_id: 'sender', created_at: at }, members)).toEqual(['read']);
  });

  it('reactions grouped in the fixed order, marking yours', () => {
    const out = groupReactions(
      [
        { emoji: '❤️', user_id: 'a' },
        { emoji: '👍', user_id: 'me' },
        { emoji: '👍', user_id: 'b' },
      ],
      'me',
    );
    expect(out).toEqual([
      { emoji: '👍', count: 2, userIds: ['me', 'b'], mine: true },
      { emoji: '❤️', count: 1, userIds: ['a'], mine: false },
    ]);
  });

  it('previews are one short line', () => {
    expect(preview('Hello\n\n  there', null)).toBe('Hello there');
    expect(preview('', [{ kind: 'image', name: 'a.jpg' }])).toBe('📷 Photo');
    expect(preview('', [{ kind: 'image' }, { kind: 'image' }])).toBe('📷 2 photos');
    expect(preview('', [{ kind: 'file', name: 'Report.pdf' }])).toBe('📎 Report.pdf');
    expect(preview('', [{ kind: 'image' }, { kind: 'file', name: 'x' }])).toBe('📎 2 files');
    expect(preview('', null)).toBe('');
    expect(preview('x'.repeat(100), null, 10)).toBe('xxxxxxxxx…');
  });
});
