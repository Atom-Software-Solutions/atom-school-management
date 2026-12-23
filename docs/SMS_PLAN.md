# SMS Implementation Plan

Status: **Backend complete (Phases 1–7). Phase 8 rollout in progress (2026-12-20)**; Phase 0 setup in progress. Planned 2026-12-20.

Goal: when a school sends a guardian message with type `SMS`, it actually reaches the guardian's phone. It is paid for with the school's message credits, and the school can see whether each message was delivered.

---

## Where we are today

| Piece | State |
|---|---|
| `POST /guardians/:id/messages`, `POST /students/:id/guardians/messages`, `POST /guardians/bulk-messages` | Accept `type: "SMS"`, but [guardian-messages.service.ts](../src/guardians/guardian-messages.service.ts) only sends email. SMS rows are saved as `pending` and never go out. |
| `GuardianMessage` model | Has `type`, `status` (free text: pending/sent/failed), `sent_at`, `metadata`. It has no provider message id, no delivery status and no credit cost. |
| Message credits | Built: `CreditLedgerEntry`, [credits.service.ts](../src/subscriptions/credits.service.ts) `reserve()` / `settle()`, monthly allowance plus top-ups. **No send calls them yet.** |
| `messageCost()` in [credits.logic.ts](../src/subscriptions/credits.logic.ts) | Charges 1 credit per 160 characters. This is wrong for long messages (each part of a multi-part SMS holds 153 characters) and for messages with non-GSM characters such as emoji or curly quotes (70, then 67 characters per part). |
| Guardian phones | Spaces and dashes are removed and 10–15 digits are required, but numbers are not in one standard format: `0701234567` and `+256701234567` are both accepted. |
| Hosting | Vercel serverless functions have a time limit, with one daily cron. There is no worker or queue process. |
| Older plan | [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) Phase E says each school brings its *own* provider account. The credits system built since then assumes **Atom owns one provider account and resells credits**. This plan follows the credits model (see Decision 1). |

---

## Decisions to confirm before coding

