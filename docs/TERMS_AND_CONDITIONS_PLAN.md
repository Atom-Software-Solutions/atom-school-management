# Terms & Conditions — Implementation Plan

> **Progress: 53%** · 26 of 49 tasks done · auto-updated by `npm run plans:progress`

> Record, in a way we can prove later, that each **school** has agreed to Atom's terms before using the
> system, and that each **user** has agreed before their first use. Re-ask when the terms change.

**Status:** Planning · **Last updated:** 2026-11-29 · **Repos:** atom-school-management (backend), Asset-Manager (frontend)

> ⚠️ This plan covers the software. **Atom drafts the documents**; a review by a lawyer familiar with
> Uganda's **Data Protection and Privacy Act, 2019** and its **2021 Regulations** is still recommended before v1.

## Why now
- The "Ask Atom" assistant will send student data (names, marks, fee balances) to **Anthropic** (Claude API) to answer questions. Schools must be told and must agree before that's switched on ([SYSTEM_CHAT_PLAN.md](./SYSTEM_CHAT_PLAN.md), Phase 3b).
- Schools hold personal data about children and parents. Under the Act the **school is the data controller** and **Atom is its data processor**, so we need a written processing agreement with every school.
- Today nothing records that anyone agreed to anything.

## Decisions (2026-11-29)
| Topic | Decision |
|---|---|
| Who accepts for a school | The School Admin who creates the school, confirming they're authorised to accept for it |
| Who accepts as a user | Every user (admin, teacher, bursar), at first login or activation |
| What a "version" is | Each document has numbered versions; acceptance is recorded against an exact version |
| Changes to terms | **Material** change: everyone must accept again before continuing. **Minor** change: show a notice; no re-acceptance |
| AI disclosure | Anthropic is listed as a sub-processor; the assistant's data features stay off for a school until it has accepted a version that lists it |
| Drafting | **Atom drafts the documents** (target date to be set later) |
| PDPO registration | Not registered yet; **Atom will register soon**. Must be done before v1 goes live (Phase 8) |
| Existing schools | **1-month grace period**: banner for school admins, then access is blocked until accepted |
| Parents / guardians | **Never log in** to this app, so no parent-facing terms. Their data is covered by the school's DPA |

## Open questions
- [ ] Target date for the drafts (skipped for now)

---

## The documents
| Document | Who agrees | What it covers |
|---|---|---|
| **Terms of Service** | School (via its admin) | Subscription, fees, acceptable use, liability, suspension and termination, governing law (Uganda) |
| **Data Processing Agreement (DPA)** | School | School = controller, Atom = processor; what data, why, security, breach notice, deletion/return at the end, **sub-processor list** |
| **Privacy Policy** | Shown to everyone | What Atom collects about users, why, how long, rights (access, correction, deletion) and how to use them |
| **Acceptable Use Policy** | Every user | Keep passwords private, only use data for school work, no sharing exports, report misuse |
| **Sub-processor list** | Part of the DPA | Neon (database), Vercel (hosting), the email provider, **Anthropic (AI assistant)**; where each processes data |

Schools also promise in the DPA that they have a lawful basis (and parental consent where needed) for the student and guardian data they put into Atom. Parents and guardians never log in to Atom, so they have no account-level terms; the school is responsible for informing them.

---

