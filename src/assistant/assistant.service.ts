import { UsageWarningsService } from '../subscriptions/usage-warnings.service';
import { EntitlementsService } from '../subscriptions/entitlements.service';
import Anthropic from '@anthropic-ai/sdk';
import { ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { SupportTicketsService } from '../support/support-tickets.service';
import type { HelpIndex } from './help-articles';
import helpIndexJson from './help-index.json';
import {
  ASSISTANT_MODEL,
  buildSystemPrompt,
  CHAT_ROLES,
  conversationTitle,
  HISTORY_MESSAGES,
  MAX_TOKENS,
  MAX_TURNS,
  MESSAGES_PER_HOUR,
  parseTicketInput,
  SUPPORT_TICKET_TOOL,
  toApiHistory,
} from './prompt';

const helpIndex = helpIndexJson as HelpIndex;

export interface ChatUser {
  id: string;
  role: string;
  schoolId: string | null;
  firstName?: string | null;
}

/** Events streamed to the browser (Server-Sent Events). */
export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'ticket'; number: number }
  | { type: 'done'; messageId: string; userMessageId: string }
  | { type: 'error'; message: string };

const FRIENDLY = {
  busy: "Atom's assistant is busy right now. Please try again in a minute.",
  refusal: "Sorry, I can't help with that. I can answer questions about using Atom.",
  cutOff: '\n\n_(My answer was cut short. Ask me to continue if you need more.)_',
};

/** Only staff, in a school, may chat. */
export function assertChatUser(user: ChatUser): asserts user is ChatUser & { schoolId: string } {
  if (!CHAT_ROLES.includes(user.role)) throw new ForbiddenException('The assistant is for school staff');
  if (!user.schoolId) throw new ForbiddenException('Select a school first');
}

