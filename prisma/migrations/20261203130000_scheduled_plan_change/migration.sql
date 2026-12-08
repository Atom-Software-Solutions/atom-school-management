-- Phase 4b: a downgrade waits for the end of the paid period
ALTER TABLE "subscription_mgt"."SchoolSubscription"
  ADD COLUMN "scheduled_plan_id" TEXT,
  ADD COLUMN "scheduled_from" TIMESTAMP(3);

ALTER TABLE "subscription_mgt"."SchoolSubscription"
  ADD CONSTRAINT "SchoolSubscription_scheduled_plan_id_fkey" FOREIGN KEY ("scheduled_plan_id") REFERENCES "subscription_mgt"."SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "SchoolSubscription_scheduled_from_idx" ON "subscription_mgt"."SchoolSubscription"("scheduled_from");
