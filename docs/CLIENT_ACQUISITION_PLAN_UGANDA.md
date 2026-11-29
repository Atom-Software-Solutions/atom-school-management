# Client Acquisition Plan — Uganda (Claude-Assisted)

> **Progress: 0%** · 0 of 33 tasks done · auto-updated by `npm run plans:progress`

> Goal: find, qualify and sign Ugandan **primary and secondary schools** that still run
> manual/paper processes and can afford **≥ UGX 500,000 / month**.
> Builds on: [Go-To-Market Plan for Kampala](./%23%20Go-To-Market%20Plan%20for%20Kampala.txt),
> [Sales Pitch](./%23%20Sales%20Pitch.md), [Demo Script](./%23%20Demo%20Script.txt).

**Status:** Not started · **Last updated:** 2026-11-24

---

## Ideal Customer Profile (ICP)

| Attribute | Target |
|---|---|
| Country / focus areas | Uganda: Kampala, Wakiso, Mukono, Entebbe first; then Jinja, Mbarara, Gulu, Mbale, Masaka, Fort Portal |
| School types | Private primary (P1–P7), private secondary (O-Level S1–S4, A-Level S5–S6), mixed nursery+primary, boarding schools |
| Size | ~300+ students (affordability proxy — see below) |
| Ownership | Private / proprietor-owned, church-founded (Catholic, Anglican, Muslim, SDA foundations), small school groups. Government UPE/USE schools are low priority (budget-constrained). |
| Decision-makers | Proprietor / Director, Head Teacher, Bursar, Director of Studies (DOS) |
| "Not automated" signals | Paper or Excel report cards; fees paid only by bank slip with manual reconciliation; no parent portal; results shared on noticeboards/WhatsApp photos; admissions by paper form; website missing or outdated; Facebook page is the main online presence |

### Affordability check (≥ UGX 500K/month)
UGX 500K/month ≈ UGX 1.5M per term. Rough qualifiers (any 2):
- Fees ≥ ~UGX 400K per term per child (day) or boarding school
- ≥ 300 students (cost is < UGX 2K per student per term)
- Multiple campuses / sections (nursery + primary, O + A level)
- Signs of investment: school buses, new buildings, paid ads, a branded website
- Located in a mid/high-income area (e.g. Ntinda, Kira, Naalya, Muyenga, Bukoto, Kansanga, Najjera, Entebbe)

### Lead score (1–5)
`+1` fits size/fees · `+1` clear manual-process signal · `+1` reachable decision-maker contact · `+1` boarding or multi-section · `+1` in a priority area. Work 4–5 first.

---

## Phase 0 — Foundations (Week 1)

- [ ] Confirm pricing tiers in UGX (e.g. Starter 500K/month, Standard, Group) aligned with Billing/Subscriptions in the app; consider a termly price (paid 3 months at a time, matching how Ugandan schools get their money)
- [ ] Localise the pitch: UNEB-aligned grading (PLE aggregates, UCE/new lower-secondary competency-based curriculum, UACE points), termly report cards, **Mobile Money (MTN MoMo / Airtel Money)** fee payments, SMS to parents
- [ ] Update [Sales Pitch](./%23%20Sales%20Pitch.md) with Uganda-specific pain points: end-of-term report rush, fee defaulter tracking, mark entry by teachers
- [ ] Prepare a demo tenant seeded with a realistic Ugandan school (P1–P7 and S1–S6 classes, streams, terms)
- [ ] Have Claude produce: a 1-page PDF flyer, a 10-slide deck, a WhatsApp-friendly pitch message, and a short landing page with "Book a demo"
- [ ] Set up the lead tracker (Google Sheet) with these columns:
  `School | District | Area | Level (Pri/Sec/Both) | Day/Boarding | Est. students | Est. fees/term | Website | Facebook | Phone | Email | Contact name/role | Manual signals | Score | Source URL | Status | Last touch | Next step`
- [ ] Register the business details needed to appear legitimate (business name, UGX invoicing, local phone/WhatsApp Business number)

## Phase 1 — Build the Lead List with Claude (Weeks 1–2)

- [ ] **Sources to have Claude search** (public info only):
  - Ministry of Education and Sports (MoES) school lists / EMIS data
  - UNEB centre lists (exam centres = registered schools with candidates)
  - Google Maps listings ("primary school Ntinda", "secondary school Wakiso", etc.)
  - School Facebook pages and websites
  - Directories: Yellow Pages Uganda, schoolsinuganda-type listings, "top schools" articles (New Vision, Daily Monitor) for PLE/UCE rankings
  - Associations: National Private Educational Institutions Association (NPEIA), foundation-body school lists
- [ ] Run batches using the prompt template below, ~25–50 schools per area
- [ ] Have Claude enrich each row: check website/Facebook for manual-process signals and fee/boarding hints
- [ ] Have Claude de-duplicate and score
- [ ] Human spot-check ~10% of rows (phone numbers and names can be wrong)
- [ ] Target: **200 qualified leads** (score ≥ 3) by end of Week 2

