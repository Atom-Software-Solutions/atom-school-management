-- CreateEnum
CREATE TYPE "user_mgt"."LifecycleEntity" AS ENUM ('USER', 'SCHOOL');

-- CreateEnum
CREATE TYPE "user_mgt"."LifecycleAction" AS ENUM ('REMOVED_FROM_SCHOOL', 'ADDED_TO_SCHOOL', 'DELETED', 'RESTORED', 'PURGED');

-- AlterTable
ALTER TABLE "user_mgt"."School" ADD COLUMN     "deleted_by" TEXT,
ADD COLUMN     "deletion_reason" TEXT;

-- AlterTable
ALTER TABLE "user_mgt"."User" ADD COLUMN     "deleted_by" TEXT,
ADD COLUMN     "deletion_reason" TEXT;

-- CreateTable
CREATE TABLE "user_mgt"."AccountLifecycleEvent" (
    "id" TEXT NOT NULL,
    "entity" "user_mgt"."LifecycleEntity" NOT NULL,
    "entity_id" TEXT NOT NULL,
    "school_id" TEXT,
    "action" "user_mgt"."LifecycleAction" NOT NULL,
    "actor_id" TEXT,
    "reason" TEXT,
    "ticket_number" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountLifecycleEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountLifecycleEvent_entity_entity_id_created_at_idx" ON "user_mgt"."AccountLifecycleEvent"("entity", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "AccountLifecycleEvent_action_created_at_idx" ON "user_mgt"."AccountLifecycleEvent"("action", "created_at");

