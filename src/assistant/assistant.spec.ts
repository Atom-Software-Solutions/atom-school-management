import Anthropic from '@anthropic-ai/sdk';
import { ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { AssistantService, type ChatEvent } from './assistant.service';
import {
  buildSystemPrompt,
  parseTicketInput,
  toApiHistory,
  conversationTitle,
  MESSAGES_PER_HOUR,
} from './prompt';
import type { HelpIndex } from './help-articles';

const index: HelpIndex = {
  version: 'abc123',
  articles: [{ id: '01-x', title: 'Do X', roles: ['admin'], route: '/x', keywords: [], body: '1. Click X.' }],
};

describe('buildSystemPrompt', () => {
  it('keeps the cached block identical across users, roles and pages', () => {
    const a = buildSystemPrompt(index, { role: 'TEACHER', page: '/students', schoolName: 'A' });
    const b = buildSystemPrompt(index, { role: 'BURSAR', page: '/billing', schoolName: 'B' });
    expect(a[0]).toEqual(b[0]);
    expect(a[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(a[0].text).toContain('<article id="01-x"');
    expect(a[1].text).toContain('Teacher');
    expect(a[1].text).toContain('/students');
    expect(b[1].text).toContain('Bursar');
  });
});

describe('parseTicketInput', () => {
  it('rejects missing fields and defaults an unknown category', () => {
    expect(parseTicketInput({ subject: '', description: 'x' })).toBeNull();
    expect(parseTicketInput(null)).toBeNull();
    expect(parseTicketInput({ subject: 'S', description: 'D', category: 'WEIRD' })).toEqual({
      subject: 'S',
      description: 'D',
      category: 'OTHER',
    });
  });
});

describe('toApiHistory', () => {
  it('starts with the user and merges repeated roles', () => {
    expect(
      toApiHistory([
        { role: 'ASSISTANT', content: 'hi' },
        { role: 'USER', content: 'a' },
        { role: 'USER', content: 'b' },
        { role: 'ASSISTANT', content: 'c' },
      ]),
    ).toEqual([
      { role: 'user', content: 'a\n\nb' },
      { role: 'assistant', content: 'c' },
    ]);
  });
  it('shortens long titles', () => {
    expect(conversationTitle('x'.repeat(100))).toHaveLength(60);
  });
});

/** A fake stream: yields text deltas, then resolves the final message. */
function fakeStream(msg: Partial<Anthropic.Message> & { content: any[] }) {
  const deltas = msg.content
    .filter((b) => b.type === 'text')
    .map((b) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: b.text } }));
  return {
    async *[Symbol.asyncIterator]() {
      yield* deltas;
    },
    finalMessage: async () => ({
      stop_reason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 },
      ...msg,
    }),
  };
}

function setup(turns: any[] | Error) {
  const prisma: any = {
    chatConversation: {
      create: jest.fn(async ({ data }) => ({ id: 'c1', ...data })),
      findFirst: jest.fn(),
      findMany: jest.fn(async () => []),
      update: jest.fn(async () => ({})),
    },
    chatMessage: {
      count: jest.fn(async () => 0),
      findMany: jest.fn(async () => []),
      findFirst: jest.fn(),
      create: jest.fn(async ({ data }) => ({ id: data.role === 'USER' ? 'u1' : 'a1' })),
    },
    chatFeedback: { upsert: jest.fn(async () => ({ helpful: true })) },
    school: { findUnique: jest.fn(async () => ({ name: 'Kira High' })) },
  };
  const tickets: any = { create: jest.fn(async () => ({ number: 1042 })) };
  const service = new AssistantService(prisma, tickets, { get: () => 'key' } as any, { assertChatQuestionAllowed: jest.fn().mockResolvedValue(undefined) } as any, { notifySoon: jest.fn() } as any);
  const stream = jest.fn();
  if (turns instanceof Error) stream.mockImplementation(() => {
    throw turns;
  });
  else for (const t of turns) stream.mockImplementationOnce(() => fakeStream(t));
  service.setClient({ messages: { stream } } as any);
  return { service, prisma, tickets, stream };
}

const teacher = { id: 'u-1', role: 'TEACHER', schoolId: 's-1', firstName: 'Ann' };

