-- AlterEnum
ALTER TYPE "user_mgt"."LifecycleAction" ADD VALUE 'ROLE_CHANGED';

-- AlterTable: each school membership gets its own role
ALTER TABLE "user_mgt"."SchoolAdmin" ADD COLUMN "role" "user_mgt"."Role" NOT NULL DEFAULT 'TEACHER';

-- Backfill: everyone keeps the role they have today; any other account with a membership is an admin
UPDATE "user_mgt"."SchoolAdmin" sa
SET "role" = CASE WHEN u."role" IN ('SCHOOL_ADMIN', 'TEACHER', 'BURSAR') THEN u."role" ELSE 'SCHOOL_ADMIN'::"user_mgt"."Role" END
FROM "user_mgt"."User" u
WHERE u."id" = sa."user_id";

-- CreateIndex
CREATE INDEX "SchoolAdmin_school_id_role_idx" ON "user_mgt"."SchoolAdmin"("school_id", "role");
