# System Chat ("Ask Atom") — Implementation Plan

> An in-app help chat. A staff user asks "How do I …?" and gets step-by-step instructions
> for doing it in Atom. If the assistant can't answer, it opens a support ticket and tells the user.

**Branch:** `ft-system-chat` · **Status:** Planning · **Last updated:** 2026-11-29

## Decisions (2026-11-29)
| Topic | Decision |
|---|---|
| Scope | **Explain only** — no reading school data, no performing actions |
| Users | Admins, teachers, bursars (not parents/students) |
| Language | English only |
| Model | Claude Haiku 5.5 (`claude-haiku-5-5`) via `@anthropic-ai/sdk` |
| Limits | None per plan for now; add plan-based limits once Subscriptions are stable. A global abuse guard (rate limit) still applies. |
| Unanswerable questions | Create a support ticket; tell the user a ticket was shared with support |
| History | Chats are saved |
| Roles | Add `TEACHER` and `BURSAR` to the `Role` enum. Chat is open to `SCHOOL_ADMIN`, `TEACHER`, `BURSAR` (+ `SUPER_ADMIN` for testing) |
| Frontend | Lives in the separate **Asset-Manager** repo (`Asset-Manager/client/src`), not `atom-school-management/frontend` |
| Tickets | Saved in the app (DB + ticket pages) **and** emailed to `info.atomsoftware@gmail.com` (set as `SUPPORT_EMAIL` in `.env`) |

## Open questions
- [ ] What should a TEACHER and a BURSAR be allowed to do? Proposed default in Phase 0. Confirm before the guards are changed.

---

## Architecture

```
React chat widget ──POST /assistant/conversations/:id/messages (SSE stream)──▶ AssistantController
                                                                                 │
                                         JwtAuthGuard + TenantGuard + role check │
                                                                                 ▼
                                                                         AssistantService
                     ┌──────────── system prompt (frozen, cached) ◀── help articles (docs/help/*.md)
                     │             + user's role + page they're on
                     ▼
              Claude Haiku 5.5 ── tool: create_support_ticket ──▶ SupportTicketsService ──▶ DB + email to support
                     │
                     ▼
              streamed answer ──▶ saved as ChatMessage
```

**Why this design**
- **Answers come from a knowledge base of help articles,** not the model's guesses. The full set (~30–60 short articles, ~20–40K tokens) fits in the system prompt, so no vector DB/RAG is needed at this size. It is **prompt-cached** so repeat questions cost ~10% of the input price.
- **One tool only — `create_support_ticket`.** The model calls it when the articles don't cover the question or the user reports a bug. The backend creates the ticket; the model then tells the user. The tool is defined with `strict: true` so its input always matches the schema.
- **Explain-only safety:** the model never receives school data, and the only tool it has is ticket creation. It's told to stay on "how to use Atom" topics and refuse anything else politely.

---

## Phase 0: TEACHER and BURSAR roles (prerequisite)
- [x] Add `TEACHER` and `BURSAR` to `enum Role` in `prisma/schema.prisma`; migration `20261129120000_add_teacher_bursar_roles` (hand-written `ALTER TYPE … ADD VALUE`, no CLI output in the SQL)
- [x] Apply access per endpoint (table below, confirmed 2026-11-29). `SchoolAdmin` is now the membership table for **all** staff roles; role permissions are enforced by `@Roles` (method-level `@Roles` overrides class-level)
  | Area | SCHOOL_ADMIN | TEACHER | BURSAR |
  |---|---|---|---|
  | Students, guardians, classes (view) | ✅ | ✅ | ✅ |
  | Students, guardians, classes (create/edit) | ✅ | ❌ | ❌ |
  | Subjects, assessments, marks entry, results | ✅ | ✅ | ❌ |
  | Report cards (generate/print) | ✅ | ✅ | ❌ |
  | Billing: fees, invoices, payments, reports | ✅ | ❌ | ✅ |
  | Users, school settings, subscriptions | ✅ | ❌ | ❌ |
