-- CreateEnum
CREATE TYPE "student_mgt"."MessageDeliveryStatus" AS ENUM ('QUEUED', 'ACCEPTED', 'DELIVERED', 'FAILED', 'REJECTED', 'UNKNOWN');

-- AlterTable
ALTER TABLE "student_mgt"."GuardianMessage" ADD COLUMN     "batch_id" TEXT,
ADD COLUMN     "credits" INTEGER,
ADD COLUMN     "delivered_at" TIMESTAMP(3),
ADD COLUMN     "delivery_status" "student_mgt"."MessageDeliveryStatus",
ADD COLUMN     "failure_code" TEXT,
ADD COLUMN     "failure_reason" TEXT,
ADD COLUMN     "parts" INTEGER,
ADD COLUMN     "provider" TEXT,
ADD COLUMN     "provider_cost" DECIMAL(12,4),
ADD COLUMN     "provider_currency" TEXT,
ADD COLUMN     "provider_message_id" TEXT,
ADD COLUMN     "to_phone" TEXT;

-- CreateIndex
CREATE INDEX "GuardianMessage_batch_id_idx" ON "student_mgt"."GuardianMessage"("batch_id");

-- CreateIndex
CREATE INDEX "GuardianMessage_delivery_status_idx" ON "student_mgt"."GuardianMessage"("delivery_status");

-- CreateIndex
CREATE UNIQUE INDEX "GuardianMessage_provider_provider_message_id_key" ON "student_mgt"."GuardianMessage"("provider", "provider_message_id");

