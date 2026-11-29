# System Chat ("Ask Atom") — Implementation Plan

> **Progress: 76%** · 66 of 86 tasks done · auto-updated by `npm run plans:progress`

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
| History | Chats are saved for **12 months**, then deleted (tickets are kept) |
| Roles | Add `TEACHER` and `BURSAR` to the `Role` enum. Chat is open to `SCHOOL_ADMIN`, `TEACHER`, `BURSAR` (+ `SUPER_ADMIN` for testing) |
| Frontend | Lives in the separate **Asset-Manager** repo (`Asset-Manager/client/src`), not `atom-school-management/frontend` |
| Soft delete | Users and schools are soft-deleted (`deleted_at`), so chats and tickets aren't lost when someone is removed |
| Remove vs delete | School admins **remove** people from their school (membership only). Only support (SUPER_ADMIN) **deletes** an account or a school (Phase 2b) |
| Restore window | Deleted users and schools can be restored for **6 months**, then they are **permanently closed**: kept in the database, never restorable (2026-11-29: no erasing or anonymising) |
| Self-service restore | School admins restore someone they removed by adding them back; support handles deleted accounts and schools |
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

## Phase 2: Database (Prisma, new `support_mgt` schema)
- [x] `ChatConversation`: id, school_id, user_id, title, created_at, updated_at
- [x] `ChatMessage`: id, conversation_id, role (`USER` | `ASSISTANT`), content, page, model, stop_reason, input/output/cache-read tokens, **`tool_calls` (JSON audit of tools run, for Phase 3b)**, created_at
- [x] `ChatFeedback`: one per message: user_id, helpful, optional comment
- [x] `SupportTicket`: **global `number` (#1, #2…, autoincrement)**, school_id, user_id, conversation_id, subject, description, category (`HOW_TO` | `BUG` | `ACCOUNT` | `BILLING` | `OTHER`), status (`OPEN` | `IN_PROGRESS` | `RESOLVED` | `CLOSED`), source (`CHAT` | `MANUAL`), **`emailed_at`** (null = email not sent yet, so it can be retried), resolved_at. Kept if the user, school or chat is deleted (links set to null)
- [x] `TicketComment`: ticket_id, author_id, body, `internal` (support-only note)
- [x] Migration `20261129130000_support_and_chat`: generated with `prisma migrate diff --from-url … --script` (stderr kept out of the file), grepped clean; creates only new objects in `support_mgt`
- [x] Apply the migration (`npx prisma migrate deploy`, Neon, 2026-11-29; no drift left)
- [x] Chat retention decided: **12 months** (2026-11-29). The clean-up job is in Phase 3
- [x] **Soft delete for users** (new `User.deleted_at`, migration `20261129140000_user_soft_delete`): deleting a user now marks them deleted and inactive and revokes their sessions; deleted users can't log in, refresh tokens or reset passwords and are hidden from user lists; re-using their email gives "Contact support to restore it" (4 tests)
- [x] **Soft delete for schools** (already had `deleted_at`) is now enforced: deleted schools are left out of the login school list, and requests carrying a deleted school are refused even with an old token (`jwt.strategy.ts`)
- Because rows are no longer hard-deleted, the cascade rules on chats only matter for manual clean-up

**Deviation:** ticket numbers are global instead of using `NumberingService` (which is per school and year): support handles all schools, so one sequence is easier to quote.

## Phase 2b: Removing, deleting and restoring users and schools
Restore requests reach support as `ACCOUNT` tickets, so this sits with the chat/support work.

**Today (found 2026-11-29):** `DELETE /users/:id` lets any school admin delete the whole account (locking a teacher out of every school they belong to), including themselves or the school's last admin; nothing records who deleted or why; there's no restore. A school admin can also switch their own school inactive via `PATCH /schools/:id` (`isActive`).

**Who can do what**
| Action | Who | Effect |
|---|---|---|
| Remove from school | School admin (their school only) | Deletes the membership only. The account and other schools are untouched |
| Add back to school | School admin | Self-service restore of someone they removed: "Add staff member" with the same email re-links the existing account instead of failing |
| Delete account | Support (SUPER_ADMIN) | Soft delete (`deleted_at`): locked out everywhere, sessions ended |
| Delete school | Support (SUPER_ADMIN) | Soft delete (already exists) |
| Restore account / school | Support (SUPER_ADMIN), within **6 months** | Clears `deleted_at`, reactivates |
| Permanent closure | Automatic, after 6 months | `closed_at` set; restore refused for good. **All records kept**; a closed user's email moves to `closed_email` so the address can be reused |

**Backend**
- [x] `DELETE /users/:id/membership` (school admin, own school): remove the person from the school. Refuse removing **yourself** or the school's **last admin**
- [x] `DELETE /users/:id` becomes **SUPER_ADMIN only**, with a required `reason`
- [x] Adding staff with an email that already has an active account **links** that account to the school (and emails them) instead of returning "already exists". A deleted account still returns "Contact support to restore it"
- [x] School admins can no longer change `isActive` on their school (SUPER_ADMIN only)
- [x] New fields on `User` and `School`: `deleted_by`, `deletion_reason`; and an `AccountLifecycleEvent` log: entity (user/school), id, action (`REMOVED_FROM_SCHOOL` | `DELETED` | `RESTORED` | `PURGED`), actor, reason, ticket number, created_at
- [x] `GET /admin/deleted/users` and `GET /admin/deleted/schools` (SUPER_ADMIN): deleted in the last 6 months, with days left to restore
- [x] `POST /admin/users/:id/restore` and `POST /admin/schools/:id/restore` (SUPER_ADMIN): require a `reason` and optional `ticketNumber`; refuse after 6 months
  - **User:** clear `deleted_at`, set active, and send a **set-password email** (the old password can't be used). Memberships removed separately are not brought back
  - **School:** clear `deleted_at`, set active, email its admins that access is back
- [x] ~~Purge job~~ → **Close job** (decided 2026-11-29: records must not be erased). Daily, with the chat retention job: users and schools deleted more than 6 months ago get `closed_at` and can never be restored; everything else is kept. For users the email moves to `closed_email` (placeholder in `email` so the address can be reused), the password is replaced with a random one, tokens are cleared and sessions end. Logged as `CLOSED`. Migration `20261129160000_account_closed_state` (applied)
- [x] Closed accounts and schools are left out of the Deleted lists; restore refuses them even if the 6-month date calculation would allow it
- [x] Tests: last-admin and self-removal blocked; removal leaves other schools intact; only SUPER_ADMIN deletes and restores; restore refused after 6 months; restored user must set a new password

**Support process for a restore request**
1. The person (or the school) contacts support. In the app the assistant opens an `ACCOUNT` ticket.
2. Support verifies: for a **user**, an admin of their school confirms; for a **school**, the director or the signatory recorded when the school accepted the terms.
3. Support opens **Deleted users / Deleted schools**, clicks **Restore**, and enters the reason and ticket number.
4. The user gets a set-password email; school admins get an "access restored" email. Support replies on the ticket and resolves it.
5. After 6 months: "This account was permanently deleted and can't be restored." Support can help set up a new account.

**Frontend (Asset-Manager)**
- [x] System Users → Staff: **Remove from school** (confirm dialog; disabled for yourself and the last admin)
- [x] Super admin: **Deleted users** and **Deleted schools** pages with days left and **Restore** (reason + ticket number)
- [x] Help articles: "How to remove a staff member", "How to add back someone you removed", "What to do if your account was deleted"

**Built 2026-11-29** (backend `src/account-lifecycle/`, frontend Asset-Manager `StaffTab.tsx`, `pages/DeletedAccounts.tsx`)
- Migration `20261129150000_account_lifecycle` (applied): `deleted_by` + `deletion_reason` on `User` and `School`; `AccountLifecycleEvent` log (`REMOVED_FROM_SCHOOL`, `ADDED_TO_SCHOOL`, `DELETED`, `RESTORED`, `CLOSED`; `PURGED` is no longer used)
- Removing someone also ends their sessions, and the per-request token check now requires staff to **still be a member** of the school in their token (so a removed person's old token stops working at once)
- `DELETE /schools/:id` now needs a reason and records who deleted it
- **Daily job runs on Vercel Cron** (`vercel.json`, 02:00 UTC = 05:00 Kampala) calling `GET /api/internal/jobs/daily-cleanup`, protected by `CRON_SECRET`
- Roles are per account: adding back someone with a different role than their account has is refused with an explanation
- New help articles 62–64; 60 updated. 102/102 backend tests, 23/23 frontend tests
- [x] Set `CRON_SECRET` in the Vercel project (done by you, 2026-11-29)
- [ ] Check the first run in Vercel's Cron logs after the next deploy (response shows `usersClosed`, `schoolsClosed`, `chatsDeleted`)
- [ ] Manual check in the app: remove a teacher, add them back, delete and restore an account as support

## Phase 2c: Roles per school
A person can have a different role at each school (e.g. teacher at one, admin at another). Decided and built 2026-11-29.
- [x] `SchoolAdmin.role` (the membership table now holds each person's role **at that school**); migration `20261129180000_membership_role` (applied; every membership kept the role it had). `User.role` stays the account's home role (support, and self-registered admins before they create a school)
- [x] **The role for a request is the role at the school it acts in**: `JwtStrategy` picks the school from the route (`:schoolId`), query (`?schoolId=`), body, the `X-School-Id` header (sent by the app for the selected school), then the token, and uses that membership's role, so `@Roles` checks it. Not a member there → no school context
- [x] **No cross-school use of a higher role:** a request context (`common/request-context.ts`) records the acting school; every service membership check (`assertActingSchool`) refuses records of a different school (stops "admin at A, teacher at B" editing B's records while acting as A)
- [x] Adding and adding back staff set the membership role; the old "one role across all schools" rule is gone
- [x] **Edit role:** `PATCH /users/:id/membership` (school admins); not for yourself, never demotes the last admin; logged as `ROLE_CHANGED`. Buttons on Staff and School Admins tabs
- [x] Admin lists, the last-admin rule, dashboard admin count and support's restore emails use the membership role; the login school list returns `schoolRole` per school
- [x] Frontend: `useCurrentRole()` = role at the selected school; menu, page access and buttons use it; switching school reloads cached data
- [x] Tests: 119 backend (12 new: role per school, acting school, change role), 23 frontend; help articles 00, 04, 63 updated, 66 new
- [ ] Manual check: one person as teacher at school A and admin at school B; switch schools and confirm the menu and actions change

## Phase 3: Backend (`src/assistant/`, `src/support/`)
- [x] `npm install @anthropic-ai/sdk`; add `ANTHROPIC_API_KEY` to `.env` / `.env.example` (server only, never sent to the frontend)
- [x] `AssistantModule`
  - `POST /assistant/conversations`: start a conversation
  - `GET /assistant/conversations`: the current user's conversations
  - `GET /assistant/conversations/:id/messages`: history (only your own conversations, within the current tenant)
  - `POST /assistant/conversations/:id/messages`: send a question; **streams** the answer with Server-Sent Events
  - `POST /assistant/messages/:id/feedback`: thumbs up/down
- [x] `AssistantService`
  - System prompt = role + rules + all help articles (stable, `cache_control`), then per-request: user role and current page
  - Call `client.messages.stream({ model: "claude-haiku-5-5", max_tokens: 2048, … })`; send text deltas to the client; save the final message and its token usage
  - Send the last ~20 messages of the conversation as history
  - Tool loop: if the model calls `create_support_ticket`, create the ticket, return `{ ticketNumber }` as the tool result, and let the model finish its reply
  - Handle `stop_reason` (`refusal`, `max_tokens`) and SDK errors (`RateLimitError`, `APIConnectionError`…) with a friendly message, and create a ticket if the API is down
- [x] `SupportModule`
  - `SupportTicketsService.create()`: saves the ticket, then emails `SUPPORT_EMAIL` (`info.atomsoftware@gmail.com`) via `EmailService` with the ticket number, school, user, category, description and the chat transcript. If the email fails, the ticket is still saved (log the error and retry later)
  - `GET /support/tickets`: a school's own tickets (SCHOOL_ADMIN sees all of the school's; others see their own); SUPER_ADMIN sees every school's
  - `GET /support/tickets/:id`, `POST /support/tickets` (manual ticket without chat)
  - `PATCH /support/tickets/:id`: SUPER_ADMIN updates status and adds a reply; the user who opened it gets an email update
  - `TicketComment` model (ticketId, authorId, body, createdAt) for replies
- [x] Guards: `JwtAuthGuard` + `TenantGuard` + `RolesGuard`; chat only for SCHOOL_ADMIN, TEACHER and BURSAR acting in a school
- [x] **Retention job:** a daily scheduled job (`@nestjs/schedule`) deletes chat conversations (and their messages and feedback) whose last activity is over **12 months** old; tickets keep their own text, with `conversation_id` set to null
- [x] Abuse guard: 30 questions/user/hour (counted in the database, so it works across Vercel instances; no throttler) and a 1,000-character limit per question
- [x] Unit tests: prompt builder (stable output), tool handling, tenant isolation of conversations, ticket creation (135 backend tests pass)
- [ ] Live check: `npx tsx scripts/smoke-assistant.ts "question"`. **Blocked:** the Anthropic account has no API credit ("credit balance is too low"); add credit, then run it

**Built (2026-11-29):**
- `src/assistant/prompt.ts`: system prompt (rules + all articles, cached as one block; role, school and page in a second block), `create_support_ticket` tool (`strict`), input validation, history builder
- `src/assistant/assistant.service.ts` + controller: conversations and messages are always filtered by your user **and** the school you're acting in. `POST /assistant/conversations/:id/messages` checks access and the limit and saves the question first, then streams SSE events: `text`, `ticket` (number), `done` (message ids), `error`. Tool loop up to 3 turns; at most one ticket per question; school and user for the ticket come from the request, never the model. Token usage and tool calls are saved on the answer
- Errors: rate limit gives "busy, try again"; any other API failure (outage, bad key, no credit) opens a ticket with the question so nothing is lost. `refusal` and `max_tokens` give a friendly note
- `src/support/`: ticket create + email to `SUPPORT_EMAIL` (default info.atomsoftware@gmail.com) with the last 20 chat messages; failed emails retried by the daily cleanup job. `GET/POST /support/tickets`, `GET /support/tickets/:id`, `PATCH /support/tickets/:id` (support: status, reply, internal note; the person who opened it is emailed for public replies and status changes)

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
- [x] **Support pages:** "My tickets" list and ticket detail with replies; SUPER_ADMIN view of all tickets with status change and reply
- [x] `ChatLauncher`: a floating "Ask Atom" button on every page once the user is logged in (hidden for parents/students)
- [x] `ChatPanel`: message list, input, typing indicator, streaming text (read SSE with `fetch` + `ReadableStream`, using the JWT and tenant header from `services/api.js`)
- [x] Render Markdown in answers; turn `route` links into in-app navigation
- [x] Send the current route with each question
- [x] Past conversations list; "New chat" button
- [x] 👍/👎 on each answer
- [x] Ticket confirmation card: "Ticket #123 shared with support"
- [ ] *(With Phase 3b; Markdown tables already render)* Data answers: Markdown tables, "Download PDF / CSV" buttons for task results, and a small "Looked up: results for S2, Term 1" note showing which tools ran
- [x] Suggested starter questions (e.g. "How do I add a student?", "How do I generate report cards?")

**Built (2026-11-29), Asset-Manager:**
- `components/chat/ChatLauncher.tsx`: "Ask Atom" button bottom-right for School Admins, Teachers and Bursars with a school selected (not support, parents or students). The panel has starter questions per role, streaming answers with a typing indicator, 👍/👎, a ticket card linking to Support, past chats and New chat. Enter sends, Shift+Enter adds a line, 1,000-character limit. Switching school starts a fresh panel
- `lib/chat-stream.ts`: reads the SSE stream with `fetch` + `ReadableStream` (JWT and `X-School-Id` from the API client)
- `lib/chat-markdown.ts` + `ChatMarkdown.tsx`: a small Markdown parser that returns data, not HTML (no injected markup). In-app links (`/students`) navigate inside the app; only http(s) and mailto links are allowed otherwise
- `pages/Support/`: tickets list with status filter and "New ticket"; ticket detail with replies. Support (SUPER_ADMIN) sees every school's tickets and can change status, reply or add an internal note. "Support" is in the menu for all staff
- Tests: SSE parsing across chunks, link safety, Markdown lists and tables (28 frontend tests pass)
- [ ] Manual check in the browser (needs Anthropic API credit for real answers; without it, questions become support tickets)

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
- 2026-11-29: Phase 4 built (chat panel and Support pages).
- 2026-11-29: Phase 3 built (assistant + support backend); live check waits for API credit.
- 2026-11-29: Phase 2c built: roles are per school, with Edit role.
- 2026-11-29: Changed: after 6 months accounts and schools are **closed, not erased** (`closed_at`; records kept). CRON_SECRET set in Vercel.
- 2026-11-29: Phase 2b built: remove/add back, support delete/restore within 6 months, daily purge (users) and chat retention via Vercel Cron. Migration applied. School purge waits on a decision about which records to keep.
- 2026-11-29: Decided: school admins only remove from their school; support deletes and restores; 6-month restore window; admins add back people they removed. New Phase 2b.
- 2026-11-29: Phase 2 done: migrations applied; chats kept 12 months; users and schools soft-deleted. 81/81 tests pass.
- 2026-11-29: Phase 2 schema and migration written (not applied yet). 77/77 tests pass.
- 2026-11-29: Decided: OK to send student data to Anthropic once disclosed in the terms (new TERMS_AND_CONDITIONS_PLAN.md); no teacher-to-class assignments; Haiku 5.5 only.
- 2026-11-29: Scope widened: answer data questions and run read-only tasks (new Phase 3b). Report card, statement, dashboard and billing report services checked: no DB writes.
- 2026-11-29: Phase 1 drafted: 27 help articles + build script and tests. Waiting on the human check against the live app.
- 2026-11-29: Phase 0 complete: frontend role UI and button hiding done; migration applied. Next: Phase 1 (help articles).
