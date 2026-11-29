# System Chat ("Ask Atom") — Implementation Plan

> **Progress: 32%** · 17 of 53 tasks done · auto-updated by `npm run plans:progress`

> An in-app assistant for school staff. It (1) explains how to do things in Atom, (2) answers questions
> about the school's own data ("Which S2 students owe fees?"), and (3) carries out **read-only** tasks
> (report card PDFs, CSV exports, summaries). It never changes data. When it can't help, it opens a
> support ticket and tells the user.

**Branch:** `ft-system-chat` · **Status:** Planning · **Last updated:** 2026-11-29

## Decisions (2026-11-29)
| Topic | Decision |
|---|---|
| Scope | ~~Explain only~~ → **Explain + answer data questions + read-only tasks** (changed 2026-11-29). Anything that would create, change or delete data is answered with instructions instead |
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
- [x] ~~What should a TEACHER and a BURSAR be allowed to do?~~ Decided in Phase 0
- [x] **Student data goes to Anthropic:** approved (2026-11-29). Must be disclosed to schools: Anthropic is listed as a sub-processor in the terms ([TERMS_AND_CONDITIONS_PLAN.md](./TERMS_AND_CONDITIONS_PLAN.md)). **The data tools (Phase 3b) don't ship until a school has accepted terms that include it.** Data minimisation in Phase 3b still applies
- [x] **Teachers and classes:** no teacher-to-class assignments for now; teachers see all classes' results, as in the app
- [x] **Model:** Claude Haiku 5.5 only for now (no Sonnet comparison)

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
              Claude Haiku 5.5 ──┬─ read-only data tools ──▶ AssistantToolsService ──▶ existing *read* service methods
                     │           │   (run as the user: same school + role checks)    (read-only DB connection)
                     │           └─ create_support_ticket ──▶ SupportTicketsService ──▶ DB + email to support
                     │
                     ▼
              streamed answer ──▶ saved as ChatMessage
