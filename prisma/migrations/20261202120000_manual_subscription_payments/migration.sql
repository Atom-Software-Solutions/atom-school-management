-- Subscriptions Phase 4: support can record a payment received offline (bank transfer, cash...)
ALTER TYPE "subscription_mgt"."MobileMoneyProvider" ADD VALUE 'MANUAL';

ALTER TABLE "subscription_mgt"."SubscriptionPayment" ALTER COLUMN "payer_phone" DROP NOT NULL;
ALTER TABLE "subscription_mgt"."SubscriptionPayment" ADD COLUMN "payment_method" TEXT;
ALTER TABLE "subscription_mgt"."SubscriptionPayment" ADD COLUMN "note" TEXT;