1. **Who owns the SMS account.** Recommended: **Atom has one platform account**, and schools pay in credits. Schools can't be expected to register sender IDs or hold API keys. "Bring your own account" can come later for big schools.
2. **Provider.** ✅ **Decided 2026-12-20: Africa's Talking.** It covers MTN and Airtel Uganda well, has a free sandbox, delivery-report callbacks, a bulk send (many numbers in one request) and a Node SDK. Fallback: **EgoSMS** (Ugandan, often cheaper, simpler API). Code goes behind an adapter so the provider can be swapped. Twilio is not recommended: it costs more and alphanumeric sender IDs in Uganda are harder to get through it.
3. **Sender ID.** Use one shared alphanumeric ID (e.g. `ATOM` or `ATOMSCHOOL`, up to 11 characters) and start every message with the school's short name, e.g. `St. Mary's: ...`. Per-school sender IDs can come later as a paid extra.
4. **When credits are charged.** Recommended: charge when the **provider accepts** the message, and refund only messages the provider rejected straight away. Messages that later fail on the carrier network are not refunded automatically, but support can adjust. Delivery reports are often late or missing, so tying refunds to them makes balances drift.
5. **Price per credit vs cost per SMS.** Agree the top-up price with a margin over the provider's per-SMS rate for MTN and Airtel.
6. **Guardians without a phone, or with an invalid one.** These are skipped and not charged. The response reports them, e.g. "3 guardians have no valid phone number".

---

## Phases

### Phase 0: Setup (outside the code, see checklist below)
- [ ] Provider account opened, sandbox keys in `.env`
- [ ] Sender ID application submitted (it takes the longest, so start it first)

### Phase 1: Phone numbers and cost (pure logic, fully unit-tested)

Code lives in `src/sms/` ([phone.logic.ts](../src/sms/phone.logic.ts), [sms-parts.logic.ts](../src/sms/sms-parts.logic.ts), tests in `sms.logic.spec.ts`).

- [x] `phone.logic.ts`: `toE164(raw)` turns `0701234567`, `701234567`, `256701234567` and `+256701234567` into `+256701234567`, or `null` if invalid. Accept other country codes when they start with `+`.
- [x] Use it in guardian create/update DTOs so new numbers are saved normalised.
- [x] One-off script [normalise-guardian-phones.ts](../scripts/normalise-guardian-phones.ts) with a dry-run report of numbers it can't fix. It uses the test DB unless `--prod` is given and writes only with `--apply`.
  - [x] Dry run on the test DB: 1 guardian phone to change, none unreadable
  - [ ] `--apply` on the test DB
  - [ ] Dry run, then `--apply`, on prod. Do this in the same release as the DTO change, so stored phones end up in one format
- [x] `smsParts(text)`: detect GSM-7 vs UCS-2 and count parts (160/153 for GSM-7, 70/67 for UCS-2; GSM extended characters like `€ [ ] { }` take 2 slots). `messageCost('SMS', text)` uses it.
- [x] Cap message length at `MAX_SMS_PARTS` (4). Enforced in Phase 4: 400 `SMS_TOO_LONG`.
- [x] `toSmsFriendly()` replaces "smart quotes" and similar characters with plain ones, so a pasted message doesn't silently cost 2–3× more. Phase 4 must apply it before both costing and sending.

### Phase 2: Provider adapter

Done 2026-12-20, in `src/sms/`. Tests in `sms-provider.spec.ts` use a fake `fetch`.

- [x] [sms-provider.interface.ts](../src/sms/sms-provider.interface.ts): `send({ to[], text })` gives one result per distinct number: `accepted | rejected | unknown`, plus `providerMessageId`, `code`, a `reason` safe to show admins, and `cost`.
  - **`unknown`** means a timeout, network error, HTTP 5xx or a number missing from AT's answer. The message *may* have gone out. **Phase 4 must not auto-refund or resend these.** Decide whether to charge them, or hold credits until delivery reports or the cron settle them.
- [x] [AfricasTalkingSmsProvider](../src/sms/africastalking-sms.provider.ts) posts a form to `{base}/version1/messaging` with the `apiKey` header, `bulkSMSMode=1`, `from` when a sender ID is set, numbers deduped, 500 per request and a 20s timeout. AT status codes become our codes, e.g. 403→`INVALID_PHONE`, 405→`INSUFFICIENT_BALANCE` (also logged as an error).
- [x] [LogSmsProvider](../src/sms/log-sms.provider.ts) logs masked numbers only.
- [x] [sms.config.ts](../src/sms/sms.config.ts): `SMS_PROVIDER` unset → log. Outside production, a live (non-sandbox) AT account only logs unless `SMS_ALLOW_LIVE=true`. A missing key does not crash the app: sends are rejected with `PROVIDER_AUTH`.
- [x] [SmsModule](../src/sms/sms.module.ts) exports the `SMS_PROVIDER` token. It is not imported anywhere yet; Phase 4 will import it into GuardiansModule.
- [x] [scripts/sms-smoke.ts](../scripts/sms-smoke.ts) sends one message, e.g. `npx ts-node scripts/sms-smoke.ts 0701234567 "Hi"`. With the sandbox, the message shows up in AT's simulator.
- [x] `.env.example` has the SMS block.
- [ ] Sandbox smoke test with a real sandbox key (needs `AT_API_KEY` in `.env`)

### Phase 3: Schema

Done 2026-12-20: migration `20261220120000_sms_delivery`.

- [x] New nullable columns on `GuardianMessage`: `to_phone`, `provider`, `provider_message_id`, `delivery_status` (enum `MessageDeliveryStatus`: `QUEUED | ACCEPTED | DELIVERED | FAILED | REJECTED | UNKNOWN`), `delivered_at`, `parts`, `credits`, `batch_id`, `failure_code`, `failure_reason`, `provider_cost` (decimal) and `provider_currency`. `status` is kept for the current screens: Phase 4 sets it to `sent` for ACCEPTED and `failed` for REJECTED.
- [x] Indexes: unique `(provider, provider_message_id)` (the webhook looks rows up by it, and a repeated report can't match two rows), `batch_id` (crash recovery from the cron) and `delivery_status`.
- [x] Checked the SQL: no CLI banner text, only these changes.
- [x] Applied to the **test** DB.
- [ ] Apply to **prod** (`npm run prisma:both -- migrate deploy`, or deploy with `DATABASE_URL`) when Phase 4 ships. It only adds nullable columns and is safe to run earlier.

### Phase 4: Wire sending into the existing endpoints

Done 2026-12-20. [SmsSendService](../src/sms/sms-send.service.ts) does the work, and its rules are in [sms-send.logic.ts](../src/sms/sms-send.logic.ts). Tests: `sms-send.logic.spec.ts` and `sms-send.service.spec.ts`.

Flow for every SMS send:
1. **Refuse early, nothing held:**
   - `SMS_ENABLED` is not `true`, or the school is not in `SMS_PILOT_SCHOOL_IDS`: 403 `SMS_NOT_ENABLED`.
   - The text is over `SMS_MAX_PARTS`: 400 `SMS_TOO_LONG`, naming the characters that forced 70-character parts.
   - Nobody can receive it: 400 `NO_SMS_RECIPIENTS`, with the list and reasons.
2. **Plan:** the text is the school name, a colon, then the message (`toSmsFriendly` applied). Each guardian's phone is normalised. Guardians are skipped with no phone (`NO_PHONE`), an invalid one (`INVALID_PHONE`), a Ugandan landline (`NOT_MOBILE`), or the same phone as another guardian in this send (`SAME_PHONE`, sent once). **Cost = parts × distinct phones.**
3. **`credits.reserve`:** 402 `INSUFFICIENT_CREDITS` means nothing was saved or sent.
4. **Rows saved:** `QUEUED` for those being sent, and `REJECTED` (with the reason, 0 credits) for those skipped, so they show in each guardian's history.
5. **Provider send,** then each row is updated: `ACCEPTED` (status `sent`, credits = parts, provider id and cost), `REJECTED` (status `failed`, 0 credits) or `UNKNOWN` (status `pending`, 0 credits).
6. **Settle:** if every row has an answer, `credits.settle(spent = credits of accepted rows)`. If **any row is UNKNOWN, the hold stays open** (decided 2026-12-20).
7. **Daily cron** (`settleStaleBatches`, in `/internal/jobs/daily-cleanup`): closes SMS holds open longer than 24h. Accepted messages are charged; `QUEUED`/`UNKNOWN` ones are given back and marked `UNKNOWN` / `NOT_CONFIRMED`. A hold therefore lasts 24–48h.

- [x] All four send paths use it when `type`/`channel` is `SMS`:
  - `POST /guardians/:id/messages` and `POST /students/:id/guardians/messages` return the saved row(s), as before.
  - `POST /guardians/bulk-messages` returns every row of the send, skipped guardians included.
  - `POST /schools/:schoolId/guardians/class-messages` takes a new `channel: "Email" | "SMS"` (default Email; `subject` is optional for SMS). It returns `{ className, channel, sent, failed[], unconfirmed, creditsUsed, creditsHeld, unreached[] }`.
  - The preview (`GET .../class-messages/preview`) takes `?channel=SMS`.
- [x] **Idempotency:** the `Idempotency-Key` header gives `batch_id = sms:<key>`. The same key again returns the first send's rows; nothing is sent or charged twice. Without the header, each request is a new send. **The frontend should send a fresh key per Send click** (e.g. `crypto.randomUUID()` created when the dialog opens).
- [x] Cron crash recovery (step 7).
- [x] Max length: `SMS_MAX_PARTS` (default 4).
- [x] School-name prefix, pulled forward from Phase 7.
- [x] The app starts with the new module wiring against the test DB (log provider). The full jest suite passes (523 tests).
- [ ] Audit log: the existing audit interceptor records the POST. Decide whether to add a dedicated "Sent SMS to N guardians (C credits)" entry.
- [ ] Roles: still SCHOOL_ADMIN only (unchanged). Decide whether teachers may text their own class.
- [ ] WhatsApp still saves `pending` and is not sent (out of scope).
- [ ] Frontend: SMS option in the class-message dialog, the Idempotency-Key, and showing `failed`/`unconfirmed`/credits.

### Phase 5: Cost preview and balance (for the frontend)

Backend done 2026-12-20.

- [x] `POST /schools/:schoolId/guardians/sms-preview` (SCHOOL_ADMIN). Body: `{ message, guardianIds? | studentId? | classId? (+ mode) }`. Give at most one target; with none, you get just the text's parts (for the counter).
  - Recipients are worked out exactly as the matching send does: a guardian list, the student's **primary** guardian, or the class (`mode` primary/all).
  - Returns `{ enabled, text, encoding, parts, maxParts, tooLong, remainingInPart, nonGsm[], recipients, skipped[], credits, balance, enough, problems[], unreached[] }`.
  - `text` is exactly what parents get, school prefix included. `nonGsm` lists the characters that make each SMS hold only 70 characters. `problems` explains in words why Send would be refused (SMS off, empty, too long, nobody reachable, not enough credits); an empty list means the message is ready to send.
  - **Holds, saves and sends nothing, and never refuses**, so the dialog can show problems while the admin types. Logic in `smsPreview()` ([sms-send.logic.ts](../src/sms/sms-send.logic.ts)); tests in `sms-send.logic.spec.ts` and `sms-send.service.spec.ts`.
  - The balance comes from `CreditsService.summary()` (same as `GET /schools/:id/credits`).
- [ ] **Frontend** (separate repo):
  - Call the preview as the admin types, debounced at about 400ms.
  - Show: "N parts · X characters left in this part"; the `nonGsm` characters highlighted, with a "make plain" hint; "Goes to R guardians · uses C credits · you have B"; the `skipped` and `unreached` lists; and `problems` above a disabled Send button.
  - On Send, pass a fresh `Idempotency-Key`. Then show `sent / failed / unconfirmed` from the response.

### Phase 6: Delivery reports

Done 2026-12-20.

- [x] `POST /api/webhooks/sms/africastalking/:secret` ([sms-webhook.controller.ts](../src/sms/sms-webhook.controller.ts)).
  - Public, with no login. The path secret must equal `SMS_WEBHOOK_SECRET` (compared in constant time, at least 16 characters; if unset, the webhook is off). A wrong secret or provider gets 404.
  - Accepts form-encoded (what Africa's Talking sends) and JSON.
  - Skips the global rate limit, because a big send brings many reports at once.
  - Answers 200 for reports it applies or ignores. A database error returns 500 so the provider can retry.
- [x] Parsing ([delivery-report.logic.ts](../src/sms/delivery-report.logic.ts)):
  - `Success` → `DELIVERED`, with `delivered_at` set.
  - `Sent` / `Submitted` / `Buffered` are ignored (still on the way).
  - `Failed` / `Rejected` / `AbsentSubscriber` / `Expired` → `FAILED`, with `failure_code` (AT's `failureReason` or status) and a readable `failure_reason`.
- [x] **Forward only:** DELIVERED is final; FAILED can still become DELIVERED; REJECTED never changes. The update only applies if the row is still in the status read, so two reports at once can't overwrite each other.
- [x] **Credits:**
  - A network FAILED after acceptance keeps its charge (Decision 4).
  - A report for a row that was UNKNOWN/QUEUED means it did go out: it is charged (`credits = parts`), and its send's hold settles once nothing in it is unanswered.
- [x] Tests: `delivery-report.spec.ts`, plus `applyDeliveryReport` in `sms-send.service.spec.ts`. Full suite passes.
- [x] Checked over real HTTP against the test DB:
  - Wrong secret: 404.
  - Unknown message id: 200 `{updated:false}`.
  - Junk body: 200.
  - JSON body: 200.
- [x] Statuses already show in the guardian message history: `GET /guardians/:id/messages` returns the new columns.
- [ ] Set the callback URL in the AT dashboard for each environment.
  - The secret ends up in provider and Vercel request logs. Rotate it by changing the env var and the dashboard URL together.
  - On Vercel Previews, use the Preview's own URL with the same secret, or leave it unset.
- [ ] Frontend: show Delivered ✓ / Failed (reason) / Waiting in the message history.

### Phase 7: Opt-out and rules

Done 2026-12-20: migration `20261220150000_guardian_sms_opt_out`, applied to the **test** DB.

- [x] `Guardian.sms_opt_out` (default false) and `sms_opt_out_at`.
  - Set with `PATCH /guardians/:id { "smsOptOut": true | false }`, school admin only. The time is recorded when it's turned on and cleared when it's turned off.
  - Every SMS send and the preview skip opted-out guardians first, with `OPTED_OUT` ("Asked not to get SMS"). They are not charged and show in the guardian's history as REJECTED with that reason.
  - Their phone doesn't block another guardian who shares it.
  - Email is not affected.
- [x] Every message starts with the school's name (done in Phase 4).
- [x] Quiet hours: `SMS_QUIET_HOURS=21-7` (Kampala time, UTC+3; windows may cross midnight; unset = none).
  - Sends inside the window get 400 `SMS_QUIET_HOURS`: "SMS can't be sent between 9pm and 7am (Kampala time). Try again after 7am."
  - The preview lists the same sentence in `problems`.
  - A retried send with an already-used Idempotency-Key still returns its first result.
- [x] Tests: opt-out and quiet hours in `sms-send.logic.spec.ts` / `sms-send.service.spec.ts`; the PATCH in `guardians.rules.spec.ts`. Full suite passes.
- [ ] Apply both migrations (`20261220120000_sms_delivery`, `20261220150000_guardian_sms_opt_out`) to **prod** at release.
- [ ] Frontend: a "No SMS" switch on the guardian form, and an "opted out" badge in recipient lists.
- [ ] Later, if wanted: let parents opt out themselves by replying STOP. This needs a two-way number or short code and AT's incoming-SMS callback; it isn't possible with an alphanumeric sender ID.

### Phase 8: Rollout

Each step has a check; don't go on until it passes. "You" = whoever deploys. Merges to `develop` make Vercel Previews, and production needs a promote.

**Done so far (2026-12-20)**
- [x] Real sandbox call: `scripts/sms-smoke.ts` → `accepted`, id `ATXid_…`, cost **UGX 35** per part. This confirms the request and response format the code assumes.
- [x] [scripts/sms-reconcile.ts](../scripts/sms-reconcile.ts): monthly report per school. It shows messages, delivered/failed/rejected/unknown, credits charged, provider cost and cost per credit, and lists sends whose ledger SPEND doesn't match their messages. Read-only; test DB unless `--prod`.
- [x] [ENDPOINTS.md](ENDPOINTS.md) has an SMS section; [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) Phase E points here.

**Step 1: Ship the code (SMS still off)**
- [x] SMS work is on branch `ft-sms` (2026-12-20). It is **stacked on `ft-attendance-safe-saves`**, because it builds on that branch's class messages (`b8f8f8d`) and its Prettier reformat. Merge the attendance PR into `develop` first; the SMS PR then shows only the SMS changes.
- [ ] Commit `ft-sms` and open a PR into `develop` (after the attendance PR).
- [x] Production: applied `20261220120000_sms_delivery` and `20261220150000_guardian_sms_opt_out` on 2026-12-20, together with `20261215090000_attendance` from #76. `migrate status` shows production up to date.
- [ ] Production: run `npx ts-node scripts/normalise-guardian-phones.ts --prod` (dry run), read the "can't read" list, then add `--apply`. **Check:** a second dry run shows 0 to change.
- [ ] Vercel env (Production and Preview): `SMS_ENABLED=false`, `SMS_PROVIDER=log`. Deploy and promote. **Check:** the logs show `SMS: logging only`, and an SMS send returns 403 `SMS_NOT_ENABLED`.

**Step 2: Sandbox on a Preview**
- [ ] Preview env: `SMS_ENABLED=true`, `SMS_PROVIDER=africastalking`, `AT_USERNAME=sandbox`, the sandbox `AT_API_KEY`, `SMS_WEBHOOK_SECRET=<openssl rand -hex 32>`, `SMS_PILOT_SCHOOL_IDS=<test school id>`.
- [ ] In the AT **sandbox** dashboard, set the delivery-report callback to `https://<preview-api>/api/webhooks/sms/africastalking/<secret>`.
- [ ] Use a test school on the test DB whose guardians have **team phone numbers only**, with top-up credits (support adjustment).
- [ ] In the app: preview a class SMS (check parts, credits, skipped), send it, and open the AT simulator with one of the numbers.
- **Checks:**
  - The message appears in the simulator with the "School name:" prefix.
  - The rows are `ACCEPTED`, then `DELIVERED` once the report arrives.
  - The credits balance drops by exactly `parts × recipients`.
  - The same Idempotency-Key resent returns `repeated` and the balance doesn't change.
  - An opted-out guardian is skipped.
  - `scripts/sms-reconcile.ts` shows 0 mismatches.

