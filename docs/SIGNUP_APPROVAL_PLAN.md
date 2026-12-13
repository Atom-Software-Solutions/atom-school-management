# Sign-up approval

> **Progress: 100%** · 10 of 10 tasks done · auto-updated by `npm run plans:progress`

Closes security review 2026-12-13 finding **I-3** (anyone can self-register and create schools at once).

## Decisions
- Self-registered accounts start as `PENDING`. Every other account (created by an admin, invited, existing) is `APPROVED`.
- Approval happens **in the app** by a `SUPER_ADMIN` (support). Emails carry no approve/reject links.
- A pending user can still log in and be invited into other schools in any role.
- A pending or rejected user can't create a school (`POST /schools` returns 403).
- No social sign-up exists (only `passport-jwt`), so `POST /auth/register` is the only way in.

## Steps
- [x] Schema: `ApprovalStatus` enum + `User.approval_status` (default `APPROVED`), `approval_decided_at`, `approval_decided_by`, `approval_reason`, `approval_notified_at`. Migration `20261213120000_signup_approval` (existing users stay `APPROVED`).
- [x] `register()` creates the user as `PENDING` and emails `SUPPORT_EMAIL` (escaped names, link to the support page only). A failed email doesn't block sign-up.
- [x] `SchoolsService.create()` refuses non-approved creators.
- [x] `approvalStatus` is returned in register / login / profile responses so the frontend can show "awaiting approval".
- [x] `GET /support/signups?status=PENDING` and `PATCH /support/signups/:id` `{ decision: 'APPROVE' | 'REJECT', reason? }` (SUPER_ADMIN only). The user is emailed the result.
- [x] Daily cleanup re-sends failed support notifications (`approval_notified_at` null).
- [x] Frontend (Asset-Manager): support page `/support/signups` (Waiting / Approved / Rejected tabs, search, Approve, Reject with an optional reason), "Sign-ups" nav item for SUPER_ADMIN.
- [x] Frontend: "awaiting approval" notice on Create School for PENDING / REJECTED users (uses `approvalStatus` from login / profile).
- [x] `School.domain` is a unique slug of the name (`-2`, `-3`, ... when taken); migration `20261213140000_school_domain_unique` renames any existing duplicates first.
- [x] Apply the migrations (test DB first, then prod). Test: all applied 2026-12-13. Prod: all applied 2026-12-13.
