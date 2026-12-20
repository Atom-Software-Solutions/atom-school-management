import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { chatAttachmentsProblem, chatUploadTicket, cloudinaryConfig, type ChatAttachment, type ChatUploadKind } from '../uploads/cloudinary.logic';
import {
  can,
  cleanMentions,
  dmKey,
  groupNameProblem,
  groupReactions,
  MAX_DESCRIPTION,
  messageProblem,
  nextOwner,
  PAGE_SIZE,
  preview,
  REACTIONS,
  seenBy,
  type ChatKind,
} from './chat.logic';

/** Who is asking, and in which school */
export interface ChatViewer {
  userId: string;
  schoolId: string;
}

const PERSON = { id: true, first_name: true, last_name: true } as const;
const fullName = (u: { first_name: string; last_name: string }) => `${u.first_name} ${u.last_name}`.trim();

/**
 * Staff chat: DMs, private groups and public groups between staff of one school.
 * Every call checks the person is staff at the school, and (except for listing/joining public
 * groups) an active member of the chat.
 */
@Injectable()
export class ChatService {
  constructor(private readonly prisma: PrismaService) {}

  // ── Access ──────────────────────────────────────────────────────────────

  /** Staff (any role) at the school, or refused */
  private async assertStaff(schoolId: string, userId: string) {
    const rel = await this.prisma.schoolAdmin.findUnique({
      where: { school_id_user_id: { school_id: schoolId, user_id: userId } },
      select: { role: true, user: { select: { is_active: true, deleted_at: true } } },
    });
    if (!rel || !rel.user.is_active || rel.user.deleted_at) throw new ForbiddenException('Only staff of this school can use its chats');
    return rel;
  }

  /** The chat (in this school) and the viewer's active membership, or refused */
  private async membership(v: ChatViewer, chatId: string) {
    await this.assertStaff(v.schoolId, v.userId);
    const chat = await this.prisma.staffChat.findFirst({ where: { id: chatId, school_id: v.schoolId } });
    // Private chats you aren't in look the same as ones that don't exist
    if (!chat) throw new NotFoundException('Chat not found');
    const me = await this.prisma.staffChatMember.findUnique({ where: { chat_id_user_id: { chat_id: chatId, user_id: v.userId } } });
    if (!me || me.left_at) {
      if (chat.kind === 'PUBLIC_GROUP') throw new ForbiddenException('Join this group to read and post');
      throw new NotFoundException('Chat not found');
    }
    return { chat, me };
  }

  /** Active staff of the school among `userIds` (people from elsewhere are dropped) */
  private async staffAmong(schoolId: string, userIds: string[]): Promise<string[]> {
    if (!userIds.length) return [];
    const rows = await this.prisma.schoolAdmin.findMany({
      where: { school_id: schoolId, user_id: { in: userIds }, user: { is_active: true, deleted_at: null } },
      select: { user_id: true },
    });
    return rows.map((r) => r.user_id);
  }

  // ── Lists ───────────────────────────────────────────────────────────────

