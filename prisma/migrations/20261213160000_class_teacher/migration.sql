-- Class Teacher: the teacher who manages a class (or stream). Optional; set after the class is created.
-- AlterTable
ALTER TABLE "results_mgt"."ClassroomDefinition" ADD COLUMN     "class_teacher_id" TEXT;

-- CreateIndex
CREATE INDEX "ClassroomDefinition_class_teacher_id_idx" ON "results_mgt"."ClassroomDefinition"("class_teacher_id");

-- AddForeignKey
ALTER TABLE "results_mgt"."ClassroomDefinition" ADD CONSTRAINT "ClassroomDefinition_class_teacher_id_fkey" FOREIGN KEY ("class_teacher_id") REFERENCES "user_mgt"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