**Step 3: Live with the team's phones**
- [ ] AT **live** account approved (KYC), balance topped up, low-balance alert set.
- [ ] Production env: `SMS_PROVIDER=africastalking`, the live `AT_USERNAME` / `AT_API_KEY`, `AT_BASE_URL` unset (defaults to live), `SMS_WEBHOOK_SECRET`, `SMS_QUIET_HOURS=21-7`, `AT_SENDER_ID=<approved ID>` or empty until it's approved, `SMS_ENABLED=true`, `SMS_PILOT_SCHOOL_IDS=<Atom's own demo school id>`.
- [ ] Live callback URL set in the AT dashboard (production API domain).
- [ ] Send to the team's MTN and Airtel phones from the demo school.
- **Checks:**
  - Both phones get it, from the expected sender.
  - DELIVERED shows within minutes.
  - The AT dashboard cost matches `provider_cost`.
  - A message sent inside the quiet window is refused with the right time.

**Step 4: Pilot schools**
- [ ] Pick 1–2 friendly schools. Make sure their guardian phones are clean (the normalise script's "can't read" list for those schools).
- [ ] Add them to `SMS_PILOT_SCHOOL_IDS`; explain credits, the 160-character parts, opt-out and quiet hours to their admins.
- [ ] Weekly for the first month:
  - Run `sms-reconcile.ts --prod`.
  - Watch the share of rejected and unknown messages, which points to bad numbers or provider trouble.
  - Watch for `INSUFFICIENT_BALANCE` errors in the logs (top up AT).
  - Check `smsHoldsSettled` in the daily cron result.
- [ ] End of month: compare the reconcile "provider cost" total with the AT statement. **Check:** the gap is under ~2%.

**Step 5: Everyone**
- [ ] Remove `SMS_PILOT_SCHOOL_IDS` (empty = all schools). Announce it, and add a help article on credits, parts, opt-out and quiet hours.
- [ ] Revisit the per-credit price against the real cost per credit from the reconcile.

**Rollback:** set `SMS_ENABLED=false`. Sends stop at once with a clear message; holds still settle through the cron; nothing else changes.

---

## Setup checklist: what you need before starting

### Provider account (Africa's Talking)
- [ ] Sign up and create a team/app. You get a **sandbox** username (`sandbox`) and API key straight away, so Phase 1–4 coding can start with only this.
- [ ] **Business verification (KYC)** for a live account: usually a certificate of incorporation, TIN, national ID of a director, and a company address. Check the current list with the provider.
- [ ] **Live API key** and username, stored only in Vercel environment variables, never in git.
- [ ] **Prepaid balance**: SMS providers bill upfront. Top up enough for the pilot and set a low-balance email alert.
- [ ] **Delivery report callback URL** set in the provider dashboard: `https://<api-domain>/api/webhooks/sms/africastalking/<SMS_WEBHOOK_SECRET>`.
- [ ] Get current per-SMS rates for MTN and Airtel Uganda, for Decision 5.

