import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';

export const TICKET_CATEGORIES = ['HOW_TO', 'BUG', 'ACCOUNT', 'BILLING', 'OTHER'] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const DEFAULT_SUPPORT_EMAIL = 'info.atomsoftware@gmail.com';
/** Messages of the chat included in the support email. */
const TRANSCRIPT_MESSAGES = 20;

export interface TicketActor {
  id: string;
  role: string;
  /** School the request acts in; null for support (SUPER_ADMIN) */
  schoolId: string | null;
}

export interface CreateTicketInput {
  schoolId: string | null;
  userId: string;
  conversationId?: string | null;
  subject: string;
  description: string;
  category?: TicketCategory;
  source?: 'CHAT' | 'MANUAL';
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Who can see a ticket: support sees all; school admins see their school's; others their own. */
export function ticketVisibilityWhere(actor: TicketActor): Record<string, unknown> {
  if (actor.role === 'SUPER_ADMIN') return {};
  if (!actor.schoolId) throw new ForbiddenException('Select a school first');
  if (actor.role === 'SCHOOL_ADMIN') return { school_id: actor.schoolId };
  return { school_id: actor.schoolId, user_id: actor.id };
}

@Injectable()
export class SupportTicketsService {
  private readonly logger = new Logger(SupportTicketsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  private get supportEmail() {
    return this.config.get<string>('SUPPORT_EMAIL') || DEFAULT_SUPPORT_EMAIL;
  }

  /** Saves the ticket, then emails support. A failed email never loses the ticket (retried daily). */
  async create(input: CreateTicketInput) {
    const ticket = await this.prisma.supportTicket.create({
      data: {
        school_id: input.schoolId,
        user_id: input.userId,
        conversation_id: input.conversationId ?? null,
        subject: input.subject.slice(0, 200),
        description: input.description.slice(0, 5000),
        category: input.category ?? 'OTHER',
        source: input.source ?? 'CHAT',
      },
    });
    await this.emailSupport(ticket.id);
    return ticket;
  }

  /** Emails support about a ticket; marks `emailed_at` on success. Returns whether it was sent. */
  async emailSupport(ticketId: string): Promise<boolean> {
    const t = await this.prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        school: { select: { name: true } },
        user: { select: { first_name: true, last_name: true, email: true } },
        conversation: {
          include: { messages: { orderBy: { created_at: 'desc' }, take: TRANSCRIPT_MESSAGES } },
        },
      },
    });
    if (!t) return false;

    const transcript = (t.conversation?.messages ?? [])
      .reverse()
      .map(
        (m) =>
          `<p style="margin:6px 0"><b>${m.role === 'USER' ? 'User' : 'Atom'}:</b> ${escapeHtml(m.content).replace(/\n/g, '<br>')}</p>`,
      )
      .join('');
    const who = t.user
      ? `${escapeHtml(`${t.user.first_name} ${t.user.last_name}`)} &lt;${escapeHtml(t.user.email)}&gt;`
      : 'Unknown user';
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 700px;">
        <h2>Support ticket #${t.number}: ${escapeHtml(t.subject)}</h2>
        <p><b>School:</b> ${escapeHtml(t.school?.name ?? 'None')}<br>
           <b>User:</b> ${who}<br>
           <b>Category:</b> ${t.category} &nbsp; <b>Source:</b> ${t.source}<br>
           <b>Opened:</b> ${t.created_at.toISOString()}</p>
        <h3>Description</h3>
        <p>${escapeHtml(t.description).replace(/\n/g, '<br>')}</p>
        ${transcript ? `<h3>Chat transcript (last ${TRANSCRIPT_MESSAGES} messages)</h3>${transcript}` : ''}
      </div>`;
    try {
      await this.email.sendEmail({
        to: this.supportEmail,
        subject: `[Atom support #${t.number}] ${t.subject}`,
        html,
      });
      await this.prisma.supportTicket.update({ where: { id: t.id }, data: { emailed_at: new Date() } });
      return true;
    } catch (err) {
      this.logger.error(`Ticket #${t.number} saved but the support email failed; will retry`, err as Error);
      return false;
    }
  }

  /** Daily job: re-send support emails that failed. */
  async retryUnsentEmails(): Promise<number> {
    const pending = await this.prisma.supportTicket.findMany({
      where: { emailed_at: null },
      select: { id: true },
      take: 50,
      orderBy: { created_at: 'asc' },
    });
    let sent = 0;
    for (const p of pending) if (await this.emailSupport(p.id)) sent++;
    return sent;
  }

  list(actor: TicketActor, status?: TicketStatus) {
    return this.prisma.supportTicket.findMany({
      where: { ...ticketVisibilityWhere(actor), ...(status ? { status } : {}) },
      orderBy: { created_at: 'desc' },
      take: 200,
      include: {
        school: { select: { id: true, name: true } },
        user: { select: { id: true, first_name: true, last_name: true, email: true } },
      },
    });
  }

  async get(actor: TicketActor, id: string) {
    const ticket = await this.prisma.supportTicket.findFirst({
      where: { id, ...ticketVisibilityWhere(actor) },
      include: {
        school: { select: { id: true, name: true } },
        user: { select: { id: true, first_name: true, last_name: true, email: true } },
        comments: {
          where: actor.role === 'SUPER_ADMIN' ? {} : { internal: false },
          orderBy: { created_at: 'asc' },
          include: { author: { select: { id: true, first_name: true, last_name: true } } },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    return ticket;
  }

  /** Support updates the status and/or replies; the person who opened it is emailed (not for internal notes). */
  async update(
    actor: TicketActor,
    id: string,
    changes: { status?: TicketStatus; reply?: string; internal?: boolean },
  ) {
    if (actor.role !== 'SUPER_ADMIN') throw new ForbiddenException('Only Atom support can update tickets');
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: { user: { select: { email: true, first_name: true, deleted_at: true } } },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');

    await this.prisma.$transaction(async (tx) => {
      if (changes.status && changes.status !== ticket.status) {
        const done = changes.status === 'RESOLVED' || changes.status === 'CLOSED';
        await tx.supportTicket.update({
          where: { id },
          data: { status: changes.status, resolved_at: done ? new Date() : null },
        });
      }
      if (changes.reply?.trim()) {
        await tx.ticketComment.create({
          data: { ticket_id: id, author_id: actor.id, body: changes.reply.trim(), internal: !!changes.internal },
        });
      }
    });

    const notify = (changes.reply?.trim() && !changes.internal) || (changes.status && changes.status !== ticket.status);
    if (notify && ticket.user && !ticket.user.deleted_at) {
      const status = changes.status ?? ticket.status;
      const reply = changes.reply?.trim() && !changes.internal ? changes.reply.trim() : '';
      try {
        await this.email.sendEmail({
          to: ticket.user.email,
          subject: `Update on your Atom support ticket #${ticket.number}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px;">
              <p>Hello ${escapeHtml(ticket.user.first_name)},</p>
              <p>There's an update on your ticket <b>#${ticket.number}: ${escapeHtml(ticket.subject)}</b>.</p>
              <p><b>Status:</b> ${status.replace('_', ' ').toLowerCase()}</p>
              ${reply ? `<p><b>Atom support wrote:</b><br>${escapeHtml(reply).replace(/\n/g, '<br>')}</p>` : ''}
              <p style="color:#999;font-size:12px">You can reply to this email or ask in Atom's chat.</p>
            </div>`,
        });
      } catch (err) {
        this.logger.error(`Could not email the update for ticket #${ticket.number}`, err as Error);
      }
    }
    return this.get(actor, id);
  }
}