**Prompt template — lead research**
```
Find 30 private primary and secondary schools in <AREA>, Uganda.
Use only public sources (Google Maps, school websites, Facebook pages,
MoES/UNEB lists, news rankings). For each school return CSV columns:
School, District, Area, Level, Day/Boarding, Est. students, Est. fees/term,
Website, Facebook, Phone, Email, Contact role, Manual signals, Score (1-5), Source URL.
Manual signals = evidence they do NOT use a school management system
(paper reports, bank-slip fees, results posted as photos, no portal).
Score using: fits size/fees, manual signal, reachable contact,
boarding/multi-section, priority area. Mark unknowns as "?" — do not guess.
```

## Phase 2 — Outreach (Weeks 2–5)

Ugandan schools respond best to **WhatsApp, phone calls and in-person visits**; email is secondary.

- [ ] Claude drafts a personalised message per lead referencing one specific detail (recent PLE/UCE results, new campus, a Facebook post about report day)
- [ ] Email: Claude creates **Gmail drafts** for review; you send manually (no bulk automation)
- [ ] WhatsApp: Claude writes short messages; send from a WhatsApp Business number, ≤ 30/day
- [ ] Phone script: Claude prepares a 60-second call script (in English; optional Luganda greeting) asking for the Bursar/DOS
- [ ] **Walk-in visits:** plan daily routes of 5–8 schools per area (Claude groups leads geographically); bring the printed flyer
- [ ] Timing: target **mid-term and the weeks before end-of-term reports** (pain is highest); avoid exam periods (PLE/UCE/UACE in Oct–Nov) and opening weeks
- [ ] Follow-up cadence: Day 0 message → Day 3 call → Day 7 value message (sample report card) → Day 14 visit / final note
- [ ] Log every touch in the tracker

**Prompt template — outreach**
```
Write a short WhatsApp message (max 80 words) and an email (max 150 words)
to the <ROLE> of <SCHOOL> in <AREA>. Personal hook: <DETAIL>.
Pain to address: <MANUAL SIGNAL>. Offer: free 30-minute demo and a
one-term pilot. Tone: respectful, professional Ugandan English. Include opt-out line.
```

## Phase 3 — Demos, Pilots & Closing (Ongoing)

- [ ] Before each demo, Claude writes a brief: school profile, likely pains, objections and answers ("we already use Excel", "internet is unreliable", "teachers aren't tech-savvy", "too expensive"), and the recommended plan
- [ ] Run the demo per [Demo Script](./%23%20Demo%20Script.txt), showing their own class structure and a sample report card
- [ ] Offer a **one-term pilot** (free or discounted) with free student data import from their Excel registers
- [ ] Claude drafts the proposal + termly invoice in UGX after the demo
- [ ] Onboarding checklist: import students, set up terms/classes/subjects, train DOS and teachers (on-site session), set up MoMo fee collection
- [ ] At pilot end: convert to paid; collect a testimonial or case study

## Phase 4 — Scale & Automate (Month 2+)

- [ ] Weekly Claude routine (`/schedule`): research 25 new schools in the next area, append to the tracker, draft outreach
- [ ] Pipeline dashboard (Claude artifact): leads by stage, reply/demo/close rates, MRR in UGX
- [ ] Referral programme: one month free for each referred school that signs
- [ ] "Powered by Atom" footer on report cards and parent messages
- [ ] Partner channels: NPEIA, foundation-body education secretaries, district education officers, school-supply vendors, school-fees bank partners
- [ ] Present at head teachers' associations / proprietors' meetings and education expos

---

## Compliance & Guardrails
- Use only publicly listed **business** contacts; comply with Uganda's **Data Protection and Privacy Act, 2019** (register with PDPO when processing school data)
- Low volume, personalised messages; always include an opt-out and honour it
- Claude researches and drafts; a human verifies facts and sends every message
- Never misrepresent affiliation (e.g. implying MoES/UNEB endorsement)

## Targets / KPIs

| Metric | Target |
|---|---|
| Qualified leads (score ≥ 3) | 200 by Week 2, +100/month |
| Reply / conversation rate | ≥ 15% (WhatsApp + calls) |
| Conversations → demo | ≥ 30% |
| Demo → pilot | ≥ 40% |
| Pilot → paid (≥ UGX 500K/month) | ≥ 60% |
| Paying schools | 5 by end of Month 3, 15 by Month 6 |

## Progress Log
- 2026-11-24 — **Phase 1, batch 1 (Ntinda, Kisaasi, Kira):** 17 schools in
  [leads/uganda_leads_batch1_ntinda_kisaasi_kira.csv](./leads/uganda_leads_batch1_ntinda_kisaasi_kira.csv).
  7 scored 4 (priority), 6 scored 3, 4 deprioritised (govt school or premium international likely already on a system).
  Public sources rarely list phone/email/enrolment → contacts must be gathered by Google Maps / Facebook lookup or walk-in.

## Decisions & Notes
- 2026-11-24: Premium international schools (IB/Cambridge, USD fees) score lower — they can pay but usually already run a SIS. Core target = mid-tier private schools.
- 2026-11-24: Focus on private primary & secondary schools in Uganda; minimum price point UGX 500K/month; Kampala metro first.
