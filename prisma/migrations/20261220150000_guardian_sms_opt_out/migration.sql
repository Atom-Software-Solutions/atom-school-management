-- AlterTable
ALTER TABLE "student_mgt"."Guardian" ADD COLUMN     "sms_opt_out" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sms_opt_out_at" TIMESTAMP(3);

