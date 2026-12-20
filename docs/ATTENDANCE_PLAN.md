# Attendance: implementation plan

Branch: `ft-attendance` (backend), `ft-attendance` (frontend).

## Decisions

- **One register a day per class.** A class with streams takes one register per stream; a class without streams takes one for the class.
- **Any teacher or school admin** can take or correct any class's register.
- **Statuses:** Present, Absent, Late, Excused (absent with a reason). A note is optional on any mark.
- **Who is on the register:** the students in that class on that date, using the same rule as term-aware enrollment: an enrollment that is attended or withdrawn, not deleted, started on or before the date, and not ended before it. A student who joins or leaves mid-term appears only on the days they were in the class.
- **Which days:** only days inside one of the year's terms (holidays are refused), and never a future date. Weekends are allowed (some schools have Saturday classes). The dashboard only chases untaken registers on weekdays in a term (`registersExpected`).
- **Complete registers (QA 2026-12-16):** a save must mark every student in the class that day, so a register is never half-taken; deleted students are left out of that check.
- **Safe saves (QA 2026-12-20):** the register carries a `version` (its `updated_at`); a save from an older copy gets 409 and the page reloads. Saves write only the marks that changed, so the audit trail shows each mark's old and new value, named by student.
- **Corrections:** teachers can change a register up to 7 days after its date; admins at any time. Every save is recorded in the audit log.
- **Not in v1:** alerts to guardians (absence emails, later SMS), per-lesson registers (needs timetables), and attendance on report cards. Listed as Phase 4.

## Data model (`student_mgt` schema)

```prisma
enum AttendanceStatus { PRESENT ABSENT LATE EXCUSED }

model AttendanceRegister {
  id                      String   @id @default(uuid())
  school_id               String
  classroom_definition_id String   // the stream, or the class if it has no streams
  academic_year_id        String
  term_template_item_id   String   // the term the date falls in
  date                    DateTime @db.Date
  taken_by_id             String
  updated_by_id           String?
  created_at / updated_at
  records                 AttendanceRecord[]
  @@unique([classroom_definition_id, date])
  @@index([school_id, date])
  @@index([academic_year_id, term_template_item_id])
}

model AttendanceRecord {
  id          String @id @default(uuid())
  register_id String
  student_id  String
  status      AttendanceStatus
  note        String?
  @@unique([register_id, student_id])
  @@index([student_id])
}
```

Unmarked days are simply missing registers. A summary counts only days that have a register.

## API (`/api/attendance`, roles SCHOOL_ADMIN and TEACHER, school-scoped)

| Method | Path | Purpose |
|---|---|---|
| GET | `/register?classId&date` | Roster for that class and date, with any marks already saved |
| PUT | `/register` | Save a register `{ classId, date, records: [{ studentId, status, note? }] }`; creates or replaces |
| GET | `/summary?yearId&termId&classId` | Per student: days marked, present, late, absent, excused, attendance % |
| GET | `/students/:studentId?yearId&termId` | One student's daily marks and totals |
| GET | `/overview?date` | For the dashboard: registers taken vs not yet taken today, and the day's attendance rate |

Attendance % = (present + late) / days marked. Excused days count as marked but not present; shown separately.

## Frontend

- **Attendance** page in the sidebar, with tabs (kept in the URL):
  - **Take register:** pick class (or stream) and date (defaults to today); everyone starts as Present, tap to change; Save. Shows who took it and when, if it was already taken.
  - **Reports:** pick year, term and class; table of students with their totals and %, lowest first; export to spreadsheet.
- **Student details:** an Attendance section with the term's totals and the days missed.
- **Dashboard:** "Today's attendance" card: the day's rate and the classes whose register isn't taken yet.

## Tasks

### Phase 1: backend (done 2026-12-16)

Routes are under `/api/schools/:schoolId/attendance/...` like the results API. Saves are audited by the existing audit capture, with no extra code. Migration `20261215090000_attendance` is applied to the test DB only.

- [x] Prisma models and migration (test DB only)
- [x] Date and roster rules (`attendance-rules.ts`) with unit tests: term for a date, holiday and future refused, roster on a date, 7-day teacher edit window
- [x] `AttendanceService` + controller: register get/save, summary, student history, overview
- [x] Audit log entry on each save
- [x] Service tests

### Phase 2: frontend register and reports (done 2026-12-16)

Export is a CSV file (opens in Excel). In Reports, a class with streams is reported as one class covering all its streams.

- [x] API client and hooks
- [x] Attendance page: Take register tab
- [x] Attendance page: Reports tab with export
- [x] Sidebar entry for admins and teachers

### Phase 3: wider use (done 2026-12-16)

The overview endpoint also returns today's term (null in a holiday), so the dashboard shows "Holiday" instead of every class as not taken. Help articles: `45-take-attendance.md`, `46-attendance-reports.md`; the roles table gained an Attendance row.

- [x] Attendance section on Student details
- [x] Dashboard "Today's attendance" card
- [x] Ask Atom help text for attendance

### Phase 4: later
- [ ] Absence email to guardians (then SMS when it exists)
- [ ] Days present / absent on report cards
- [ ] Per-lesson registers once timetables exist

## Production rollout

1. Merge and promote both repos.
2. Run the migration on production (with the user's go-ahead).