  /** Staff of the school you can message (not you) */
  async people(v: ChatViewer) {
    await this.assertStaff(v.schoolId, v.userId);
    const rows = await this.prisma.schoolAdmin.findMany({
      where: { school_id: v.schoolId, user_id: { not: v.userId }, user: { is_active: true, deleted_at: null } },
      select: { role: true, user: { select: PERSON } },
    });
    return rows.map((r) => ({ id: r.user.id, name: fullName(r.user), role: r.role })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Your chats in this school: latest first, with unread counts and a preview */
  async list(v: ChatViewer) {
    await this.assertStaff(v.schoolId, v.userId);
    const mine = await this.prisma.staffChatMember.findMany({
      where: { user_id: v.userId, left_at: null, chat: { school_id: v.schoolId } },
      include: {
        chat: {
          include: {
            members: { where: { left_at: null }, select: { user_id: true, user: { select: PERSON } } },
            messages: { orderBy: { created_at: 'desc' }, take: 1, where: { deleted_at: null }, include: { sender: { select: PERSON } } },
          },
        },
      },
    });
    const unread = await this.unreadByChat(v);
    const mentioned = await this.mentionedChats(v);
    return mine
      .map(({ chat, role }) => {
        const last = chat.messages[0];
        const other = chat.kind === 'DM' ? chat.members.find((m) => m.user_id !== v.userId)?.user : undefined;
        return {
          id: chat.id,
          kind: chat.kind as ChatKind,
          name: chat.kind === 'DM' ? (other ? fullName(other) : 'Former staff member') : chat.name,
          otherUserId: other?.id ?? null,
          memberCount: chat.members.length,
          myRole: role,
          unread: unread.get(chat.id) ?? 0,
          mentioned: mentioned.has(chat.id),
          lastMessage: last
            ? {
                at: last.created_at,
                from: last.sender_id === v.userId ? 'You' : last.sender.first_name,
                text: preview(last.body, last.attachments),
              }
            : null,
          sortAt: chat.last_message_at ?? chat.created_at,
        };
      })
      .sort((a, b) => b.sortAt.getTime() - a.sortAt.getTime());
  }

  /** Unread messages per chat: from others, after your read point (or when you joined) */
  private async unreadByChat(v: ChatViewer): Promise<Map<string, number>> {
    const rows = await this.prisma.$queryRaw<{ chat_id: string; n: bigint }[]>(Prisma.sql`
      SELECT m.chat_id, COUNT(*) AS n
      FROM chat_mgt."StaffChatMessage" m
      JOIN chat_mgt."StaffChatMember" me ON me.chat_id = m.chat_id AND me.user_id = ${v.userId} AND me.left_at IS NULL
      JOIN chat_mgt."StaffChat" c ON c.id = m.chat_id AND c.school_id = ${v.schoolId}
      WHERE m.sender_id <> ${v.userId}
        AND m.deleted_at IS NULL
        AND m.created_at > COALESCE(me.last_read_at, me.joined_at)
      GROUP BY m.chat_id`);
    return new Map(rows.map((r) => [r.chat_id, Number(r.n)]));
  }

  /** Chats with an unread message that @mentions you */
  private async mentionedChats(v: ChatViewer): Promise<Set<string>> {
    const rows = await this.prisma.$queryRaw<{ chat_id: string }[]>(Prisma.sql`
      SELECT DISTINCT m.chat_id
      FROM chat_mgt."StaffChatMessage" m
      JOIN chat_mgt."StaffChatMember" me ON me.chat_id = m.chat_id AND me.user_id = ${v.userId} AND me.left_at IS NULL
      JOIN chat_mgt."StaffChat" c ON c.id = m.chat_id AND c.school_id = ${v.schoolId}
      WHERE ${v.userId} = ANY(m.mentions)
        AND m.deleted_at IS NULL
        AND m.created_at > COALESCE(me.last_read_at, me.joined_at)`);
    return new Set(rows.map((r) => r.chat_id));
  }

  /** Total unread, for the menu badge */
  async unreadTotal(v: ChatViewer) {
    await this.assertStaff(v.schoolId, v.userId);
    const per = await this.unreadByChat(v);
    let total = 0;
    per.forEach((n) => (total += n));
    return { total, chats: per.size };
  }

  /** Public groups in the school you haven't joined */
  async publicGroups(v: ChatViewer) {
    await this.assertStaff(v.schoolId, v.userId);
    const groups = await this.prisma.staffChat.findMany({
      where: {
        school_id: v.schoolId,
        kind: 'PUBLIC_GROUP',
        NOT: { members: { some: { user_id: v.userId, left_at: null } } },
      },
      include: { _count: { select: { members: { where: { left_at: null } } } } },
      orderBy: { name: 'asc' },
    });
    return groups.map((g) => ({ id: g.id, name: g.name, description: g.description, memberCount: g._count.members }));
  }

  // ── Opening and managing chats ──────────────────────────────────────────

  /** Opens your DM with another staff member, creating it the first time */
  async openDm(v: ChatViewer, otherUserId: string) {
    await this.assertStaff(v.schoolId, v.userId);
    if (!otherUserId || otherUserId === v.userId) throw new BadRequestException('Choose someone else to message');
    if (!(await this.staffAmong(v.schoolId, [otherUserId])).length) throw new BadRequestException('That person is not staff at this school');
    const key = dmKey(v.userId, otherUserId);
    const existing = await this.prisma.staffChat.findUnique({ where: { school_id_dm_key: { school_id: v.schoolId, dm_key: key } } });
    if (existing) {
      // Make sure both are (still) in it
      for (const user_id of [v.userId, otherUserId]) {
        await this.prisma.staffChatMember.upsert({
          where: { chat_id_user_id: { chat_id: existing.id, user_id } },
          create: { chat_id: existing.id, user_id },
          update: { left_at: null },
        });
      }
      return { id: existing.id };
    }
    try {
      const chat = await this.prisma.staffChat.create({
        data: {
          school_id: v.schoolId,
          kind: 'DM',
          dm_key: key,
          created_by: v.userId,
          members: { create: [{ user_id: v.userId }, { user_id: otherUserId }] },
        },
      });
      return { id: chat.id };
    } catch (e) {
      // Both opened it at the same moment: use the one that won
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const chat = await this.prisma.staffChat.findUniqueOrThrow({ where: { school_id_dm_key: { school_id: v.schoolId, dm_key: key } } });
        return { id: chat.id };
      }
      throw e;
    }
  }

  async createGroup(v: ChatViewer, input: { name: string; description?: string; isPublic?: boolean; memberIds?: string[] }) {
    await this.assertStaff(v.schoolId, v.userId);
    const problem = groupNameProblem(input.name);
    if (problem) throw new BadRequestException(problem);
    const description = input.description?.trim() || null;
    if (description && description.length > MAX_DESCRIPTION) throw new BadRequestException(`Descriptions can be at most ${MAX_DESCRIPTION} characters`);
    const others = await this.staffAmong(
      v.schoolId,
      Array.from(new Set(input.memberIds ?? [])).filter((id) => id !== v.userId),
    );
    const chat = await this.prisma.staffChat.create({
      data: {
        school_id: v.schoolId,
        kind: input.isPublic ? 'PUBLIC_GROUP' : 'PRIVATE_GROUP',
        name: input.name.trim(),
        description,
        created_by: v.userId,
        members: { create: [{ user_id: v.userId, role: 'OWNER' }, ...others.map((user_id) => ({ user_id }))] },
      },
    });
    return { id: chat.id };
  }

  /** The chat's details and members (with each person's read point, for "Seen by") */
  async detail(v: ChatViewer, chatId: string) {
    const { chat, me } = await this.membership(v, chatId);
    const members = await this.prisma.staffChatMember.findMany({
      where: { chat_id: chatId, left_at: null },
      include: { user: { select: PERSON } },
      orderBy: { joined_at: 'asc' },
    });
    const other = chat.kind === 'DM' ? members.find((m) => m.user_id !== v.userId)?.user : undefined;
    const kind = chat.kind as ChatKind;
    return {
      id: chat.id,
      kind,
      name: chat.kind === 'DM' ? (other ? fullName(other) : 'Former staff member') : chat.name,
      description: chat.description,
      myRole: me.role,
      canRename: can('rename', kind, me.role),
      canAdd: can('add', kind, me.role),
      canRemove: can('remove', kind, me.role),
      canLeave: can('leave', kind, me.role),
      members: members.map((m) => ({ id: m.user_id, name: fullName(m.user), role: m.role, lastReadAt: m.last_read_at })),
    };
  }

  async join(v: ChatViewer, chatId: string) {
    await this.assertStaff(v.schoolId, v.userId);
    const chat = await this.prisma.staffChat.findFirst({ where: { id: chatId, school_id: v.schoolId } });
    if (!chat || chat.kind !== 'PUBLIC_GROUP') throw new NotFoundException('Group not found');
    await this.prisma.staffChatMember.upsert({
      where: { chat_id_user_id: { chat_id: chatId, user_id: v.userId } },
      create: { chat_id: chatId, user_id: v.userId },
      update: { left_at: null, joined_at: new Date(), last_read_at: null },
    });
    return { id: chatId };
  }

  async leave(v: ChatViewer, chatId: string) {
    const { chat, me } = await this.membership(v, chatId);
    if (!can('leave', chat.kind as ChatKind, me.role)) throw new BadRequestException("You can't leave a direct message");
    const members = await this.prisma.staffChatMember.findMany({ where: { chat_id: chatId, left_at: null } });
    const heir = me.role === 'OWNER' ? nextOwner(members, v.userId) : null;
    await this.prisma.$transaction([
      this.prisma.staffChatMember.update({ where: { id: me.id }, data: { left_at: new Date(), role: 'MEMBER' } }),
      ...(heir ? [this.prisma.staffChatMember.update({ where: { chat_id_user_id: { chat_id: chatId, user_id: heir } }, data: { role: 'OWNER' } })] : []),
    ]);
    return { left: true };
  }

  async addMembers(v: ChatViewer, chatId: string, userIds: string[]) {
    const { chat, me } = await this.membership(v, chatId);
    if (!can('add', chat.kind as ChatKind, me.role)) throw new ForbiddenException('Only the group owner can add people');
    const ok = await this.staffAmong(v.schoolId, Array.from(new Set(userIds ?? [])));
    for (const user_id of ok) {
      await this.prisma.staffChatMember.upsert({
        where: { chat_id_user_id: { chat_id: chatId, user_id } },
        create: { chat_id: chatId, user_id },
        update: { left_at: null },
      });
    }
    return { added: ok.length };
  }

  async removeMember(v: ChatViewer, chatId: string, userId: string) {
    const { chat, me } = await this.membership(v, chatId);
    if (userId === v.userId) return this.leave(v, chatId);
    if (!can('remove', chat.kind as ChatKind, me.role)) throw new ForbiddenException('Only the group owner can remove people');
    const target = await this.prisma.staffChatMember.findUnique({ where: { chat_id_user_id: { chat_id: chatId, user_id: userId } } });
    if (!target || target.left_at) throw new NotFoundException('That person is not in this group');
    await this.prisma.staffChatMember.update({ where: { id: target.id }, data: { left_at: new Date(), role: 'MEMBER' } });
    return { removed: true };
  }

  async updateGroup(v: ChatViewer, chatId: string, input: { name?: string; description?: string; isPublic?: boolean }) {
    const { chat, me } = await this.membership(v, chatId);
    if (!can('rename', chat.kind as ChatKind, me.role)) throw new ForbiddenException('Only the group owner can change the group');
    const data: Prisma.StaffChatUpdateInput = {};
    if (input.name !== undefined) {
      const problem = groupNameProblem(input.name);
      if (problem) throw new BadRequestException(problem);
      data.name = input.name.trim();
    }
    if (input.description !== undefined) {
      const d = input.description.trim();
      if (d.length > MAX_DESCRIPTION) throw new BadRequestException(`Descriptions can be at most ${MAX_DESCRIPTION} characters`);
      data.description = d || null;
    }
    if (input.isPublic !== undefined) data.kind = input.isPublic ? 'PUBLIC_GROUP' : 'PRIVATE_GROUP';
    await this.prisma.staffChat.update({ where: { id: chatId }, data });
    return { id: chatId };
  }

  // ── Messages ────────────────────────────────────────────────────────────

  /**
   * A page of messages, newest last. Without `before` it's the latest page: the open chat
   * fetches this every few seconds, which also brings new reactions and read points.
   */
  async messages(v: ChatViewer, chatId: string, before?: string) {
    await this.membership(v, chatId);
    let cursor: Date | undefined;
    if (before) {
      const m = await this.prisma.staffChatMessage.findFirst({ where: { id: before, chat_id: chatId }, select: { created_at: true } });
      if (!m) throw new BadRequestException('Unknown message');
      cursor = m.created_at;
    }
    const rows = await this.prisma.staffChatMessage.findMany({
      where: { chat_id: chatId, ...(cursor ? { created_at: { lt: cursor } } : {}) },
      orderBy: { created_at: 'desc' },
      take: PAGE_SIZE + 1,
      include: {
        sender: { select: PERSON },
        reactions: { select: { emoji: true, user_id: true } },
        reply_to: { select: { id: true, body: true, deleted_at: true, attachments: true, sender: { select: PERSON } } },
      },
    });
    const hasOlder = rows.length > PAGE_SIZE;
    const page = rows.slice(0, PAGE_SIZE).reverse();
    const members = await this.prisma.staffChatMember.findMany({ where: { chat_id: chatId, left_at: null }, select: { user_id: true, last_read_at: true } });
    return {
      hasOlder,
      messages: page.map((m) => ({
        id: m.id,
        senderId: m.sender_id,
        senderName: fullName(m.sender),
        mine: m.sender_id === v.userId,
        body: m.deleted_at ? '' : m.body,
        deleted: !!m.deleted_at,
        attachments: m.deleted_at ? [] : (m.attachments ?? []),
        mentions: m.mentions,
        createdAt: m.created_at,
        editedAt: m.edited_at,
        replyTo: m.reply_to
          ? {
              id: m.reply_to.id,
              senderName: fullName(m.reply_to.sender),
              text: m.reply_to.deleted_at ? 'Message deleted' : preview(m.reply_to.body, m.reply_to.attachments, 120),
            }
          : null,
        reactions: groupReactions(m.reactions, v.userId),
        seenBy: seenBy(m, members),
      })),
    };
  }

  /** A signed upload straight to Cloudinary, into this chat's folder (members only) */
  async uploadTicket(v: ChatViewer, chatId: string, kind: ChatUploadKind, fileName: string) {
    await this.membership(v, chatId);
    const cfg = cloudinaryConfig(process.env);
    if (!cfg) throw new ServiceUnavailableException('File uploads are not set up yet. Please contact support.');
    try {
      return chatUploadTicket(cfg, v.schoolId, chatId, kind, fileName);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  async send(v: ChatViewer, chatId: string, input: { body?: string; replyToId?: string; mentions?: string[]; attachments?: ChatAttachment[] }) {
    const { chat, me } = await this.membership(v, chatId);
    if (!can('post', chat.kind as ChatKind, me.role)) throw new ForbiddenException("You can't post here");
    const attachments = (input.attachments ?? []).map((a) => ({
      url: a.url,
      name: a.name.trim(),
      size: a.size,
      kind: a.kind,
      ...(a.kind === 'image' && a.width && a.height ? { width: a.width, height: a.height } : {}),
    }));
    const problem =
      messageProblem(input.body, attachments.length > 0) ?? chatAttachmentsProblem(attachments, v.schoolId, chatId, cloudinaryConfig(process.env));
    if (problem) throw new BadRequestException(problem);
    if (input.replyToId) {
      const target = await this.prisma.staffChatMessage.findFirst({ where: { id: input.replyToId, chat_id: chatId }, select: { id: true } });
      if (!target) throw new BadRequestException('The message you replied to is not in this chat');
    }
    const memberIds = (await this.prisma.staffChatMember.findMany({ where: { chat_id: chatId, left_at: null }, select: { user_id: true } })).map(
      (m) => m.user_id,
    );
    const now = new Date();
    const [message] = await this.prisma.$transaction([
      this.prisma.staffChatMessage.create({
        data: {
          chat_id: chatId,
          sender_id: v.userId,
          body: (input.body ?? '').trim(),
          reply_to_id: input.replyToId || null,
          mentions: cleanMentions(input.mentions, memberIds, v.userId),
          ...(attachments.length ? { attachments } : {}),
          created_at: now,
        },
      }),
      this.prisma.staffChat.update({ where: { id: chatId }, data: { last_message_at: now } }),
      // Your own message counts as read
      this.prisma.staffChatMember.update({ where: { id: me.id }, data: { last_read_at: now } }),
    ]);
    return { id: message.id, createdAt: message.created_at };
  }

  /** Everything up to now counts as read */
  async markRead(v: ChatViewer, chatId: string) {
    const { me } = await this.membership(v, chatId);
    const now = new Date();
    if (!me.last_read_at || me.last_read_at < now) await this.prisma.staffChatMember.update({ where: { id: me.id }, data: { last_read_at: now } });
    return { readAt: now };
  }

  /** Adds your reaction, or takes it away if it's already there */
  async toggleReaction(v: ChatViewer, messageId: string, emoji: string) {
    if (!(REACTIONS as readonly string[]).includes(emoji)) throw new BadRequestException('Unknown reaction');
    const message = await this.prisma.staffChatMessage.findUnique({ where: { id: messageId }, select: { chat_id: true, deleted_at: true } });
    if (!message) throw new NotFoundException('Message not found');
    await this.membership(v, message.chat_id);
    if (message.deleted_at) throw new BadRequestException("You can't react to a deleted message");
    const key = { message_id_user_id_emoji: { message_id: messageId, user_id: v.userId, emoji } };
    const existing = await this.prisma.staffChatReaction.findUnique({ where: key });
    if (existing) await this.prisma.staffChatReaction.delete({ where: key });
    else await this.prisma.staffChatReaction.create({ data: { message_id: messageId, user_id: v.userId, emoji } });
    return { reacted: !existing };
  }
}
