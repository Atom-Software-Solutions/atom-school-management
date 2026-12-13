-- Sign-up approval: self-registered accounts wait for support before creating a school.
-- Existing users get the default APPROVED.
CREATE TYPE "user_mgt"."ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "user_mgt"."User"
  ADD COLUMN "approval_status" "user_mgt"."ApprovalStatus" NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "approval_decided_at" TIMESTAMP(3),
  ADD COLUMN "approval_decided_by" TEXT,
  ADD COLUMN "approval_reason" TEXT,
  ADD COLUMN "approval_notified_at" TIMESTAMP(3);

CREATE INDEX "User_approval_status_idx" ON "user_mgt"."User"("approval_status");
