-- New schools start with staff chat, attendance and billing off. The School Admin turns chat and
-- attendance on in School profile; Atom support turns billing on. Existing schools keep their settings.
ALTER TABLE "user_mgt"."School" ALTER COLUMN "chats_enabled" SET DEFAULT false;
ALTER TABLE "user_mgt"."School" ALTER COLUMN "attendance_enabled" SET DEFAULT false;
ALTER TABLE "user_mgt"."School" ALTER COLUMN "billing_enabled" SET DEFAULT false;
