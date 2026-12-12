# Implementation Plan - Timetables

> **Progress: 0%** · 0 of 61 tasks done · auto-updated by `npm run plans:progress`

Let a school build its weekly class timetable in Atom, check it for clashes as it's made, and publish it so every teacher sees their own week, every class sees theirs, and the timetable can be printed for the notice board.

## Table of Contents
- [Goal and scope](#goal-and-scope)
- [How schools timetable today](#how-schools-timetable-today)
- [Design](#design)
- [Phase 0: Decisions and school research](#phase-0-decisions-and-school-research)
- [Phase 1: Teaching assignments (prerequisite)](#phase-1-teaching-assignments-prerequisite)
- [Phase 2: Bell schedule and timetable data model](#phase-2-bell-schedule-and-timetable-data-model)
- [Phase 3: Clash rules and timetable API](#phase-3-clash-rules-and-timetable-api)
- [Phase 4: Timetable editor UI](#phase-4-timetable-editor-ui)
- [Phase 5: Publishing, views and printing](#phase-5-publishing-views-and-printing)
- [Phase 6: Automatic generation](#phase-6-automatic-generation)
- [Phase 7: Pilot and rollout](#phase-7-pilot-and-rollout)
- [Later (not in this plan)](#later-not-in-this-plan)
- [Testing strategy](#testing-strategy)
- [Risks and open questions](#risks-and-open-questions)

---

## Goal and scope

**In scope**
- A school defines its **school day**: periods, breaks, lunch, and which days are taught (including Saturday where schools teach then).
- The school records **who teaches what**: teacher, subject, class, and lessons per week (including double periods).
- Admins build the timetable on a **week grid** per class, with Atom refusing or flagging clashes as they go: a teacher in two places, a class with two lessons, a room used twice, a teacher on a day they're unavailable.
- **Publish** a timetable for a term; teachers see their own week, admins see any class or teacher, and anyone can print a class or teacher timetable.
- **Automatic generation** of a first draft from the teaching assignments, which the admin then adjusts by hand.

**Out of scope (for now)**
- University lecture scheduling (courses, credit hours, lecture halls across faculties): a different problem. `InstitutionType.UNIVERSITY` schools don't see the feature in v1.
- Day-to-day cover for absent teachers (substitutions), exam timetables, and parent/student logins viewing the timetable. See [Later](#later-not-in-this-plan).

**Success measure:** at 2 pilot schools (one primary, one secondary), the published Term 1 timetable is built in Atom with zero clashes, and teachers use Atom (screen or printout) as the timetable of record for a full term without a parallel paper version.

---

## How schools timetable today

What we expect at Ugandan primary and secondary schools, to confirm in Phase 0:
- Built once a term (sometimes once a year) by the Director of Studies (DOS) or deputy, on paper, chalkboard grids or Excel, and it takes days.
- **Primary (P1–P7):** a class teacher teaches most subjects to their own class; specialist teachers (e.g. music, PE, religious education) move between classes. Few teacher clashes; the main constraints are the school day and subject periods per week.
- **Secondary (S1–S6):** subject teachers teach across many classes and **streams** (S2 East, S2 West). Teacher clashes are the hard part. Double periods for sciences (practicals) and labs are shared rooms.
- **A-level (S5–S6):** students take **combinations** (e.g. PCM, HEG), so a class splits into groups for some subjects. This needs "lesson groups", not just whole classes.
- Part-time teachers teach at more than one school and are available only on certain days. That's very common, and the reason teacher availability matters.
- Many schools teach on Saturday mornings. Boarding schools add prep and evening periods, which they may or may not want on the timetable.

Atom's existing models: classes are `ClassroomDefinition` (one per stream, e.g. "S2 East"), terms come from `TermTemplateItem`, teachers are `SchoolAdmin` rows with role `TEACHER`, and `Subject` belongs to a school. **Nothing yet links a teacher to a subject and class.** Phase 1 adds that, and results entry can use it too (only a class's own teachers enter its marks).

---

## Design

```
 SchoolDay (bell schedule)          TeachingAssignment
 periods, breaks, days      ┌──────  teacher × subject × class (or lesson group)
        │                   │        lessons/week, double periods, room needs
        ▼                   ▼
 Timetable (per school + term; DRAFT → PUBLISHED → ARCHIVED)
        │
        └── TimetableLesson: day × period(s) × assignment × room
                    ▲
         clash rules (pure, unit-tested) used by:
           • the API on every save          • the editor, live as you drag
           • the generator (Phase 6)        • the "check timetable" report
```

Principles:
- **One pure clash-rules module** (`timetables/clash.logic.ts`, no database), used by the API, the generator and the editor's checks. Same answers everywhere.
- **The server is the authority.** The editor shows clashes live, but every save is checked again on the server inside a transaction.
- **Drafts are safe to change; a published timetable is a record.** Publishing copies nothing: it freezes a version. Changing a published timetable makes a new draft version that replaces it when published ("v2 from 12 Feb").
- **Tenant scoping as everywhere else:** every model has `school_id`; services check membership and `assertActingSchool`.
- The **generator runs off the request path.** It can take longer than a Vercel function allows, so it runs in chunks driven by the browser, or as a queued job (decide in Phase 6).

---

## Phase 0: Decisions and school research
**Duration:** 3–4 days (in parallel with Phase 1)

**Tasks:**
- [ ] Interview 3–4 DOS/deputies (primary and secondary, day and boarding) and collect real timetables (photos or Excel) as test fixtures
- [ ] Confirm the period structures in use: same bell schedule all week? different for lower/upper school? Friday half day? Saturday?
- [ ] Decide v1 scope for **A-level combinations** (lesson groups) vs whole-class lessons only (proposed: whole class + optional groups in v1, see Phase 1)
- [ ] Decide whether boarding prep/evening periods belong on the timetable (proposed: optional extra periods, off by default)
- [ ] Decide who may edit: SCHOOL_ADMIN only, or a new "DOS" permission for a TEACHER (proposed: SCHOOL_ADMIN in v1; a DOS permission later)
- [ ] Decide the subscription plan(s) that include timetables and the plan-limit wording
- [ ] Write help article outlines in `docs/help/` (they feed the Ask Atom assistant)

---

## Phase 1: Teaching assignments (prerequisite)
**Duration:** 4–5 days

Who teaches what. Needed by timetables, and useful on its own for marks entry and class lists.

**Tasks:**
- [ ] `TeachingAssignment` (results_mgt): `school_id`, `academic_year_id`, `teacher_user_id`, `subject_id`, `classroom_definition_id`, `lesson_group_id?`, `lessons_per_week`, `double_periods_per_week` (default 0), `room_requirement?` (e.g. LAB), `notes?`; unique on `(academic_year_id, subject_id, classroom_definition_id, lesson_group_id)`
- [ ] `LessonGroup` (optional, for A-level combinations and split classes): `school_id`, `academic_year_id`, `name` (e.g. "S5 Physics"), members = one or more classes; students optionally linked
- [ ] `TeacherAvailability`: `school_id`, `teacher_user_id`, `day_of_week`, `period_from?`, `period_to?`, `available` (default: available every period). Covers part-time teachers
- [ ] Migration: generate with `prisma migrate diff` **without** `2>&1`, grep the SQL for CLI noise, apply to the **test** DB first (override `DATABASE_URL`)
- [ ] API: CRUD under `schools/:schoolId/teaching-assignments`, `@Roles('SCHOOL_ADMIN')` to write, TEACHER/BURSAR to read; validate the teacher is a current TEACHER or SCHOOL_ADMIN member and subject/class/year belong to the school
- [ ] "Copy assignments from last year" (classes promoted by ordinal, teachers kept), since most change little year to year
- [ ] Bulk entry: Excel template + import (reuse the student-import pattern and validation report)
- [ ] Teacher load summary: periods per week per teacher, flagged when over a school-set maximum
- [ ] Audit entries for create/update/delete (existing `audit/` pattern)
- [ ] Unit tests for validation; e2e test for cross-school refusal

---

## Phase 2: Bell schedule and timetable data model
**Duration:** 3–4 days

**Tasks:**
- [ ] `SchoolDay` (bell schedule): `school_id`, `name` (e.g. "Normal day", "Friday"), applies to `days_of_week[]`; a school can have more than one
- [ ] `DayPeriod`: `school_day_id`, `ordinal`, `label` ("P1", "Break", "Lunch"), `start_time`, `end_time` (local time, school's timezone), `kind` (LESSON | BREAK | LUNCH | ASSEMBLY | PREP)
- [ ] `Room` (optional): `school_id`, `name`, `kind` (CLASSROOM | LAB | ICT | HALL | FIELD), `capacity?`
- [ ] `Timetable`: `school_id`, `academic_year_id`, `term_template_item_id`, `version`, `status` (DRAFT | PUBLISHED | ARCHIVED), `effective_from`, `published_at?`, `published_by?`; at most one PUBLISHED per term (partial unique index)
- [ ] `TimetableLesson`: `timetable_id`, `teaching_assignment_id`, `day_of_week`, `day_period_id`, `span` (1 or 2 for doubles), `room_id?`, `locked` (the generator must keep it)
- [ ] DB constraints as a second line of defence: unique `(timetable_id, day_of_week, day_period_id, classroom)` and `(…, teacher)` via a denormalised `teacher_user_id` / `classroom_definition_id` on the lesson
- [ ] Migration (same procedure as Phase 1)
- [ ] Bell schedule API and settings screen; templates for common Ugandan day structures (8 × 40 min primary; 9–10 × 40 min secondary with 2 breaks)
- [ ] Unit tests for period ordering and overlap validation (no overlapping periods; breaks can't hold lessons)

---

## Phase 3: Clash rules and timetable API
**Duration:** 5–6 days

**Tasks:**
- [ ] `clash.logic.ts` (pure): given a timetable's lessons + assignments + availability + bell schedule, return clashes, each with a kind, the lessons involved and a readable message
  - Hard (block saving): teacher double-booked; class (or overlapping lesson groups) double-booked; room double-booked; lesson placed on a break; double period crossing a break; teacher unavailable
  - Soft (warn): more than N lessons of one subject on a day; a teacher with no break across M consecutive periods; teacher over max load; assignment under- or over-scheduled (lessons placed ≠ lessons_per_week)
- [ ] API under `schools/:schoolId/timetables`: create draft (empty, or copy of the published one), get grid by class / teacher / room, place / move / remove lesson, bulk save, `GET …/check`, publish, archive
- [ ] Every write re-runs the hard rules in a transaction with the timetable row locked (`SELECT … FOR UPDATE`) so two admins editing at once can't create a clash
- [ ] Publishing requires zero hard clashes; soft ones are listed for confirmation
- [ ] Editing a published timetable creates a new DRAFT version; publishing it archives the previous one from `effective_from`
- [ ] `@Roles('SCHOOL_ADMIN')` to write; TEACHER/BURSAR read published only; membership + `assertActingSchool` in the service (as in the rest of `academics/`)
- [ ] Audit entries for publish and for changes to a published version
- [ ] Unit tests for every rule (table-driven, including doubles across breaks and lesson groups); e2e tests for publish and cross-school refusal

---

## Phase 4: Timetable editor UI
**Duration:** 7–9 days

**Tasks:**
- [ ] Week grid (days × periods) for one class at a time, with a class switcher; breaks shown as greyed rows
- [ ] Side panel of **unplaced lessons** for the class (from assignments: "Maths – Mr. Okello – 4 of 6 placed")
- [ ] Drag to place / move / remove; double periods occupy two cells
- [ ] Live clash checks on drag (same rules, shipped to the browser or via `…/check`), shown in the cell and in a clash list
- [ ] Teacher view of the same draft, to see where a teacher is free before placing
- [ ] Lock / unlock lessons (kept by the generator)
- [ ] Keyboard and touch support (many admins use tablets or small laptops); works on a 1366×768 screen
- [ ] Conflict handling when another admin saved first (reload with a message, nothing lost)
- [ ] Empty states and first-time guide: bell schedule → assignments → timetable

---

## Phase 5: Publishing, views and printing
**Duration:** 4–5 days

**Tasks:**
- [ ] "My timetable" for teachers (today highlighted, the current period marked) on the dashboard
- [ ] Class, teacher and room timetables for admins; whole-school "master" grid (classes × periods for one day)
- [ ] PDF print (A4 landscape) for a class, a teacher, and the master timetable, reusing the report-card PDF pipeline (`@sparticuz/chromium` + React render)
- [ ] Excel export of the master timetable (many DOS still want to tweak a printout)
- [ ] Notify teachers when a timetable is published or changed (in-app; email optional, uses the existing email service and message credits)
- [ ] Ask Atom help articles: building a timetable, fixing clashes, printing

---

## Phase 6: Automatic generation
**Duration:** 8–12 days

**Tasks:**
- [ ] Choose the approach after a spike with the Phase 0 fixtures: greedy placement with backtracking and most-constrained-first ordering (teachers with least availability, doubles, labs), then local search to reduce soft-rule penalties
- [ ] Generator as a pure module (`generator.logic.ts`) using `clash.logic.ts`; never produces a hard clash; keeps locked lessons
- [ ] Run off the request path: time-boxed chunks (e.g. 20 s each) driven by the browser with progress, or a queued job (decide by measuring on Vercel)
- [ ] Result is a new DRAFT, never touching the published timetable; reports what it couldn't place and why ("Mr. Okello has 34 lessons but is available for 30 periods")
- [ ] Deterministic with a seed (repeatable runs; "try again" uses a new seed)
- [ ] Benchmarks on fixtures: a 24-stream secondary school places 100% of lessons with no hard clashes within 2 minutes
- [ ] Tests: property-based (no output ever has a hard clash), fixture regression tests

---

## Phase 7: Pilot and rollout
**Duration:** 2–3 weeks (elapsed)

**Tasks:**
- [ ] Feature flag per school (`settings.timetables_enabled`) and plan gating
- [ ] Pilot with 1 primary + 1 secondary school for Term 1: sit with the DOS for the first build
- [ ] Collect feedback weekly; fix blockers before wider release
- [ ] Measure: time to build the first timetable, clashes found at publish, teacher logins to view it
- [ ] Release to all plans that include it; announce with a short video and help articles

---

## Later (not in this plan)
- **Substitutions:** mark a teacher absent for a day, see their lessons, assign cover from free teachers, notify them.
- **Parent/student view** once those logins exist.
- **Exam timetables** (different shape: papers, invigilators, halls).
- **Attendance by lesson**, using the published timetable as the register.
- **Calendar export** (iCal) for teachers.
- **University** lecture scheduling.

---

## Testing strategy
- **Pure logic first:** clash rules and generator are database-free modules with table-driven unit tests, like `payment.logic.ts` and `session-limits.ts`.
- **Real fixtures:** anonymised timetables from Phase 0 schools as regression tests for both the rules and the generator.
- **Tenant isolation:** e2e tests that a school admin can't read or change another school's assignments, rooms or timetables, including via ids of another school's records.
- **Concurrency:** two simultaneous saves that would create a clash, where exactly one must succeed.
- **UI:** component tests for the grid; one end-to-end path (bell schedule → assignment → place → publish → teacher sees it).

---

## Risks and open questions

| Risk / question | Mitigation / owner |
|---|---|
| Schools' real constraints differ from these assumptions | Phase 0 interviews and fixtures gate the data model |
| A-level combinations make classes split | `LessonGroup` in Phase 1; **decide** in Phase 0 whether v1 includes it |
| Teaching assignments are tedious to enter | Copy from last year, Excel import, and assignments are useful beyond timetables (marks entry) |
| Generator can't place everything | Report exactly what and why; manual editor is always the fallback; locked lessons |
| Generator too slow for a Vercel function | Chunked runs driven by the browser, or a queued job; measured in Phase 6 |
| Two admins editing at once | Row lock on the timetable plus DB unique constraints |
| Mid-term changes confuse teachers | Versions with `effective_from`; notifications on publish |
| Who can edit (DOS is often a TEACHER) | **Decide** in Phase 0; SCHOOL_ADMIN only in v1 is proposed |
| Is the timetable a paid feature? | **Decide** plan placement in Phase 0 |
