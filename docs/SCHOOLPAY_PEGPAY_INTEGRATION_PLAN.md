# Implementation Plan - SchoolPay & PegPay Integration

> **Progress: 0%** · 0 of 60 tasks done · auto-updated by `npm run plans:progress`

Bring fee payments that parents make through **SchoolPay** or **PegPay** into Atom automatically, so a school that already uses one of them does not have to re-key payments at the bursar's desk.

## Table of Contents
- [Goal and scope](#goal-and-scope)
- [How the providers work](#how-the-providers-work)
- [Design](#design)
- [Phase 0: Vendor onboarding](#phase-0-vendor-onboarding)
- [Phase 1: Data model](#phase-1-data-model)
- [Phase 2: Provider-neutral ingestion core](#phase-2-provider-neutral-ingestion-core)
- [Phase 3: SchoolPay adapter](#phase-3-schoolpay-adapter)
- [Phase 4: PegPay adapter](#phase-4-pegpay-adapter)
- [Phase 5: Reconciliation and unmatched payments](#phase-5-reconciliation-and-unmatched-payments)
- [Phase 6: School admin UI](#phase-6-school-admin-ui)
- [Phase 7: Pilot and rollout](#phase-7-pilot-and-rollout)
- [Testing strategy](#testing-strategy)
- [Risks and open questions](#risks-and-open-questions)

---

## Goal and scope

**In scope**
- A school enables **one or both** providers in its settings and enters its own credentials.
- Payments made on the provider are recorded as Atom `Payment`s against the right student and invoice, with a receipt number, exactly once.
- Payments Atom cannot match go to an "unmatched" queue that the bursar resolves.
- A daily reconciliation compares the provider's totals with Atom's and flags differences.
- Reversals on the provider side reverse the Atom payment.

**Out of scope (for now)**
- Atom collecting money itself (Atom never holds funds; the school's provider account does).
- Paying Atom's SaaS subscription through these providers.
- Payouts, settlements to the school's bank, provider commission accounting.

**Success measure:** at a pilot school, ≥ 98% of provider payments land on the right invoice without bursar action, and the daily reconciliation shows zero unexplained difference for 2 consecutive weeks.

---

## How the providers work

> Endpoint names, auth and payloads below must be confirmed against each vendor's current integration documents in Phase 0. Nothing here should be coded before that.

### SchoolPay
- The school registers students on SchoolPay; each student gets a **SchoolPay payment code**. Parents pay with that code via mobile money, bank, or agents.
- Integration for a school's own system is per school: a **school code** plus an **API password/secret**.
- Two ways to get payments:
  1. **Pull** – a "sync transactions" call for a date (or date range), signed with a hash of school code + date + secret.
  2. **Push** – an instant payment notification (webhook) to a URL the school registers, where available.
- We plan to use **push for speed and pull as the safety net** (pull also covers downtime and backfill).
- Student matching key: the SchoolPay payment code (and/or the school's registration number they sent to SchoolPay).

### PegPay
- PegPay is an aggregator: banks, mobile money and agents send fee payments to the school through PegPay.
- Typical biller flow, which needs Atom to **answer** PegPay:
  1. **Validate** – PegPay asks "who is student X?"; Atom returns the name, class and outstanding balance (or "not found").
  2. **Notify / post** – PegPay sends the completed payment; Atom must acknowledge it (and must be idempotent on retries).
  3. **Status / query** – PegPay (or Atom) can check a transaction's status.
- Auth is usually per-biller credentials and/or request signing, possibly IP allow-listing. PegPay may require a **test (UAT) certification** before going live.
- Student matching key: Atom's `student_no` (what the parent types at the bank/agent).

---

## Design

```
 SchoolPay ──push──▶ POST /integrations/schoolpay/:schoolKey/notify ─┐
 SchoolPay ◀─pull── cron: sync transactions per school ──────────────┤
 PegPay ──▶ POST /integrations/pegpay/:schoolKey/validate (lookup) │
 PegPay ──▶ POST /integrations/pegpay/:schoolKey/notify ───────────┤
                                                                    ▼
                       ProviderTransaction (raw, unique per provider+txn id)
                                                                    │ match student, pick invoice
                                                                    ▼
                    PaymentsService.recordExternal()  ──▶ Payment + receipt
                                                                    │ no match
                                                                    ▼
                                                  Unmatched queue (bursar resolves)
```

Key decisions:
- **Adapter per provider** behind one interface (`PaymentProviderAdapter`: `verifyRequest`, `parseNotification`, `fetchTransactions`, `validateStudent`). The rest of the pipeline knows nothing provider-specific.
- **Store the raw transaction first, then process.** `ProviderTransaction` is written before any business logic and is unique on `(provider, provider_txn_id)`, so retries and pull/push overlap cannot double-record.
- **Reuse the billing module.** Recording goes through `PaymentsService` (same locking, invoice recalculation and receipt numbering as manual payments in [payments.service.ts](../src/billing/payments.service.ts)) via a new `recordExternal` entry point that does not need a logged-in user.
- **Invoice allocation:** if the payment names an invoice, use it; otherwise apply to the student's **oldest open invoice**, splitting across invoices if it overpays. Leftover becomes student credit (or an unmatched item if credit is not supported yet — see open questions).
- **Credentials are per school, encrypted at rest** (AES-GCM with a key from env), never returned by the API after saving.
- **Webhook URLs carry a non-guessable per-school key**, not the school id, and every request is verified (signature/secret, plus IP allow-list where the vendor publishes IPs).

---

## Phase 0: Vendor onboarding
**Duration:** 1–3 weeks (mostly waiting on vendors; run in parallel with Phase 1–2)

**Tasks:**
- [ ] Get SchoolPay's school-integration API document and a sandbox/test school code
- [ ] Get PegPay's biller integration document, UAT credentials and certification checklist
- [ ] Confirm for each: auth/signing method, webhook availability, retry policy, reversal handling, IP ranges, rate limits
- [ ] Agree who registers Atom's endpoint URLs with each vendor (Atom or each school)
- [ ] Confirm the commercial/contract side: does Atom sign as an integrator, or does each school authorise Atom?
- [ ] Identify a pilot school for each provider and get their written consent to connect
- [ ] Update this plan's "How the providers work" section with confirmed details

---

## Phase 1: Data model
**Duration:** 2–3 days

**Tasks:**
- [ ] `PaymentIntegration` (payment_mgt): `school_id`, `provider` (SCHOOLPAY | PEGPAY), `enabled`, `credentials_encrypted`, `webhook_key` (unique), `last_synced_at`, `settings` JSON; unique on `(school_id, provider)`
- [ ] `ProviderTransaction` (payment_mgt): `provider`, `provider_txn_id`, `school_id`, `student_ref`, `amount`, `currency`, `paid_at`, `payer_name`, `payer_phone`, `channel`, `raw` JSON, `status` (RECEIVED | RECORDED | UNMATCHED | IGNORED | REVERSED | ERROR), `payment_id?`, `error?`; unique on `(provider, provider_txn_id)`
- [ ] `StudentProviderRef`: maps a student to their provider code (e.g. SchoolPay payment code); unique on `(school_id, provider, external_ref)`
- [ ] Allow `SCHOOLPAY` and `PEGPAY` as `payment_method` values in [billing.constants.ts](../src/billing/billing.constants.ts)
- [ ] Add `source` (MANUAL | SCHOOLPAY | PEGPAY) to `Payment` so reports can split by channel
- [ ] Migration — generate with `prisma migrate diff` **without** `2>&1`, grep the SQL for CLI noise, apply to the test DB first
- [ ] Credential encryption helper + `PAYMENT_CREDENTIALS_KEY` env var (documented in LOCAL_SETUP and Vercel)

---

## Phase 2: Provider-neutral ingestion core
**Duration:** 4–5 days

**Tasks:**
- [ ] New `src/payment-integrations/` module with `PaymentProviderAdapter` interface and a registry
- [ ] `IngestionService.ingest(tx)`: insert `ProviderTransaction` (ignore duplicates), then process in its own DB transaction
- [ ] Student matching: `StudentProviderRef` → `student_no` → `reg_no`, scoped to the school; never match across schools
- [ ] Invoice allocation logic as a pure, unit-tested function (like `payment.logic.ts`): named invoice → oldest open → split → remainder
- [ ] `PaymentsService.recordExternal()`: system actor, uses provider txn id as `idempotency_key` and `reference`, sets `received_at` = provider `paid_at`
- [ ] Reversal handling: provider reversal → `PaymentsService.reverse()` with reason "Reversed by <provider>"
- [ ] Amount/currency guards: reject non-UGX or non-positive amounts to the unmatched queue with a reason
- [ ] Structured logs + an audit row for every request received (accepted or refused)
- [ ] Guardian SMS/email receipt on recorded payment (reuse existing messaging, respect school's settings)

---

## Phase 3: SchoolPay adapter
**Duration:** 3–4 days

**Tasks:**
- [ ] Request signing / verification per SchoolPay docs
- [ ] `fetchTransactions(school, date)` for the pull API, with paging if any
- [ ] Notification endpoint `POST /integrations/schoolpay/:webhookKey/notify` (public, no JWT, verified by signature)
- [ ] Map SchoolPay fields → `ProviderTransaction`
- [ ] Scheduled sync: every 15 min for today, plus a nightly re-pull of the previous 3 days (Vercel Cron → protected endpoint, one school at a time, respects rate limits)
- [ ] Backfill command: pull a date range for a newly connected school (dry-run mode shows what would be recorded)
- [ ] Import/link students' SchoolPay payment codes (CSV upload, and from SchoolPay's student list API if offered)
- [ ] Contract tests against recorded sample payloads

---

## Phase 4: PegPay adapter
**Duration:** 4–5 days (+ vendor certification time)

**Tasks:**
- [ ] Request verification per PegPay docs (credentials/signature, IP allow-list)
- [ ] Validate endpoint: return student name, class and outstanding balance; "not found" for unknown or inactive students; never leak data from other schools
- [ ] Notify endpoint: ingest, then reply in PegPay's required format; return success for a duplicate already recorded
- [ ] Transaction status/query endpoint if PegPay requires it
- [ ] Response time under PegPay's timeout (target < 2 s; validate must not do heavy work)
- [ ] Map PegPay fields → `ProviderTransaction`
- [ ] Pass PegPay UAT certification with the pilot school's biller code

---

## Phase 5: Reconciliation and unmatched payments
**Duration:** 3–4 days

**Tasks:**
- [ ] Unmatched queue API: list, assign to student (+ invoice), or mark ignored with a reason — all audited
- [ ] Assigning an unmatched item records it through the same `recordExternal` path
- [ ] Daily reconciliation job: provider total vs Atom total per school per day; store result; flag missing/extra transactions
- [ ] Alert school admins (and Atom support) on mismatch, repeated auth failures, or sync not run for > 24 h
- [ ] Billing reports: add "by source" breakdown in [billing-reports.service.ts](../src/billing/billing-reports.service.ts)

---

## Phase 6: School admin UI
**Duration:** 4–5 days

**Tasks:**
- [ ] Settings → Payment integrations: enable SchoolPay and/or PegPay, enter credentials, "Test connection", show webhook URL to give the vendor
- [ ] Integration health panel: last sync, last payment received, errors
- [ ] Unmatched payments page with search-student-and-assign flow
- [ ] Reconciliation page: daily totals, differences, drill-down
- [ ] Payment list/receipt shows source badge and provider reference
- [ ] Student profile: show/edit SchoolPay code
- [ ] Gate the feature by subscription plan entitlement if it is a paid add-on
- [ ] Help articles in `docs/help/` (connecting a provider, resolving unmatched payments)

---

## Phase 7: Pilot and rollout
**Duration:** 2–4 weeks

**Tasks:**
- [ ] Pilot school 1 (SchoolPay): backfill current term in dry-run, review with bursar, then go live
- [ ] Pilot school 2 (PegPay): go live after UAT sign-off
- [ ] Run in parallel with the bursar's existing process for 2 weeks; compare daily
- [ ] Fix issues, then onboarding checklist for further schools
- [ ] Deploy via develop → Preview → promote to production (per current Vercel flow)

---

## Testing strategy

- [ ] Unit: allocation logic, matching, signature verification, payload mapping (per provider)
- [ ] Integration (test DB): duplicate notify, push + pull overlap, out-of-order reversal, overpayment split, concurrent notify for the same invoice
- [ ] Security: bad signature, wrong webhook key, school A's key used for school B's student, replayed request
- [ ] E2E against vendor sandboxes before each pilot

---

## Risks and open questions

| Risk / question | Mitigation / owner |
|---|---|
| Vendor docs differ from assumptions here | Phase 0 gates all adapter work |
| A school uses **both** providers | Supported by design: one `PaymentIntegration` row per provider; reconciliation runs per provider |
| Parents type wrong student numbers | Unmatched queue; PegPay validate step shows the name before paying |
| Double recording (push + pull, retries) | Unique `(provider, provider_txn_id)` + `idempotency_key` on `Payment` |
| Payment for a student with no open invoice | **Decide:** hold as student credit (needs a credit model) or send to unmatched queue (simpler, proposed for v1) |
| Vercel function cold starts vs PegPay timeouts | Keep validate path light; measure in UAT; move to an always-on host if needed |
| Leaking credentials | Encrypted at rest, write-only in API, excluded from logs |
| Does a school's existing SchoolPay history need importing? | **Decide** per pilot: current term only is proposed |