@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private client: Anthropic | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tickets: SupportTicketsService,
    private readonly config: ConfigService,
    private readonly entitlements: EntitlementsService,
    private readonly usageWarnings: UsageWarningsService,
  ) {}

  /** Created on first use so the app still starts without a key (chat then opens a ticket). */
  private anthropic(): Anthropic {
    if (!this.client) {
      const apiKey = this.config.get<string>('ANTHROPIC_API_KEY');
      if (!apiKey) throw new Anthropic.APIConnectionError({ message: 'ANTHROPIC_API_KEY is not set' });
      this.client = new Anthropic({ apiKey, maxRetries: 2 });
    }
    return this.client;
  }

  /** Test seam. */
  setClient(client: Anthropic) {
    this.client = client;
  }

  async startConversation(user: ChatUser) {
    assertChatUser(user);
    return this.prisma.chatConversation.create({
      data: { school_id: user.schoolId, user_id: user.id },
      select: { id: true, title: true, created_at: true, updated_at: true },
    });
  }

  async listConversations(user: ChatUser) {
    assertChatUser(user);
    return this.prisma.chatConversation.findMany({
      where: { user_id: user.id, school_id: user.schoolId },
      orderBy: { updated_at: 'desc' },
      take: 50,
      select: { id: true, title: true, created_at: true, updated_at: true },
    });
  }

  /** Your own conversation, in the school you are acting in; anything else is "not found". */
  private async ownConversation(user: ChatUser & { schoolId: string }, id: string) {
    const conv = await this.prisma.chatConversation.findFirst({
      where: { id, user_id: user.id, school_id: user.schoolId },
      select: { id: true, title: true },
    });
    if (!conv) throw new NotFoundException('Conversation not found');
    return conv;
  }

  async getMessages(user: ChatUser, conversationId: string) {
    assertChatUser(user);
    await this.ownConversation(user, conversationId);
    return this.prisma.chatMessage.findMany({
      where: { conversation_id: conversationId },
      orderBy: { created_at: 'asc' },
      select: {
        id: true,
        role: true,
        content: true,
        created_at: true,
        feedback: { select: { helpful: true } },
      },
    });
  }

  async giveFeedback(user: ChatUser, messageId: string, helpful: boolean, comment?: string) {
    assertChatUser(user);
    const msg = await this.prisma.chatMessage.findFirst({
      where: {
        id: messageId,
        role: 'ASSISTANT',
        conversation: { user_id: user.id, school_id: user.schoolId },
      },
      select: { id: true },
    });
    if (!msg) throw new NotFoundException('Message not found');
    return this.prisma.chatFeedback.upsert({
      where: { message_id: messageId },
      create: { message_id: messageId, user_id: user.id, helpful, comment: comment?.slice(0, 1000) },
      update: { helpful, comment: comment?.slice(0, 1000) },
      select: { helpful: true },
    });
  }

  /** Throws 429 past the hourly limit. */
  async assertWithinLimit(userId: string) {
    const since = new Date(Date.now() - 60 * 60 * 1000);
    const count = await this.prisma.chatMessage.count({
      where: { role: 'USER', created_at: { gte: since }, conversation: { user_id: userId } },
    });
    if (count >= MESSAGES_PER_HOUR) {
      throw new HttpException(`You've reached the limit of ${MESSAGES_PER_HOUR} questions an hour. Please try again later.`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /**
   * Checks access and limits, and saves the question. Call before starting the stream so
   * errors can still be sent as a normal HTTP response.
   */
  async prepareQuestion(user: ChatUser, conversationId: string, question: string, page?: string | null) {
    assertChatUser(user);
    const conv = await this.ownConversation(user, conversationId);
    await this.assertWithinLimit(user.id);
    // The school's monthly allowance, shared by all its staff (the hourly limit above stays per person)
    await this.entitlements.assertChatQuestionAllowed(user.schoolId);

    const earlier = await this.prisma.chatMessage.findMany({
      where: { conversation_id: conversationId },
      orderBy: { created_at: 'desc' },
      take: HISTORY_MESSAGES,
      select: { role: true, content: true },
    });
    const userMessage = await this.prisma.chatMessage.create({
      data: { conversation_id: conversationId, role: 'USER', content: question, page: page ?? null },
      select: { id: true },
    });
    // Warn the School Admins if this question took the school to 80% or 100% of its month
    this.usageWarnings.notifySoon(user.schoolId);
    await this.prisma.chatConversation.update({
      where: { id: conversationId },
      data: conv.title ? { updated_at: new Date() } : { title: conversationTitle(question) },
    });
    const school = await this.prisma.school.findUnique({
      where: { id: user.schoolId },
      select: { name: true },
    });
    return {
      userMessageId: userMessage.id,
      history: toApiHistory(earlier.reverse()),
      schoolName: school?.name ?? null,
    };
  }

  /** Streams the answer through `emit`, runs the ticket tool, and saves the reply. */
  async answer(
    user: ChatUser & { schoolId: string },
    conversationId: string,
    question: string,
    prepared: Awaited<ReturnType<AssistantService['prepareQuestion']>>,
    page: string | null | undefined,
    emit: (e: ChatEvent) => void,
  ) {
    const system = buildSystemPrompt(helpIndex, {
      role: user.role,
      schoolName: prepared.schoolName,
      page,
      firstName: user.firstName,
    });
    const messages: Anthropic.MessageParam[] = [...prepared.history, { role: 'user', content: question }];
    const toolCalls: { name: string; input: unknown; ticketNumber?: number }[] = [];
    const usage = { input: 0, output: 0, cacheRead: 0 };
    let text = '';
    let stopReason: string | null = null;
    let ticketOpened = false;

    const say = (t: string) => {
      text += t;
      emit({ type: 'text', text: t });
    };

    try {
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        const stream = this.anthropic().messages.stream({
          model: ASSISTANT_MODEL,
          max_tokens: MAX_TOKENS,
          system,
          tools: [SUPPORT_TICKET_TOOL],
          messages,
        });
        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') say(event.delta.text);
        }
        const msg = await stream.finalMessage();
        usage.input += msg.usage.input_tokens;
        usage.output += msg.usage.output_tokens;
        usage.cacheRead += msg.usage.cache_read_input_tokens ?? 0;
        stopReason = msg.stop_reason;

        if (msg.stop_reason === 'refusal') {
          if (!text.trim()) say(FRIENDLY.refusal);
          break;
        }
        if (msg.stop_reason === 'max_tokens') {
          say(FRIENDLY.cutOff);
          break;
        }
        const uses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
        if (msg.stop_reason !== 'tool_use' || uses.length === 0) break;

        messages.push({ role: 'assistant', content: msg.content });
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const use of uses) {
          results.push(
            await this.runTool(
              use,
              user,
              conversationId,
              toolCalls,
              emit,
              () => ticketOpened,
              () => (ticketOpened = true),
            ),
          );
        }
        messages.push({ role: 'user', content: results });
        if (text && !/\s$/.test(text)) say('\n\n');
      }
    } catch (err) {
      stopReason = 'error';
      this.logger.error('Assistant request failed', err as Error);
      if (!text.trim()) say(await this.fallbackOnError(err, user, conversationId, question, ticketOpened));
      else say('\n\n_(Something went wrong while I was answering. Please try again.)_');
    }

    const saved = await this.prisma.chatMessage.create({
      data: {
        conversation_id: conversationId,
        role: 'ASSISTANT',
        content: text,
        page: page ?? null,
        model: ASSISTANT_MODEL,
        stop_reason: stopReason,
        input_tokens: usage.input,
        output_tokens: usage.output,
        cache_read_tokens: usage.cacheRead,
        tool_calls: toolCalls.length ? (toolCalls as object[]) : undefined,
      },
      select: { id: true },
    });
    await this.prisma.chatConversation.update({ where: { id: conversationId }, data: { updated_at: new Date() } });
    emit({ type: 'done', messageId: saved.id, userMessageId: prepared.userMessageId });
  }

  private async runTool(
    use: Anthropic.ToolUseBlock,
    user: ChatUser & { schoolId: string },
    conversationId: string,
    log: { name: string; input: unknown; ticketNumber?: number }[],
    emit: (e: ChatEvent) => void,
    alreadyOpened: () => boolean,
    markOpened: () => void,
  ): Promise<Anthropic.ToolResultBlockParam> {
    const fail = (content: string): Anthropic.ToolResultBlockParam => ({
      type: 'tool_result',
      tool_use_id: use.id,
      content,
      is_error: true,
    });
    if (use.name !== SUPPORT_TICKET_TOOL.name) return fail(`Unknown tool ${use.name}`);
    if (alreadyOpened()) return fail('A ticket was already opened for this question; give the user that number.');
    const input = parseTicketInput(use.input);
    if (!input) return fail('subject and description are required');

    // School and user come from the request, never from the model.
    const ticket = await this.tickets.create({
      schoolId: user.schoolId,
      userId: user.id,
      conversationId,
      ...input,
      source: 'CHAT',
    });
    markOpened();
    log.push({ name: use.name, input, ticketNumber: ticket.number });
    emit({ type: 'ticket', number: ticket.number });
    return { type: 'tool_result', tool_use_id: use.id, content: JSON.stringify({ ticketNumber: ticket.number }) };
  }

  /** The model can't answer: open a ticket so the question isn't lost (not for rate limits). */
  private async fallbackOnError(
    err: unknown,
    user: ChatUser & { schoolId: string },
    conversationId: string,
    question: string,
    ticketOpened: boolean,
  ): Promise<string> {
    // Rate limits pass on their own. Anything else (outage, bad key, no API credit, a request
    // we built wrongly) is on our side, so keep the question as a ticket.
    if (err instanceof Anthropic.RateLimitError || ticketOpened) return FRIENDLY.busy;
    try {
      const ticket = await this.tickets.create({
        schoolId: user.schoolId,
        userId: user.id,
        conversationId,
        subject: conversationTitle(question),
        description: `Opened automatically: the assistant was unavailable.\n\nQuestion: ${question}`,
        category: 'HOW_TO',
        source: 'CHAT',
      });
      return `I can't answer right now, so I've shared your question with our support team. Your ticket number is #${ticket.number} and they'll get back to you.`;
    } catch (e) {
      this.logger.error('Could not open a fallback ticket', e as Error);
      return FRIENDLY.busy;
    }
  }
}