- [x] Let SCHOOL_ADMIN create users with the TEACHER / BURSAR role; they get a school membership row (`src/users`)
- [x] Security fixes found on the way: `/users` create/list/delete now admin-only (users can still read or edit their own record); a school admin can no longer create a `SUPER_ADMIN`
- [x] Login memberships return `teacher` / `bursar` labels (`admin` kept for school admins)
- [x] Asset-Manager (branch `ft-staff-roles`): `lib/roles.ts` route→role map (11 tests); sidebar hides what a role can't open; "no access" screen on blocked pages; role shown under the user's email; System Users → **Staff** tab to list staff and add a Teacher / Bursar / School Admin (new user gets a set-password email)
- [x] Backend: `GET /students/new` (frontend student list) opened to all staff
- [x] Hide create/edit buttons for teachers & bursars on all-staff pages: Students (uploads tab, bulk enrol, edit), Guardians (edit/delete/set primary, messages tab), Classes (edit/delete, create form), Academic Structure (create template/year, activate)
- [x] Tests: `src/users/users.roles.spec.ts` (10 tests); also fixed the already-failing `users.controller.spec.ts`. Full suite: 69/69 passing
- [x] Apply the migration to the database (`npx prisma migrate deploy`, Neon, 2026-11-29)
- [ ] Help articles (Phase 1) use the same `roles` list

## Phase 1: Knowledge base (help articles)
- [ ] Create `docs/help/` with one Markdown file per task. Frontmatter: `title`, `roles` (admin/teacher/bursar), `route` (deep link), `keywords`
- [ ] Draft articles from the backend modules and frontend routes (Claude drafts; a human checks each against the real screens). Starter list:
  - Getting started: log in, switch school, change/reset password
  - Students: add a student, import students from Excel, enrol in a class, edit/transfer
  - Guardians: add a guardian, link to a student
  - Classes & structure: set up levels (primary/secondary), classes, streams, terms
  - Academics: create subjects, create assessments, enter marks, generate/print report cards, view results
  - Billing: fee categories, fee structures, assign fees, generate invoices, record payments, statements, defaulters report
  - Users: invite staff, reset a user's password
  - Subscriptions: view plan, pay subscription
- [ ] Build step: `scripts/build-help-index.ts` bundles articles into one JSON file loaded at startup, sorted in a fixed order so the cached prompt never changes between requests
- [ ] Rule: any PR that changes a screen updates its help article

## Phase 2: Database (Prisma, new `support` schema)
- [ ] `ChatConversation` — id, schoolId, userId, title, createdAt, updatedAt
- [ ] `ChatMessage` — id, conversationId, role (`USER` | `ASSISTANT`), content, page (route the user was on), inputTokens, outputTokens, cacheReadTokens, createdAt
- [ ] `ChatFeedback` — messageId, helpful (bool), comment (optional): used to improve articles
- [ ] `SupportTicket` — id, number (via existing `NumberingService`), schoolId, userId, conversationId, subject, description, category (`HOW_TO` | `BUG` | `ACCOUNT` | `BILLING` | `OTHER`), status (`OPEN` | `IN_PROGRESS` | `RESOLVED` | `CLOSED`), createdAt, updatedAt
- [ ] Migration: run `prisma migrate diff` **without** `2>&1`, then grep the SQL for CLI banner text before deploying

## Phase 3: Backend (`src/assistant/`, `src/support/`)
- [ ] `npm install @anthropic-ai/sdk`; add `ANTHROPIC_API_KEY` to `.env` / `.env.example` (server only, never sent to the frontend)
- [ ] `AssistantModule`
  - `POST /assistant/conversations`: start a conversation
  - `GET /assistant/conversations`: the current user's conversations
  - `GET /assistant/conversations/:id/messages`: history (only your own conversations, within the current tenant)
  - `POST /assistant/conversations/:id/messages`: send a question; **streams** the answer with Server-Sent Events
  - `POST /assistant/messages/:id/feedback`: thumbs up/down
- [ ] `AssistantService`
  - System prompt = role + rules + all help articles (stable, `cache_control`), then per-request: user role and current page
  - Call `client.messages.stream({ model: "claude-haiku-5-5", max_tokens: 2048, … })`; send text deltas to the client; save the final message and its token usage
  - Send the last ~20 messages of the conversation as history
  - Tool loop: if the model calls `create_support_ticket`, create the ticket, return `{ ticketNumber }` as the tool result, and let the model finish its reply
  - Handle `stop_reason` (`refusal`, `max_tokens`) and SDK errors (`RateLimitError`, `APIConnectionError`…) with a friendly message, and create a ticket if the API is down
