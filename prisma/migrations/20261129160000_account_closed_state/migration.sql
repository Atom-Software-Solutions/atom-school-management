-- AlterEnum
ALTER TYPE "user_mgt"."LifecycleAction" ADD VALUE 'CLOSED';

-- AlterTable
ALTER TABLE "user_mgt"."School" ADD COLUMN     "closed_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "user_mgt"."User" ADD COLUMN     "closed_at" TIMESTAMP(3),
ADD COLUMN     "closed_email" TEXT;