## Phase 1: Data model (Prisma, new `legal_mgt` schema)
- [x] `LegalDocument`: id, type (`TERMS_OF_SERVICE` | `DPA` | `PRIVACY_POLICY` | `ACCEPTABLE_USE`), version (e.g. `2026-12-01`), title, content (Markdown), content hash, `is_material` (does it need re-acceptance), `published_at`, `effective_at`
- [x] `SchoolAgreement`: school_id, document_id, accepted_by (user id), signatory name and title ("Director", "Head Teacher"), confirmed authority (bool), accepted_at, IP address, user agent
- [x] `UserAgreement`: user_id, document_id, school_id (context it was accepted in), accepted_at, IP address, user agent
- [x] Records are **append-only**: never updated or deleted, so they stand as evidence (unique on school/user + document)
- [x] Migration: hand-written or `prisma migrate diff` **without** `2>&1`; grep the SQL before deploying
- [x] Seed version 1 of each document (placeholder text until the lawyer's version is ready)

**Built (2026-11-30):**
- Migration `20261130090000_legal_agreements` applied to Neon (no drift): `legal_mgt` schema with `LegalDocument`, `SchoolAgreement`, `UserAgreement`, and `School.terms_deadline` for the grace period
- `LegalDocument` also has `change_summary` ("What changed") and `subprocessors` (the DPA's list, so the assistant can check "lists Anthropic"). A version with no `published_at` is a draft and isn't required yet
- **Append-only, enforced by the database:** triggers refuse any UPDATE or DELETE on agreements (the only allowed change is clearing `accepted_by` if a user record is ever removed; the signatory name and title stay). Foreign keys are `RESTRICT`, so a school or user with agreements can't be hard-deleted
- **Drafts written by Atom** in `docs/legal/` (Terms of Service, DPA with sub-processor list incl. Anthropic, Privacy Policy, Acceptable Use Policy), version `2026-12-01`. Items in [square brackets] must be filled in (company name, address, PDPO number, hosting regions, email provider, retention of closed records). `npm run legal:seed` loads them as **drafts**; it never changes a published version
- Tests: every document type present, the DPA lists Anthropic, retention rules stated, stable content hashes

## Phase 2: Backend (`src/legal/`)
- [x] `GET /legal/documents/current`: public; latest version of each document (for the public pages and the sign-up form)
- [x] `GET /legal/status`: for the logged-in user: what they and their school still need to accept
- [x] `POST /legal/school-acceptance`: School Admin of that school only; body: document versions, signatory name and title, authority confirmation; records IP and user agent
- [x] `POST /legal/user-acceptance`: any logged-in user; body: document versions
- [x] Reject an acceptance for anything other than the **current** version (stops replays of old forms)
- [x] **`TermsGuard` (global):** if the school or user has an outstanding *material* document, return `403` with code `TERMS_NOT_ACCEPTED` and what's missing. Allowed without acceptance: auth (login, logout, password reset, verification), `/legal/*`, the user's own profile
- [x] `LegalService.schoolHasAccepted(schoolId, requirement)`, used by other features (e.g. the assistant checks "DPA version lists Anthropic")
- [x] Super admin: `GET /admin/legal/acceptances?schoolId=` and a CSV export (evidence on request)
- [x] Tests: guard blocks and allows the right routes; only that school's admin can accept for it; stale versions rejected; records can't be changed

**Built (2026-11-30):**
- `src/legal/legal.logic.ts` (pure rules, tested): the **current** version of each document is the newest in effect; the **required** one is the newest *material* version, so accepting it or anything later satisfies it, and a minor update only gives a notice
- **Grace period is worked out, not stored:** a school or user that existed before the required version took effect has **1 month from its effective date**; one created later has none (it accepts at sign-up). `School.terms_deadline` is only an extension support can set. So publishing a version starts everyone's grace automatically, and a material update starts a new month
- **The check runs in `JwtStrategy`**, not a global guard (global guards run before the user is known). It uses the role at the acting school. Open while blocked: `/auth/*`, `/legal/*`, `/support/tickets`. Support (SUPER_ADMIN) never has to accept. The `403` body has `error.reason: "TERMS_NOT_ACCEPTED"` and `error.details` (`school`, `user`, `canAcceptForSchool`), and tells teachers and bursars that their School Admin must accept
- No published documents = no checks and no database queries (published versions are cached for a minute)
- Acceptances are idempotent; the School Admin gets an email copy (document versions and time)
- `GET /admin/legal/acceptances` and `/admin/legal/acceptances.csv` (with content hash, IP and user agent; CSV cells are protected against formula injection)
- 165 backend tests pass

## Phase 3: School-level acceptance (tenant onboarding)
- [x] **Create School** page (Asset-Manager `CreateSchool.tsx`): add a final section before **Create School**:
  - Links to the Terms of Service, DPA (with sub-processor list) and Privacy Policy (open in a new tab)
  - Signatory **name** and **title**
  - Checkbox: "I am authorised to accept these terms on behalf of [School Name]"
  - Checkbox: "I have read and accept the Terms of Service and Data Processing Agreement"
  - **Create School** stays disabled until both are ticked
- [x] Backend: `POST /schools` creates the school and the `SchoolAgreement` rows in **one transaction**, so a school can't exist without them
- [x] Email the admin a copy (document versions + time accepted) for their records
- [x] **Existing schools (1-month grace period):** when v1 is published, each existing school gets a deadline of publish date + 1 month (`SchoolAgreementDeadline`, or a `terms_deadline` on the school). Until then, school admins see a banner "Please review and accept Atom's terms by [date]" linking to the "Review and accept" screen (same fields as Create School), and everything keeps working. Email the admins at publish, 7 days before and on the deadline
- [x] After the deadline, `TermsGuard` blocks the school: admins get the full-page "Review and accept" screen; teachers and bursars see "Your school admin needs to accept Atom's terms before you can continue"
- [x] New schools get no grace period: they accept on the Create School page
- [ ] *(Check ready: `LegalService.schoolHasAccepted(schoolId, "DPA", "Anthropic")`; wired in with chat Phase 3b)* **AI features gate:** the assistant's data tools turn on only when the school's accepted DPA version lists Anthropic

**Built (2026-11-30):**
- **Backend:** `POST /schools` takes `terms` (document ids, signatory name and title, authority). Once the school documents are published it's **required**, and the school, its trial and its agreements are created in **one transaction**; the admin gets an email copy. Before publication nothing changes. `LegalService.validateSchoolAcceptance` / `recordSchoolAcceptance` are shared with "Review and accept"
- **Grace for existing schools needs no stored deadline:** it's worked out from the effective date (Phase 2), so there's no deadline to set when publishing; `terms_deadline` is only for extensions
- **Reminder emails** to School Admins from the daily job: on the day the terms take effect, 7 days before the deadline, and on the deadline day (`reminderKind`, counted in whole UTC days so each goes once)
- **Frontend (Asset-Manager):**
  - `components/legal/SchoolTermsFields.tsx`: document links (full text in a dialog), "What changed", signatory name and title, the two checkboxes. Used on **Create School** (button disabled until complete) and on "Review and accept"
  - `components/legal/TermsGate.tsx` wraps every page: School Admins see an amber banner with the deadline and **Review and accept** during grace; after it, admins get the full-page "Review and accept", teachers and bursars a "your School Admin needs to accept" message
  - Any request refused with `TERMS_NOT_ACCEPTED` makes the gate refresh at once (`atom:terms-required` event from the API client)
- Tests: 168 backend, 31 frontend
- [ ] Manual check after publishing a test version: Create School with terms; an existing school sees the banner, then the block after the deadline (use `terms_deadline` or a past effective date on a test database)

## Phase 4: User-level acceptance (first login / activation)
> **Status (2026-12-02):** built, not yet checked in the browser. Backend: `validateUserAcceptance` / `recordUserAcceptance` in `LegalService`; `legalDocumentIds` on `POST /auth/register` and `POST /auth/reset-password`. Frontend: `UserTermsField`, `TermsGate` (banner + "Before you continue"), Register, Set New Password.
> **Decision:** the set-password email link carries `&invite=1`, so Set New Password shows the checkbox for invited staff. The backend records the acceptance if given but doesn't require it there: invite links sent before this change can't show the checkbox, and anyone who hasn't accepted gets "Before you continue" after signing in. Register does require it.
> **Decision:** the school's terms come first. A user whose school is blocked sees the school screen; their own terms wait until the school has accepted.
- [x] **New staff (activation):** on the **Set New Password** page they reach from the welcome email, add a checkbox "I accept the Acceptable Use Policy and have read the Privacy Policy" (with links). Record the `UserAgreement` together with the new password
- [x] Existing users get the same 1-month grace period as their school (banner first, then the screen below)
- [x] **First login (anyone without a record, including existing users):** after login, a full-page "Before you continue" screen with the documents and an **Accept and continue** button. Declining logs them out
- [x] The frontend reads `GET /legal/status` after login and on any `TERMS_NOT_ACCEPTED` response, and shows the right screen instead of the page
- [x] Self-registered admins accept the user-level documents on the **Register** page (checkbox), then the school documents on **Create School**
- [ ] Manual check on the test database: invite a teacher and set the password with the box ticked; sign in as a user with no record (sees "Before you continue"); Decline signs out; Register with and without the box

## Phase 5: Changing the terms
- [ ] Publishing a new version (super admin only, at first via a seed/script; later a small admin page): choose material or minor, set an effective date
- [ ] **Material:** from the effective date, `TermsGuard` asks again (schools that haven't accepted by then get the same 1-month grace period as v1, counted from the effective date) (school documents → school admin; user documents → each user). Email school admins **at least 30 days before**, with a summary of what changed
- [ ] **Minor:** dismissible banner "We've updated our Privacy Policy" with a link; no re-acceptance
- [ ] Show "What changed" on the acceptance screen (summary written when publishing)
- [ ] Adding a sub-processor (e.g. a new AI provider) counts as **material** for the DPA

## Phase 6: Public pages and footer
- [ ] Public routes `/terms`, `/privacy`, `/dpa`, `/acceptable-use`, `/subprocessors` rendering the current version (and a list of previous versions)
- [ ] Links in the login page footer, the app footer and every email
- [ ] **My agreements** under the user menu: what you (and, for admins, your school) accepted and when, with a download

## Phase 7: Data rights and the end of a contract
These are promises the documents will make; the app must be able to keep them.
- [ ] **Access / correction:** admins can already edit student and guardian records. Parents don't use Atom, so their requests go through the school; the DPA says Atom helps the school answer them
- [ ] **School export:** super admin can export all of a school's data (CSV/ZIP) when a contract ends
- [ ] **Deletion and closure:** a deleted school or user can be restored for **6 months**; after that it is **permanently closed**: it can never be restored, but its records are **kept** (decided 2026-11-29: no erasing). The DPA and Privacy Policy must say this plainly: what is kept, why (records, audit, legal obligations), for how long, and how a school can ask for erasure if it has a legal right to it. Job: chat plan, Phase 2b
- [ ] **Breach notice:** an internal runbook for telling affected schools and the PDPO without delay
- [ ] **AI data:** the Privacy Policy states that assistant chats are kept for **12 months** and then deleted (decided 2026-11-29; job in the chat plan, Phase 3)
- [ ] **Soft-deleted and closed users and schools:** the Privacy Policy and DPA state that deleted accounts are restorable for 6 months and then closed with their records kept. Check this against the Act's limits on keeping personal data longer than needed (a retention period for closed records may still be required)

## Phase 8: Testing and rollout
- [ ] End-to-end: new school sign-up → acceptance stored; new teacher activation → acceptance stored; publish a material version → both are asked again; declining logs out
- [ ] Check old schools and users get the first-login screen exactly once
- [ ] Atom finalises the text (lawyer review recommended) before version 1 goes live
- [ ] **Atom registered with the PDPO** before version 1 goes live (the documents will state the registration)
- [ ] Roll out: publish v1 → 1-month grace period with banners and reminder emails → schools that haven't accepted are blocked → turn on the assistant's data tools school by school as they accept

## Progress Log
- 2026-11-30: **Test version 2026-11-30 published** (development database only): Terms of Service and DPA, effective now; existing schools have until about 2026-12-29. User documents (AUP, Privacy Policy) stay drafts until Phase 4 is built. Production will publish a new version. Scripts: `npm run legal:seed`, `npm run legal:publish -- --version <v> --types A,B [--effective <date>]`.
- 2026-11-30: Phase 3 done: terms on Create School, banner and block screen, reminder emails.
- 2026-11-30: Phase 2 done: status, acceptance endpoints, the check on every request, evidence export.
- 2026-11-30: Phase 1 done: data model, append-only triggers, first drafts of the four documents loaded as drafts.
- 2026-11-29: Decided: Atom drafts the documents (date later); PDPO registration coming soon (required before v1); 1-month grace period for existing schools; parents never log in.
- 2026-11-29: Plan created. Triggered by the decision to let the chat assistant send school data to Anthropic.