describe('AssistantService', () => {
  it('refuses non-staff and users without a school', async () => {
    const { service } = setup([]);
    await expect(service.startConversation({ ...teacher, role: 'PARENT' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.startConversation({ ...teacher, role: 'SUPER_ADMIN', schoolId: null })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it("only finds your own conversations in the school you're acting in", async () => {
    const { service, prisma } = setup([]);
    prisma.chatConversation.findFirst.mockResolvedValue(null);
    await expect(service.getMessages(teacher, 'c-other')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.chatConversation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c-other', user_id: 'u-1', school_id: 's-1' } }),
    );
    await service.listConversations(teacher);
    expect(prisma.chatConversation.findMany.mock.calls[0][0].where).toEqual({ user_id: 'u-1', school_id: 's-1' });
  });

  it('applies the hourly limit', async () => {
    const { service, prisma } = setup([]);
    prisma.chatConversation.findFirst.mockResolvedValue({ id: 'c1', title: null });
    prisma.chatMessage.count.mockResolvedValue(MESSAGES_PER_HOUR);
    await expect(service.prepareQuestion(teacher, 'c1', 'hi')).rejects.toBeInstanceOf(HttpException);
  });

  async function ask(service: AssistantService, prisma: any) {
    prisma.chatConversation.findFirst.mockResolvedValue({ id: 'c1', title: null });
    const prepared = await service.prepareQuestion(teacher, 'c1', 'How do I enrol?', '/students');
    const events: ChatEvent[] = [];
    await service.answer(teacher as any, 'c1', 'How do I enrol?', prepared, '/students', (e) => events.push(e));
    return events;
  }

  it('streams the answer and saves it with token usage', async () => {
    const { service, prisma } = setup([{ content: [{ type: 'text', text: '1. Go to Students.' }] }]);
    const events = await ask(service, prisma);
    expect(events[0]).toEqual({ type: 'text', text: '1. Go to Students.' });
    expect(events.at(-1)).toEqual({ type: 'done', messageId: 'a1', userMessageId: 'u1' });
    const saved = prisma.chatMessage.create.mock.calls.at(-1)[0].data;
    expect(saved).toMatchObject({ role: 'ASSISTANT', content: '1. Go to Students.', input_tokens: 10, cache_read_tokens: 3 });
  });

  it('opens a ticket with the school and user from the request, then finishes the reply', async () => {
    const { service, prisma, tickets, stream } = setup([
      {
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 't1',
            name: 'create_support_ticket',
            input: { subject: 'Broken', description: 'Error 500', category: 'BUG', school_id: 'evil' },
          },
        ],
      },
      { content: [{ type: 'text', text: 'Your ticket number is #1042.' }] },
    ]);
    const events = await ask(service, prisma);
    expect(tickets.create).toHaveBeenCalledWith(
      expect.objectContaining({ schoolId: 's-1', userId: 'u-1', conversationId: 'c1', subject: 'Broken', category: 'BUG' }),
    );
    expect(events).toContainEqual({ type: 'ticket', number: 1042 });
    const secondCall = stream.mock.calls[1][0];
    expect(secondCall.messages.at(-1).content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1' });
    expect(prisma.chatMessage.create.mock.calls.at(-1)[0].data.tool_calls[0].ticketNumber).toBe(1042);
  });

  it('opens a ticket when the API is unreachable', async () => {
    const { service, prisma, tickets } = setup(new Anthropic.APIConnectionError({ message: 'down' }));
    const events = await ask(service, prisma);
    expect(tickets.create).toHaveBeenCalled();
    expect((events[0] as any).text).toContain('#1042');
  });

  it('opens a ticket when the API account has no credit (400)', async () => {
    const err = Object.create(Anthropic.BadRequestError.prototype);
    const { service, prisma, tickets } = setup(err);
    await ask(service, prisma);
    expect(tickets.create).toHaveBeenCalled();
  });

  it('only gives a busy message on rate limits', async () => {
    const err = Object.create(Anthropic.RateLimitError.prototype);
    const { service, prisma, tickets } = setup(err);
    const events = await ask(service, prisma);
    expect(tickets.create).not.toHaveBeenCalled();
    expect((events[0] as any).text).toContain('busy');
  });

  it('feedback only on your own assistant messages', async () => {
    const { service, prisma } = setup([]);
    prisma.chatMessage.findFirst.mockResolvedValue(null);
    await expect(service.giveFeedback(teacher, 'm1', true)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.chatMessage.findFirst.mock.calls[0][0].where.conversation).toEqual({ user_id: 'u-1', school_id: 's-1' });
  });
});
