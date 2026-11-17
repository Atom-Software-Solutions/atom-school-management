-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "subscription_mgt";

-- CreateEnum
CREATE TYPE "subscription_mgt"."SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED');

-- CreateEnum
CREATE TYPE "subscription_mgt"."MobileMoneyProvider" AS ENUM ('MTN', 'AIRTEL');

-- CreateEnum
CREATE TYPE "subscription_mgt"."SubscriptionPaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED');

-- CreateTable
CREATE TABLE "subscription_mgt"."SubscriptionSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "trial_days" INTEGER NOT NULL DEFAULT 30,
    "grace_days" INTEGER NOT NULL DEFAULT 7,
    "updated_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_mgt"."SubscriptionPlan" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'UGX',
    "interval_months" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_mgt"."SchoolSubscription" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "status" "subscription_mgt"."SubscriptionStatus" NOT NULL DEFAULT 'TRIALING',
    "plan_id" TEXT,
    "trial_started_at" TIMESTAMP(3) NOT NULL,
    "trial_ends_at" TIMESTAMP(3) NOT NULL,
    "current_period_start" TIMESTAMP(3),
    "current_period_end" TIMESTAMP(3),
    "canceled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchoolSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_mgt"."SubscriptionPayment" (
    "id" TEXT NOT NULL,
    "subscription_id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "interval_months" INTEGER NOT NULL,
    "provider" "subscription_mgt"."MobileMoneyProvider" NOT NULL,
    "payer_phone" TEXT NOT NULL,
    "status" "subscription_mgt"."SubscriptionPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "idempotency_key" TEXT NOT NULL,
    "provider_reference" TEXT,
    "provider_status" TEXT,
    "failure_reason" TEXT,
    "requested_by_user_id" TEXT,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "initiated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubscriptionPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_mgt"."SubscriptionProviderEvent" (
    "id" TEXT NOT NULL,
    "provider" "subscription_mgt"."MobileMoneyProvider" NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "provider_reference" TEXT,
    "event_type" TEXT,
    "payload" JSONB NOT NULL,
    "signature_valid" BOOLEAN NOT NULL,
    "payment_id" TEXT,
    "processed_at" TIMESTAMP(3),
    "processing_error" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionProviderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_mgt"."SubscriptionAuditLog" (
    "id" TEXT NOT NULL,
    "subscription_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPlan_code_key" ON "subscription_mgt"."SubscriptionPlan"("code");

-- CreateIndex
CREATE INDEX "SubscriptionPlan_is_active_idx" ON "subscription_mgt"."SubscriptionPlan"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "SchoolSubscription_school_id_key" ON "subscription_mgt"."SchoolSubscription"("school_id");

-- CreateIndex
CREATE INDEX "SchoolSubscription_status_idx" ON "subscription_mgt"."SchoolSubscription"("status");

-- CreateIndex
CREATE INDEX "SchoolSubscription_trial_ends_at_idx" ON "subscription_mgt"."SchoolSubscription"("trial_ends_at");

-- CreateIndex
CREATE INDEX "SchoolSubscription_current_period_end_idx" ON "subscription_mgt"."SchoolSubscription"("current_period_end");

-- CreateIndex
CREATE INDEX "SubscriptionPayment_school_id_idx" ON "subscription_mgt"."SubscriptionPayment"("school_id");

-- CreateIndex
CREATE INDEX "SubscriptionPayment_status_idx" ON "subscription_mgt"."SubscriptionPayment"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPayment_school_id_idempotency_key_key" ON "subscription_mgt"."SubscriptionPayment"("school_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPayment_provider_provider_reference_key" ON "subscription_mgt"."SubscriptionPayment"("provider", "provider_reference");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionProviderEvent_dedupe_key_key" ON "subscription_mgt"."SubscriptionProviderEvent"("dedupe_key");

-- CreateIndex
CREATE INDEX "SubscriptionProviderEvent_provider_provider_reference_idx" ON "subscription_mgt"."SubscriptionProviderEvent"("provider", "provider_reference");

-- CreateIndex
CREATE INDEX "SubscriptionAuditLog_subscription_id_idx" ON "subscription_mgt"."SubscriptionAuditLog"("subscription_id");

-- AddForeignKey
ALTER TABLE "subscription_mgt"."SchoolSubscription" ADD CONSTRAINT "SchoolSubscription_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "user_mgt"."School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_mgt"."SchoolSubscription" ADD CONSTRAINT "SchoolSubscription_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_mgt"."SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_mgt"."SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscription_mgt"."SchoolSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_mgt"."SubscriptionPayment" ADD CONSTRAINT "SubscriptionPayment_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_mgt"."SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_mgt"."SubscriptionProviderEvent" ADD CONSTRAINT "SubscriptionProviderEvent_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "subscription_mgt"."SubscriptionPayment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_mgt"."SubscriptionAuditLog" ADD CONSTRAINT "SubscriptionAuditLog_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscription_mgt"."SchoolSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Data: default platform settings (30-day trial, 7-day grace).
INSERT INTO "subscription_mgt"."SubscriptionSettings" ("id", "trial_days", "grace_days", "updated_at")
VALUES ('default', 30, 7, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- Data: every existing, non-deleted school gets one 30-day trial starting now.
-- Idempotent through the unique school_id.
INSERT INTO "subscription_mgt"."SchoolSubscription" ("id", "school_id", "status", "trial_started_at", "trial_ends_at", "updated_at")
SELECT gen_random_uuid()::text, s."id", 'TRIALING', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '30 days', CURRENT_TIMESTAMP
FROM "user_mgt"."School" s
WHERE s."deleted_at" IS NULL
ON CONFLICT ("school_id") DO NOTHING;

INSERT INTO "subscription_mgt"."SubscriptionAuditLog" ("id", "subscription_id", "action", "details")
SELECT gen_random_uuid()::text, ss."id", 'TRIAL_STARTED', '{"source":"migration_backfill","trial_days":30}'::jsonb
FROM "subscription_mgt"."SchoolSubscription" ss
WHERE NOT EXISTS (SELECT 1 FROM "subscription_mgt"."SubscriptionAuditLog" a WHERE a."subscription_id" = ss."id");