### Sender ID (longest lead time, so start now)
- [ ] Choose the alphanumeric sender ID: up to 11 characters, no spaces, e.g. `ATOMSCHOOL`.
- [ ] Apply through the provider. They forward it to the networks (MTN, Airtel) and it needs approval under Uganda Communications Commission (UCC) rules. Expect a **request letter on company letterhead** and a description of the message type (transactional school notices). Lead time is often **one to a few weeks**; confirm with the provider.
- [ ] Until it's approved, live messages go out from a shared short code or number. That's fine for testing but confusing for parents.

### Legal and privacy
- [ ] **Data Protection and Privacy Act, 2019 (Uganda)**: Atom processes guardians' phone numbers for schools. Confirm that Atom is registered with the **Personal Data Protection Office (PDPO)**, which sits under NITA-U.
- [ ] Update the Terms and Privacy Policy (see [TERMS_AND_CONDITIONS_PLAN.md](TERMS_AND_CONDITIONS_PLAN.md)): phone numbers are shared with the SMS provider, schools confirm they have guardians' consent, and schools may send only school-related, non-marketing messages.
- [ ] A data processing clause with the SMS provider (most providers have a standard DPA).

### Environment variables (local `.env`, Vercel Preview and Production)
```
SMS_ENABLED=false                 # master switch
SMS_PROVIDER=log                  # log | africastalking   (prod: africastalking)
AT_USERNAME=sandbox               # live username in prod
AT_API_KEY=
AT_SENDER_ID=                     # empty until approved
AT_BASE_URL=https://api.sandbox.africastalking.com   # prod: https://api.africastalking.com
SMS_WEBHOOK_SECRET=               # long random string, also in the callback URL
SMS_MAX_PARTS=4
```
- [ ] Add these to `.env.example` with comments, in the same style as the email block.

### Testing
- [ ] At least one **MTN** and one **Airtel** Uganda test phone.
- [ ] A test school on the test DB with top-up credits and guardians who have those numbers.

---

## Risks

- **Vercel timeouts on large sends.** A whole school (e.g. 1,500 guardians) is about 3 provider requests at 500 numbers per request, which fits easily. If it ever doesn't, move the send into a queue (e.g. Upstash QStash), keeping the same reserve/settle design.
- **Bad phone data** makes schools think SMS is broken. The cleanup report from Phase 1 and the skipped list in the preview address this.
- **Credits ≠ provider bill** if parts are counted differently from the provider. Compare `smsParts` with the provider's reported cost for each message during the pilot.
- **Accidental real sends from dev.** Prevented by `SMS_PROVIDER=log` defaulting outside production and by `SMS_ENABLED`.
