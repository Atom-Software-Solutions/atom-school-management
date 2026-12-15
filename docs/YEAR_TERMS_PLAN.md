# Term dates per academic year

> **Progress: 93%** · 14 of 15 tasks done · auto-updated by `npm run plans:progress`

A Term Template is shared by many years (production: "Standard 3 - Term Template" serves 2025, 2026 and 2027). Its terms carry `start_date`/`end_date`, but one set of dates can't fit several years, and in production they're all empty. So nothing knows when Term 2 of 2026 starts. Because of that:
- a student who joins in Term 2 still shows up in Term 1 mark sheets and report cards;
- a student who leaves after Term 1 can drop out of Term 1's results;
- invoices can't tell which terms a student was actually in, and an invoice's due date has no term start to fall back on.

## Decisions
- **New table `AcademicYearTerm`**: `id`, `academic_year_id`, `term_template_item_id`, `start_date`, `end_date`, timestamps. Unique on (`academic_year_id`, `term_template_item_id`). Dates are required.
- **The template keeps names and order only.** `TermTemplateItem.start_date`/`end_date` are dropped (Phase 3, after nothing reads them).
- **Other tables keep pointing at the template term.** Assessments, report cards, fee structures and invoices already store `academic_year_id` plus `term_template_item_id`; that pair finds the dated row. No foreign keys move and no live rows are rewritten.
- **Enrollment stays per year.** A student counts in a term when their enrollment overlaps it: `start_date <= term.end_date` and (`end_date` is null or `end_date >= term.start_date`). One shared helper in `enrollment-scope.ts`.
- **Year dates come from term dates.** The admin enters each term's dates when creating a year; the year starts when the first term starts and ends when the last term ends. Changing the first or last term's dates updates the year. Year dates can't be edited on their own. (Decided 2026-12-14.)
- **Rules for dates**: inside the year, in template order, not overlapping. Gaps between terms are allowed (holidays).
- **Current term** = the term whose dates contain today; in a holiday, the next one.
- API keeps returning terms with the template term's `id`, so the frontend and existing links don't change; `startDate`/`endDate` now come from the year's row.

## Phase 1: table and dates (no behaviour change)
- [x] Schema `AcademicYearTerm`; migration that also backfills a row per existing year and template term, dates split evenly across the year. Applied to the test DB; not yet production.
- [x] Pure helpers in `year-terms.ts`: validate term ranges (ordered, no overlap), year range from terms, even split, current term. Tests.
- [x] `createYear` takes `terms: [{ termId, startDate, endDate }]` and creates the year's terms; year dates derived. Old clients sending only `startDate`/`endDate` still work: the year is split evenly.
- [x] `listTerms`, `getYear`, dashboard scope, billing options and invoice due dates read dates from `AcademicYearTerm`. (`getTerm` is unused and left as is.)
- [x] `PATCH /years/:yearId/terms/:termId` `{ startDate, endDate }` (School Admin), validated against the other terms; refused for a closed year; updates the year's dates.
- [x] Frontend: Create Year asks for each term's dates; academic years are an accordion (active year open), each listing its terms with dates and a pencil to change them.

## Phase 2: use the dates
- [x] `inClassDuringTerm` / `attendedFilter` in `enrollment-scope.ts`, with tests. Withdrawn placements count for the terms they overlap.
- [x] Mark sheet, students-to-mark list and class results use the assessment's / selected term. Assessments without a term use the whole year.
- [x] Report cards: class generation, rank and positions use the term. (`classReportCardStudents` has no term and still lists the year.)
- [x] Invoice generation and fee-assignment eligibility use the term (year-wide fees use the year); due date falls back to the year's term start.
- [x] Dashboard enrolled/class counts use the selected term. Opening it with nothing chosen shows the term that's on today; choosing a year or "Whole year" shows the whole year.
- [x] Bulk enroll defaults the start date to the current term's start (school structure now returns each year's dated terms). So does the single-student form on Classes. The shared frontend `currentTermOf` now uses each year's own term dates (was template month/day), so every term picker defaults correctly.

Notes from building Phase 2:
- Enrollments made in the app before this default their start date to the day they were entered. Once real term dates are set, a student entered in Term 2 for a whole year drops out of Term 1. Fix such start dates before relying on term views.

## Phase 3: clean up
- [x] Stop reading and writing `TermTemplateItem.start_date`/`end_date`; drop the columns (migration `20261214120000_drop_template_term_dates`, applied to the test DB); template screens show names and order only. Unused `getTerm` removed.
- [x] Template updates change terms in place (ids kept) instead of delete-and-recreate, which year terms, assessments and invoices would block. Adding terms to a template in use is refused (each year would need dates). Fixed: a structure-only update failed with "No fields to update".
- [ ] Production: admins set real term dates for 2026; check the 14 students enrolled on 2026-12-14 have the right start dates.

Still kept on purpose: `createYear` accepts the old `startDate`/`endDate` (year split evenly) so the current frontend keeps working if the backend deploys first. Remove once the new frontend is live.

## Size and risk
- **Phase 1** touches the schema, about 6 backend reads of term dates (academics, dashboard, billing options, invoices) and one screen. Additive: existing rows and IDs are untouched, so nothing else changes.
- **Phase 2** is where behaviour changes. Seven services use the enrollment filter today (results, report cards, students, dashboard, invoices, fee assignments). The change is one helper plus passing the term in. Risk: wrong default dates hide students from a term. Mitigation: backfilled dates cover the whole year, so until an admin edits them every current student still counts in every term.
- **Phase 3** is a column drop, safe once nothing reads them.
