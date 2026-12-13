-- Staff chat ("My Chats") can be switched off per school in School profile. On for existing schools.
ALTER TABLE "user_mgt"."School" ADD COLUMN "chats_enabled" BOOLEAN NOT NULL DEFAULT true;
