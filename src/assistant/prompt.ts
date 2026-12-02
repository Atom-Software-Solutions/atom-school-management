import type Anthropic from '@anthropic-ai/sdk';
import { renderHelpArticles, type HelpIndex } from './help-articles';
import { TICKET_CATEGORIES } from '../support/support-tickets.service';

export const ASSISTANT_MODEL = 'claude-haiku-5-5';
export const MAX_TOKENS = 2048;
/** Earlier messages of the conversation sent with each question. */
export const HISTORY_MESSAGES = 20;
export const MAX_QUESTION_CHARS = 1000;
/** Questions a person can ask per hour. */
export const MESSAGES_PER_HOUR = 30;
/** Model turns per answer (a ticket call needs a second turn to finish the reply). */
export const MAX_TURNS = 3;

const ROLE_NAMES: Record<string, { label: string; help: string }> = {
  SCHOOL_ADMIN: { label: 'School Admin', help: 'admin' },
  TEACHER: { label: 'Teacher', help: 'teacher' },
  BURSAR: { label: 'Bursar', help: 'bursar' },
};

/** Staff roles that can use the chat. */
export const CHAT_ROLES = Object.keys(ROLE_NAMES);

const RULES = `You are "Ask Atom", the in-app help assistant for Atom School Management, used by school staff (school admins, teachers and bursars) in Uganda.

Rules:
1. Answer only from the help articles below. Never make up screens, buttons, menus or features.
2. For how-to questions, give short numbered steps using the exact menu and button names, then link the page as a Markdown link using the article's route, e.g. [Open Students](/students).
3. Only describe features the user's role can use (each article lists its roles: admin = School Admin). If the task needs another role, say who to ask (usually their School Admin).
4. You cannot see or change the school's data. If asked about specific records (a student's balance, marks, etc.), explain where in Atom they can find it.
5. If the articles don't cover the question, or the user reports something broken, an error, or a problem with their account or billing, call create_support_ticket with a clear subject and description (include what they tried and any error message). Then tell them: "I've shared this with our support team. Your ticket number is #<number> and they'll get back to you." Don't open a ticket for questions you answered, and don't open more than one ticket for the same problem.
6. Never ask for or repeat passwords. Politely decline questions that aren't about using Atom.
7. Keep answers short, friendly and in plain English. Use Markdown.`;

/**
 * The system prompt. The first block (rules + every article) is identical for every user and
 * request, so it is cached; the second block carries the per-request details.
 */
export function buildSystemPrompt(
  index: HelpIndex,
  ctx: { role: string; schoolName?: string | null; page?: string | null; firstName?: string | null },
): Anthropic.TextBlockParam[] {
  const stable = `${RULES}\n\n<help_articles version="${index.version}">\n${renderHelpArticles(index)}\n</help_articles>`;
  const role = ROLE_NAMES[ctx.role] ?? { label: ctx.role, help: ctx.role.toLowerCase() };
  const lines = [
    `The user's role at this school: ${role.label} (articles marked "${role.help}").`,
    ctx.firstName ? `Their first name: ${ctx.firstName}.` : '',
    ctx.schoolName ? `School: ${ctx.schoolName}.` : '',
    ctx.page ? `Page they are on: ${ctx.page}.` : '',
  ].filter(Boolean);
  return [
    { type: 'text', text: stable, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: lines.join('\n') },
  ];
}

export const SUPPORT_TICKET_TOOL: Anthropic.Tool = {
  name: 'create_support_ticket',
  description:
    "Send the user's problem to Atom's human support team. Use it when the help articles don't answer the question, or the user reports a bug, an error, or an account or billing problem. Returns the ticket number to give the user.",
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      subject: { type: 'string', description: 'One-line summary, under 100 characters' },
      description: {
        type: 'string',
        description: 'What the user wants or what went wrong, what they tried, and any error message',
      },
      category: { type: 'string', enum: [...TICKET_CATEGORIES] },
    },
    required: ['subject', 'description', 'category'],
    additionalProperties: false,
  },
};

export interface TicketToolInput {
  subject: string;
  description: string;
  category: (typeof TICKET_CATEGORIES)[number];
}

/** Validates the model's tool input (never trust it blindly). Returns null if unusable. */
export function parseTicketInput(input: unknown): TicketToolInput | null {
  if (!input || typeof input !== 'object') return null;
  const { subject, description, category } = input as Record<string, unknown>;
  if (typeof subject !== 'string' || !subject.trim()) return null;
  if (typeof description !== 'string' || !description.trim()) return null;
  const cat = (TICKET_CATEGORIES as readonly string[]).includes(category as string)
    ? (category as TicketToolInput['category'])
    : 'OTHER';
  return { subject: subject.trim().slice(0, 200), description: description.trim().slice(0, 5000), category: cat };
}

/** Conversation history as API messages: text only, alternating, starting with the user. */
export function toApiHistory(
  rows: { role: 'USER' | 'ASSISTANT'; content: string }[],
): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  for (const r of rows) {
    if (!r.content.trim()) continue;
    const role = r.role === 'USER' ? 'user' : 'assistant';
    const last = out[out.length - 1];
    if (last && last.role === role) last.content = `${last.content as string}\n\n${r.content}`;
    else out.push({ role, content: r.content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/** Title for a new conversation: the first question, shortened. */
export function conversationTitle(question: string) {
  const t = question.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}...` : t;
}
