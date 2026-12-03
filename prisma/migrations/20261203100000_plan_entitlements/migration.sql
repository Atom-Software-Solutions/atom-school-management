-- Phase 4b: each plan's limits and features
ALTER TABLE "subscription_mgt"."SubscriptionPlan"
  ADD COLUMN "monthly_message_credits" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "monthly_chat_questions" INTEGER,
  ADD COLUMN "max_students" INTEGER,
  ADD COLUMN "feature_whatsapp" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "feature_assistant_data" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "priority_support" BOOLEAN NOT NULL DEFAULT false;

-- Values decided 2026-11-29 (same for monthly and per-term plans)
UPDATE "subscription_mgt"."SubscriptionPlan" SET
  "monthly_message_credits" = 1500, "monthly_chat_questions" = 300
  WHERE "code" IN ('STARTER_MONTHLY', 'STARTER_TERM');
UPDATE "subscription_mgt"."SubscriptionPlan" SET
  "monthly_message_credits" = 3000, "monthly_chat_questions" = 1500,
  "feature_whatsapp" = true, "feature_assistant_data" = true
  WHERE "code" IN ('STANDARD_MONTHLY', 'STANDARD_TERM');
UPDATE "subscription_mgt"."SubscriptionPlan" SET
  "monthly_message_credits" = 6000, "monthly_chat_questions" = 5000,
  "feature_whatsapp" = true, "feature_assistant_data" = true, "priority_support" = true
  WHERE "code" IN ('PREMIUM_MONTHLY', 'PREMIUM_TERM');