```

**Why this design**
- **Answers come from a knowledge base of help articles,** not the model's guesses. The full set (~30–60 short articles, ~20–40K tokens) fits in the system prompt, so no vector DB/RAG is needed at this size. It is **prompt-cached** so repeat questions cost ~10% of the input price.
- **Data comes from tools, not the prompt.** The model asks for data by calling read-only tools (Phase 3b). Each tool calls an existing service *read* method as the signed-in user, so the school and role checks are the same as in the app: a bursar can't get results, a teacher can't get fees.
- **Read-only is enforced in three layers, not by the prompt:** (1) only read tools exist, so there's nothing to call that writes; (2) tools use a separate Prisma client on a **read-only Postgres role**, so even a bug can't write; (3) a test fails if any tool reaches a write method.
- **`create_support_ticket`** is the only tool that writes, and only to the support tables. Tools use `strict: true` so inputs always match the schema.
- **Changes get instructions instead.** "Record a payment for John" → the assistant explains how and links to the page. It never does it.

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
- [x] `docs/help/`: 27 articles, one per task, each with `title`, `roles` (admin/teacher/bursar), `route`, `keywords`; format and rules in `docs/help/README.md`
- [x] Written from the real Asset-Manager screens (tab, button and field names taken from the page code). Covers: roles & access, log in, forgot/change password, switch school, create school, dashboard, academic years, classes, import/find/enrol students, add/manage/message guardians, subjects, assessments, entering marks, results, report cards, fee setup, waivers, invoices, payments & receipts, fee reports, add staff, reset a staff password
- [ ] **Human check:** click through each article in the app and correct anything that differs
- [x] Build: `npm run help:build` bundles articles into `src/assistant/help-index.json`, sorted by file name with a content hash (`version`); parser + validator in `src/assistant/help-articles.ts` (8 tests, including "all docs/help articles are valid")
- [ ] Rule: any PR that changes a screen updates its help article
- Not covered (no screen yet): Subscriptions (view plan / pay), creating a new term template, creating a single student by form

### Gaps found while writing (product, not docs)
- Term templates can't be created in the UI: the "Create New Template" toggle is hidden (`{false && <Button…>}` in `AcademicStructure/index.tsx`)
- Students can only be added by file upload; the "Create Student" tab is commented out
- Fixed on the way: Student Details showed the add-guardian form and the fee statement to roles the backend blocks (Asset-Manager, `ViewStudent.tsx`)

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

## Phase 3b: Read-only data tools and tasks (`src/assistant/tools/`)
- [ ] **Blocked on terms:** only enable data tools for schools whose accepted terms version lists Anthropic as a sub-processor (see TERMS_AND_CONDITIONS_PLAN.md, Phase 3)
- [ ] **Read-only database access:** create a read-only Postgres role on Neon (`GRANT SELECT` only) and `DATABASE_URL_READONLY`; a `ReadOnlyPrismaService` uses it. Assistant tools may only use this client
- [ ] **Tool runner:** `AssistantToolsService` registers each tool with a name, description, JSON schema (`strict: true`), **allowed roles** (mirroring the endpoint's `@Roles`) and a handler. Handlers take the user and school from the request, never from the model
- [ ] **Limits per answer:** at most 6 tool calls; each result capped (e.g. 50 rows, ~4K tokens) with "showing 50 of 312, narrow it down or export"
- [ ] **Data minimisation:** tools return only the fields needed (names, student no., class, marks, balances). No phone, email, address or date of birth unless the tool exists for that purpose
- [ ] **Audit:** save each tool call (name, input, row count) with the chat message

**Data tools (first set)**
| Tool | Roles | Uses |
|---|---|---|
| `get_school_overview` | all staff | dashboard summary |
| `search_students` | all staff | students list (name / student no. / class) |
| `get_student_profile` | all staff | student details + guardians (names only) |
| `list_class_enrolment` | all staff | enrolled students by year + class |
| `list_academic_years`, `list_classes`, `list_subjects` | all staff | structure |
| `get_student_results` | admin, teacher | a student's results by term |
| `get_class_results` | admin, teacher | class results and rankings by term |
| `list_assessments` | admin, teacher | assessments by year, term, class |
| `get_fee_overview` | admin, bursar | billing overview by class |
| `get_student_fee_statement` | admin, bursar | statement and balance |
| `list_outstanding_balances` | admin, bursar | who owes, filtered by class or amount |
| `list_invoices`, `list_payments` | admin, bursar | filtered by date, status, student |
| `list_staff` | admin | staff and roles |

**Read-only tasks (produce a file or a link; no data change)**
| Task | Roles | Result |
|---|---|---|
| `generate_report_card` | admin, teacher | report card PDF download link (generation checked: no DB writes) |
| `export_csv` | depends on the data | CSV of a list the user asked for (students, results, balances, invoices, payments) |
| `open_page` | all staff | link to the right page |

**Not allowed (answered with instructions instead):** anything that creates, edits or deletes data, and actions that write as a side effect: sending guardian messages (saved to the DB), sending password reset emails (saves a token), generating or issuing invoices, recording payments, enrolling students.

- [ ] Tests: each tool rejects roles that aren't allowed; school isolation (a tool can't return another school's rows even if the model passes another ID); results are capped; a test that tools only use `ReadOnlyPrismaService` and read methods

## Phase 4: Frontend (Asset-Manager repo: `client/src/components/chat/`, `client/src/pages/Support/`)
- [ ] **Support pages:** "My tickets" list and ticket detail with replies; SUPER_ADMIN view of all tickets with status change and reply
- [ ] `ChatLauncher`: a floating "Ask Atom" button on every page once the user is logged in (hidden for parents/students)
- [ ] `ChatPanel`: message list, input, typing indicator, streaming text (read SSE with `fetch` + `ReadableStream`, using the JWT and tenant header from `services/api.js`)
- [ ] Render Markdown in answers; turn `route` links into in-app navigation
- [ ] Send the current route with each question
- [ ] Past conversations list; "New chat" button
- [ ] 👍/👎 on each answer
- [ ] Ticket confirmation card: "Ticket #123 shared with support"
- [ ] Data answers: Markdown tables, "Download PDF / CSV" buttons for task results, and a small "Looked up: results for S2, Term 1" note showing which tools ran
- [ ] Suggested starter questions (e.g. "How do I add a student?", "How do I generate report cards?")

## Phase 5: Testing & rollout
- [ ] Test set: ~40 how-to questions; ~30 data questions on a seeded test school (expected numbers known); ~10 "please change X" requests that must get instructions, not action; plus off-topic and "can't answer" cases that should create a ticket. Run before each prompt, article or tool change
- [ ] Check cost: `cache_read_input_tokens` > 0 on repeat questions
- [ ] Internal pilot (your team), then 1–2 pilot schools
- [ ] Weekly review: 👎 answers and tickets marked `HOW_TO` show which articles to write or fix

## Later (out of scope now)
- Plan-based question limits (after Subscriptions are stable)
- Performing actions that change data (with a confirm step)
- Luganda support
- Support agent replies shown inside the chat

## Cost estimate (Haiku 5.5: $0.10 in / $0.50 out per 1M tokens)
Measured: the 27 articles are ~3.5K tokens. How-to question: ~5K prompt + ~1K history + ~400-token answer ≈ **~$0.0008**.
Data question: add tool definitions (~2K) and 1–3 tool calls whose results go back in (~2–6K) ≈ **~$0.002–0.003** on Haiku 5.5.
1,000 questions/month ≈ **$1–3/month**.

## Progress Log
- 2026-11-29: Merged `ft-add-school-levels` → `develop` (fast-forward, local); created `ft-system-chat`. Plan written.
- 2026-11-29: Decided: add TEACHER/BURSAR roles (new Phase 0); frontend is the Asset-Manager repo; tickets saved in-app and emailed to info.atomsoftware@gmail.com.
- 2026-11-29: Phase 0 backend done (roles, permissions, user creation, tests). Remaining: Asset-Manager UI and running the migration.
- 2026-11-29: Decided: OK to send student data to Anthropic once disclosed in the terms (new TERMS_AND_CONDITIONS_PLAN.md); no teacher-to-class assignments; Haiku 5.5 only.
- 2026-11-29: Scope widened: answer data questions and run read-only tasks (new Phase 3b). Report card, statement, dashboard and billing report services checked: no DB writes.
- 2026-11-29: Phase 1 drafted: 27 help articles + build script and tests. Waiting on the human check against the live app.
- 2026-11-29: Phase 0 complete: frontend role UI and button hiding done; migration applied. Next: Phase 1 (help articles).
