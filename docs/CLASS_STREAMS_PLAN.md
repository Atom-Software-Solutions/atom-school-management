# Class streams

> **Progress: 85%** · 12 of 14 tasks done · auto-updated by `npm run plans:progress`

Some schools split a class into streams (S1 East, S1 West). Others don't. The School Admin chooses in the School profile.

## Decisions
- **Setting:** `School.uses_streams` (default off). Only the School Admin changes it, in the School profile. When it's off, everything works as it does today.
- **A stream is its own class, linked under a parent class** (option 2). `ClassroomDefinition` gets `parent_id` (the class it belongs to) and `stream_name` ("East"). Its `name` is the full name ("S1 East"), so every screen that already shows a class name shows the stream correctly.
- A stream copies its parent's `ordinal` and `level`. Ordinals stay unique only among top-level classes, so ordering, promotions and "next class" keep working.
- **Students are enrolled into a stream** once the class has streams. A class with streams can't take enrollments directly. A class with no streams works as it does today, even when the setting is on.
- Each stream has its own enrollments, results, assessments and class position, because it's a real class. Class-wide figures (all S1 streams together) are added on top.
- Turning the setting off hides streams in the app but doesn't delete them. It can't be turned off while any stream has active students.

## Phase 1: structure (this branch)
- [x] Schema: `School.uses_streams`; `ClassroomDefinition.parent_id`, `stream_name`, self-relation; migration.
- [x] School profile: School Admin can turn `usesStreams` on or off (refused while streams have active students). Returned in memberships and profile so the app knows.
- [x] API: `POST /classroom-definitions/:id/streams` `{ streamName }` creates "S1 East"; list returns `parentId`, `streamName`; rename or archive a stream with the existing endpoints. Ordinal checks ignore streams; changing a parent's ordinal, level or name updates its streams.
- [x] Enrollment refuses a class that has streams ("Choose a stream of S1").
- [x] Tests for the pure rules (stream naming, ordinal checks, enroll target).
- [x] Frontend: School profile switch; Classes page shows streams under their class, with Add stream, Rename and Remove; class pickers for enrollment list streams in place of parents that have them.

Notes from building Phase 1:
- A class that already has enrolled students can't get its first stream; move the students out first. Otherwise they'd be left outside every stream.
- Removing a class with active streams is refused; remove its streams first.
- Fixed on the way: renaming a class through `PATCH /classroom-definitions/:id` used to clear its level when no level was sent.
- Class pickers across the app (results, assessments, enrollment) list streams in place of a class that has them, through `enrollableClasses` in the app's `lib/streams.ts`.
- Migration `20261213150000_class_streams` is applied to the test database, not yet to production.

## Phase 2: promotions and results (done)
- [x] Promotions: from a stream, the next class is the next top-level class. If that class has a stream with the same name, students go there by default; otherwise the admin picks the stream for each student (put everyone in one, or spread evenly). Classes split into streams are left out of the overview. Promoting one student from their page accepts any stream of the next class.
- [x] Student Details promote: stays within the level (S4 / S6 complete instead, `POST students/:id/complete`); picks a stream when the next class has streams (same stream name by default).
- [x] Create Assessment for several classes at once (`classroomDefinitionIds[]`): one assessment per stream, each with its own marks; all checked before any is created; a class split into streams is refused. No migration: the `(component, name, year, term)` unique index never clashes because `term` is null on new assessments.
- [x] Report cards: class and stream shown separately ("Senior 2" / "East"); "Position in East: 2nd of 8" and "Position in Senior 2: 5th of 15" (just "Position" for a class without streams). Averages for positions use the same subject scoring as the card (`report-ranking.ts`); ties share a position; students without marks aren't ranked.
- [x] Results "By Classroom": lists whole classes; a class with streams loads all its streams (Stream column; each stream's copy of a test shares one column). Assessments for several classes only for streams of one class.
- [x] Results "By Classroom": "All streams / East / West" filter on the loaded class.

## Phase 3: fees and reporting
- [ ] Fee structures set on a parent class apply to all its streams.
- [ ] Dashboard and billing reports: group streams under their class.

## Assessments & Grades follow-ups (2026-12-13, done)

- [x] Marks can be corrected: `GET assessments/:id/mark-sheet` (every student in the class, with their mark) and `POST grades/marks` (create, update or clear with score null; all or nothing, over-maximum marks named).
- [x] Grading moved from Subjects into Results → By Assessment: pick a whole class (streams merged), the sheet loads by itself, edit marks inline, unsaved edits survive navigation.
- [x] Stored letter grades use the report card scale (grading-scale.ts).
- [x] Report template samples moved to School profile → Report card templates (preview dialogs).
- [x] Results remembers the last tab; By Classroom loads once year, term and class are picked.
- [x] Migrations class_streams, class_teacher, school_chats_enabled applied to production (approved).
