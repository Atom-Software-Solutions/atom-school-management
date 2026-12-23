-- Attendance (daily class registers) is switched on or off per school by its School Admin.
-- Existing schools keep attendance on.
ALTER TABLE "user_mgt"."School" ADD COLUMN "attendance_enabled" BOOLEAN NOT NULL DEFAULT true;
