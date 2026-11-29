-- AlterTable
ALTER TABLE "user_mgt"."User" ADD COLUMN "password_set_at" TIMESTAMP(3);

-- Existing users already have a password they chose
UPDATE "user_mgt"."User" SET "password_set_at" = "created_at" WHERE "password_set_at" IS NULL;