- [ ] `SupportModule`
  - `SupportTicketsService.create()`: saves the ticket, then emails `SUPPORT_EMAIL` (`info.atomsoftware@gmail.com`) via `EmailService` with the ticket number, school, user, category, description and the chat transcript. If the email fails, the ticket is still saved (log the error and retry later)
  - `GET /support/tickets`: a school's own tickets (SCHOOL_ADMIN sees all of the school's; others see their own); SUPER_ADMIN sees every school's
  - `GET /support/tickets/:id`, `POST /support/tickets` (manual ticket without chat)
  - `PATCH /support/tickets/:id`: SUPER_ADMIN updates status and adds a reply; the user who opened it gets an email update
  - `TicketComment` model (ticketId, authorId, body, createdAt) for replies
- [ ] Guards: `JwtAuthGuard` + `TenantGuard`; chat allowed only for staff roles (see open question)
- [ ] Abuse guard: e.g. 30 messages/user/hour and a 1,000-character limit per question (`@nestjs/throttler`)
- [ ] Unit tests: prompt builder (stable output), tool handling, tenant isolation of conversations, ticket creation

### System prompt rules (draft)
1. You help school staff use Atom School Management. Answer **only** from the help articles below.
2. Give numbered steps with exact menu names, then a link to the page (`route`).
3. Only describe features the user's role can use; if the task needs another role, say who to ask.
4. If the articles don't cover the question, or the user reports something broken, call `create_support_ticket`, then tell the user: *"I've shared this with our support team. Your ticket number is #… and they'll get back to you."*
5. Never make up screens, buttons or features. Never ask for passwords. Politely decline questions that aren't about Atom.
6. Keep answers short and in plain English.

## Phase 4: Frontend (Asset-Manager repo: `client/src/components/chat/`, `client/src/pages/Support/`)
- [ ] **Support pages:** "My tickets" list and ticket detail with replies; SUPER_ADMIN view of all tickets with status change and reply
- [ ] `ChatLauncher`: a floating "Ask Atom" button on every page once the user is logged in (hidden for parents/students)
- [ ] `ChatPanel`: message list, input, typing indicator, streaming text (read SSE with `fetch` + `ReadableStream`, using the JWT and tenant header from `services/api.js`)
- [ ] Render Markdown in answers; turn `route` links into in-app navigation
- [ ] Send the current route with each question
- [ ] Past conversations list; "New chat" button
- [ ] 👍/👎 on each answer
- [ ] Ticket confirmation card: "Ticket #123 shared with support"
- [ ] Suggested starter questions (e.g. "How do I add a student?", "How do I generate report cards?")

## Phase 5: Testing & rollout
- [ ] Test set: ~40 real questions with expected answers (from articles), plus off-topic and "can't answer" cases that should create a ticket. Run before each prompt or article change
- [ ] Check cost: `cache_read_input_tokens` > 0 on repeat questions
- [ ] Internal pilot (your team), then 1–2 pilot schools
- [ ] Weekly review: 👎 answers and tickets marked `HOW_TO` show which articles to write or fix

## Later (out of scope now)
- Plan-based question limits (after Subscriptions are stable)
- Answering questions about the school's own data (read-only tools)
- Performing actions for the user
- Luganda support
- Support agent replies shown inside the chat

## Cost estimate (Haiku 5.5: $0.10 in / $0.50 out per 1M tokens)
~30K-token cached prompt + ~1K history + ~400-token answer ≈ **$0.0006–$0.004 per question**.
1,000 questions/month ≈ **$1–4/month**.

## Progress Log
- 2026-11-29: Merged `ft-add-school-levels` → `develop` (fast-forward, local); created `ft-system-chat`. Plan written.
- 2026-11-29: Decided: add TEACHER/BURSAR roles (new Phase 0); frontend is the Asset-Manager repo; tickets saved in-app and emailed to info.atomsoftware@gmail.com.
- 2026-11-29: Phase 0 backend done (roles, permissions, user creation, tests). Remaining: Asset-Manager UI and running the migration.
- 2026-11-29: Phase 0 complete: frontend role UI and button hiding done; migration applied. Next: Phase 1 (help articles).
