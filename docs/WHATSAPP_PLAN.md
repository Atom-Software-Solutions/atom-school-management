# WhatsApp Implementation Plan

Status: **Not started**. Planned 2026-12-20.

Goal: a school can send guardian messages by WhatsApp, paid with message credits, and see whether each was delivered and read. It builds on the SMS work ([SMS_PLAN.md](SMS_PLAN.md)): credit holds, idempotency, delivery statuses, opt-out, preview and rollout all carry over.

> Meta's rules and prices change often. Every Meta-specific fact below (template rules, pricing model, limits, error codes) is from memory and marked **(verify)** where it matters. Check it against Meta's current WhatsApp Business Platform docs before building on it.

---

## Where we are today

| Piece | State |
|---|---|
| Send endpoints | Accept `type: "WhatsApp"`, but the message is saved as `pending` and never sent. |
| Credits | `messageCost('WHATSAPP')` = 2 per message, a placeholder that isn't based on Meta's price. |
| SMS layer ([src/sms/](../src/sms/)) | Provider interface, credit hold → send → settle, `Idempotency-Key`, `delivery_status`, delivery-report webhook, opt-out, quiet hours, preview. All of it can be reused, but it is SMS-specific in names and some logic (parts, phone checks). |
| Webhook security | The SMS webhook uses a secret in the URL. Meta **signs** each webhook (`X-Hub-Signature-256`, HMAC-SHA256 of the raw body with the app secret), so we need the **raw request body**. `main.ts` doesn't keep it today (`NestFactory.create` without `rawBody: true`). |

---

## How WhatsApp differs from SMS (this shapes the design)

1. **Templates, not free text.** A business can only *start* a conversation with a **pre-approved message template**. Free text is allowed only within **24 hours after the guardian last messaged us** (the "customer service window"). School-to-parent notices are business-initiated, so **almost every send is a template**.
2. **Template content is fixed.** Meta approves the wording; we only fill in variables (`{{1}}`, `{{2}}`, ...). A template that is *only* a variable (e.g. "{{1}}") gets rejected. Variables can't contain new lines or long runs of spaces **(verify)**. So **a school can't type any message it likes the way it can for SMS.** It picks a message type, and Atom fills in the details.
3. **Categories decide the price.** Each template is *Utility* (transactional: attendance, fees due, report ready), *Marketing* (promotions, newsletters; costs more, and users can block it), or *Authentication*. Meta re-categorises templates it thinks are mislabelled. Pricing is **per delivered template message**, by category and the recipient's country. Utility templates sent inside an open customer-service window are free **(verify current model and Uganda rates)**.
4. **Opt-in is required.** Meta requires that recipients agreed to get WhatsApp messages from the business. Having a phone number isn't enough.
5. **One sender number.** Atom sends from **one WhatsApp Business number** for all schools, the same as the shared SMS sender ID. The name parents see is Atom's approved display name, so every template names the school.
6. **Two-way.** Parents can reply. A reply opens the 24-hour window and must go somewhere. That means STOP can work, unlike with the SMS sender ID.
7. **Richer statuses.** `sent → delivered → read`, or `failed` with an error code. Example: a number that isn't on WhatsApp fails with an error **(verify code, historically 131026)**.
8. **Sending limits grow over time.** A new number can start conversations with a limited number of unique people per 24h. The limit rises in tiers (e.g. 250 → 1K → 10K → 100K → unlimited **(verify)**) after business verification and as long as quality stays good. Many blocks or reports lower the quality rating and can pause sending.

---

## Decisions to confirm before coding

