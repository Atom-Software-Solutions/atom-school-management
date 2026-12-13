-- Billing (school fees) is switched on or off per school by Atom support (SUPER_ADMIN).
-- Existing schools keep billing on.
ALTER TABLE "user_mgt"."School" ADD COLUMN "billing_enabled" BOOLEAN NOT NULL DEFAULT true;
