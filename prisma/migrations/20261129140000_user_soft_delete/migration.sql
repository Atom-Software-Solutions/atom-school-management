-- AlterTable
ALTER TABLE "user_mgt"."User" ADD COLUMN "deleted_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "User_deleted_at_idx" ON "user_mgt"."User"("deleted_at");