1. **Access route.** Recommended: **Meta WhatsApp Cloud API directly**. Meta hosts it and there's no provider markup; we pay Meta's per-message price. Alternatives are a Business Solution Provider (360dialog, Twilio, Infobip, or Africa's Talking if it offers WhatsApp in Uganda **(verify)**), which charge a markup but give support and an easier setup. Keep an adapter interface either way, as for SMS.
2. **Template set (most important).** Recommended: start with a small set of **Utility** templates for the messages schools send most, each with fixed wording and a few variables:
   - `attendance_absent`: "{{school}}: {{student}} was marked absent on {{date}}. Please contact the school if this is unexpected."
   - `fees_reminder`: "{{school}}: {{student}}'s fees balance for {{term}} is {{amount}}. Due by {{date}}."
   - `report_ready`: "{{school}}: {{student}}'s {{term}} report card is ready." (later with the PDF as a document header)
   - `school_notice`: "You have a new message from {{school}}: {{message}}". A general notice with the school's own text as one variable. **Meta may reject this or class it as Marketing (verify by submitting early).** If rejected, general notices stay on SMS/email.
   - Templates are approved per language. Start with English; add Luganda/Swahili versions later if schools ask.
3. **Opt-in.** Recommended: a guardian gets WhatsApp only if `whatsapp_opt_in` is true. Schools can confirm it on the guardian form ("Parent agreed to WhatsApp messages", recorded with date and who), and a parent can also opt in by messaging Atom's number first. Replying STOP sets `whatsapp_opt_out`.
4. **Fallback to SMS.** When WhatsApp can't reach a guardian (not opted in, not on WhatsApp, failed), send SMS instead? Recommended: an **optional per-send "SMS if WhatsApp fails"** box, off by default. It costs SMS credits on top, and the preview shows both.
5. **Credit price.** Replace the flat 2 with a number derived from Meta's per-message price for Uganda for each category, e.g. Utility = N credits, Marketing = M. Decide once the Meta rate card is checked (see setup).
6. **Replies from parents.** Options: (a) auto-reply "This number doesn't take replies; please contact the school on …" and store the reply, (b) show replies to school admins in an inbox. Recommended: **(a) first**, with STOP/START handled; (b) as a later phase.
7. **Per-school numbers** (a school's own WhatsApp number, via Meta's Tech Provider / Embedded Signup): later, as a paid extra for big schools. It isn't needed for launch.

---

## Phases

### Phase 0: Setup (outside the code, see checklist below)
- [ ] Meta business portfolio verified, WhatsApp Business Account (WABA) and phone number registered, display name approved
- [ ] Test number and test access token in `.env`
- [ ] First template submitted, to learn early what Meta accepts (especially `school_notice`)

### Phase 1: Generalise the messaging layer
- [ ] Rename or extend the SMS-specific pieces so a channel can be SMS or WhatsApp: the provider interface (`send` takes template name, language and variables for WhatsApp), the recipient planner (WhatsApp skip reasons: `NOT_OPTED_IN`, `OPTED_OUT`, `NO_PHONE`, `INVALID_PHONE`) and the cost (`messageCost` by channel and template category).
- [ ] Keep the existing send → hold → settle flow, idempotency and cron. Use `batch_id` prefix `wa:`.
- [ ] `main.ts`: `NestFactory.create(AppModule, { rawBody: true })` so the webhook can check Meta's signature. Check that this doesn't change other routes.

### Phase 2: Schema
- [ ] `Guardian`: `whatsapp_opt_in` (bool), `whatsapp_opt_in_at`, `whatsapp_opt_in_source` (`SCHOOL_CONFIRMED` | `PARENT_MESSAGED`), `whatsapp_opt_out`, `whatsapp_opt_out_at`.
- [ ] `GuardianMessage`: `template_name`, `template_language`, `template_params` (JSON); `delivery_status` gains `READ`; `read_at`. Reuse `provider_message_id` (the WhatsApp message id, `wamid…`), `failure_code` / `failure_reason`, `provider_cost`.
- [ ] `WhatsAppTemplate` table, or a config file at first: name, language, category, variable names, body preview, Meta status (`APPROVED` / `PENDING` / `REJECTED` / `PAUSED`), synced from Meta.
- [ ] `InboundMessage` (from, text, received_at, guardian_id if matched, handled): parent replies, for STOP/START and support.

### Phase 3: Cloud API provider and templates
- [ ] `WhatsAppCloudProvider`: `POST https://graph.facebook.com/<version>/<PHONE_NUMBER_ID>/messages` with a Bearer token, `type: "template"`, components with parameters. Error codes are mapped to codes and admin-readable reasons, the same as for SMS.
- [ ] Recipients are sent as digits without `+` (Meta's `wa_id`) **(verify)**. Reuse `toE164` and strip the `+`.
- [ ] Template sync job: read the WABA's templates from the Graph API (daily cron, plus a button for support), and store status and category. Only `APPROVED` templates can be chosen.
- [ ] A log-only provider for development (default outside production), and a guard so a live token outside production only logs unless `WHATSAPP_ALLOW_LIVE=true`, as for SMS.
- [ ] Variable checks before sending: no new lines or tabs, length limits, and every variable filled. Clean the text (e.g. collapse new lines in `{{message}}`) and show the result in the preview.

### Phase 4: Sending through the existing endpoints
- [ ] `type: "WhatsApp"` (single, student, bulk) and `channel: "WhatsApp"` (class) take `template` plus `params`, instead of free `message`. `{{school}}` is filled automatically.
- [ ] The same flow as SMS: plan (opt-in, opt-out, phone) → hold credits by template category → save rows → send → update rows → settle. Unconfirmed sends are held until a status webhook or the cron.
- [ ] Optional SMS fallback (Decision 4): guardians skipped for `NOT_OPTED_IN`, or failed with "not on WhatsApp", go into an SMS send in the same request, with the same idempotency key plus the suffix `:sms`.
- [ ] Preview endpoint: which templates can be used, the rendered text, recipients (on WhatsApp / skipped / falling back to SMS), credits for each channel, balance, and problems.
- [ ] `SMS_ENABLED`-style switches: `WHATSAPP_ENABLED` and `WHATSAPP_PILOT_SCHOOL_IDS`. Quiet hours shared with SMS.

### Phase 5: Webhook (statuses and inbound)
- [ ] `GET /api/webhooks/whatsapp`: Meta's subscription check (`hub.mode=subscribe`, `hub.verify_token` = `WHATSAPP_VERIFY_TOKEN`; reply with `hub.challenge`).
- [ ] `POST /api/webhooks/whatsapp`: **check `X-Hub-Signature-256`** against the raw body and `WHATSAPP_APP_SECRET` in constant time; if it's wrong, return 401. Answer 200 fast.
  - `statuses[]`: `sent` / `delivered` / `read` / `failed` → forward-only update (`READ` is after `DELIVERED`). The record carries pricing info (category, billable) **(verify)**: store it for reconciliation.
  - `messages[]` (inbound): store in `InboundMessage` and match the guardian by phone. "STOP" (and variants) → opt out and send a confirmation; "START" → opt back in. Anything else → the auto-reply from Decision 6, which is free text and allowed because the parent just wrote.
  - Template status changes (`message_template_status_update`): update `WhatsAppTemplate`, and stop offering paused or rejected templates.
- [ ] Repeated webhook deliveries are idempotent (Meta retries). Use the message id plus status as the key.

### Phase 6: Opt-in, quality and rules
- [ ] Guardian form: "Agreed to WhatsApp messages" switch (records who, when and the source). Bulk opt-in import from a CSV with a confirmation of consent.
- [ ] Quality watch: daily read of the phone number's quality rating and messaging limit from the Graph API. Alert support on a drop; show "WhatsApp paused" to schools if Meta pauses sending.
- [ ] Per-school caps or a confirmation step for very large WhatsApp sends, to protect the shared number's quality rating.

### Phase 7: Rollout
- [ ] Development with Meta's **test number** (it can only send to up to 5 registered recipient numbers **(verify)**).
- [ ] Production number, approved templates, team phones only (pilot school = Atom's demo school).
- [ ] 1–2 pilot schools with opted-in guardians. Watch delivered and read rates, failures by code, the quality rating, and credits against Meta's invoice (extend `scripts/sms-reconcile.ts` to cover WhatsApp).
- [ ] Everyone; help article on opt-in, templates and costs.

---

## Setup checklist: what you need before starting

### Meta business account (longest lead time, so start first)
- [ ] **Meta business portfolio** (business.facebook.com) for the company, owned by an admin with a personal Facebook account that has two-factor authentication on. Add a second admin so the account can't get locked out.
- [ ] **Business verification** in the portfolio's Security Centre. It usually needs:
  - the legal business name exactly as on the certificate of incorporation;
  - the business address and phone number;
  - **a website on a domain you own** that shows the business name, and an email address on that domain;
  - documents such as the certificate of incorporation, TIN certificate or a utility bill showing the name and address.

  It often takes **days to a couple of weeks**, and resubmissions are common when the name or address differs anywhere **(verify current requirements)**.
- [ ] **Meta developer account** and an **app** (type "Business") at developers.facebook.com, linked to the portfolio, with the **WhatsApp** product added. This gives you a **test phone number** and a temporary access token straight away, so Phase 1–3 coding can start before verification.

### WhatsApp Business Account and number
- [ ] **Phone number** for Atom's WhatsApp sender. It must be able to receive an SMS or a call for the one-time code, and **must not be in use on the WhatsApp or WhatsApp Business app**. Either use a fresh number, or delete the WhatsApp account on it first. A dedicated MTN/Airtel line kept active works.
- [ ] **Display name** (e.g. "Atom School"): reviewed by Meta, and must match the verified business or its brand. Approval can take a few days.
- [ ] **Two-step verification PIN** for the number (set when registering it in the API). Keep it in the password manager.
- [ ] **Payment method** on the WABA (credit card or Meta invoicing) for message charges. Sends fail without one.
- [ ] **Permanent access token**: create a **System User** in the business portfolio, give it the app and the WABA with `whatsapp_business_messaging` and `whatsapp_business_management` permissions, and generate a token that doesn't expire. The developer-page token expires after about 24h.
- [ ] Note the ids: **WABA id**, **phone number id**, **app id**, **app secret**.

### Templates (submit early: approval can be minutes or days, and rejections teach you the rules)
- [ ] Write the Utility templates from Decision 2 with sample values, and submit them in WhatsApp Manager.
- [ ] Submit `school_notice` early to find out whether Meta accepts a general notice as Utility.

### Webhook
- [ ] In the app's WhatsApp → Configuration: callback URL `https://<api-domain>/api/webhooks/whatsapp`, verify token = `WHATSAPP_VERIFY_TOKEN`. Subscribe to `messages` (which includes statuses) and `message_template_status_update`.
- [ ] Previews: a separate app or test number, or leave it unset (Meta allows one callback URL per app).

### Pricing
- [ ] Look up Meta's current per-message rates for **Uganda** by category (Utility, Marketing) and the currency they bill in, to set credits per WhatsApp message (Decision 5).

### Legal and privacy
- [ ] Terms and Privacy Policy: guardians' phone numbers and message content are shared with Meta (WhatsApp) for delivery; schools must collect consent for WhatsApp; how to opt out. Builds on the SMS wording.
- [ ] Meta's WhatsApp Business and Commerce policies: school notices are fine; no prohibited content; honour opt-outs.
- [ ] PDPO (Uganda) registration already covers processing phone numbers; add WhatsApp/Meta as a processor in your records.

### Environment variables (local `.env`, Vercel Preview and Production)
```
WHATSAPP_ENABLED=false
WHATSAPP_PROVIDER=log               # log | cloud
WHATSAPP_ALLOW_LIVE=false           # live token outside production only logs unless true
WHATSAPP_PILOT_SCHOOL_IDS=
WHATSAPP_GRAPH_VERSION=             # e.g. the current Graph API version (verify)
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_WABA_ID=
WHATSAPP_ACCESS_TOKEN=              # System User token
WHATSAPP_APP_SECRET=                # checks webhook signatures
WHATSAPP_VERIFY_TOKEN=              # long random string, also typed into the Meta webhook setup
```

### Testing
- [ ] Up to 5 team numbers registered as test recipients on the test number.
- [ ] Team phones on MTN and Airtel with WhatsApp installed, for the live test.

---

## Risks

- **`school_notice` rejected or re-classed as Marketing.** Then general announcements stay on SMS/email, and WhatsApp covers attendance, fees and reports only. Find out in Phase 0 by submitting early.
- **Shared-number quality.** One school's spammy use can lower the rating for every school. Mitigate with Utility-only templates, opt-in, caps on big sends, and the quality alerts in Phase 6.
- **Opt-in friction.** Few guardians opted in means few WhatsApp messages. The SMS fallback keeps messages reaching parents while opt-ins grow.
- **Price changes.** Meta changes pricing often. Keep the credits per template category in config, and reconcile monthly.
- **Raw body for signatures.** `rawBody: true` must not break other routes' body parsing; test the whole app after the change.
