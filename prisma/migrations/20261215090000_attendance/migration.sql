-- CreateEnum
CREATE TYPE "student_mgt"."AttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED');

-- CreateTable
CREATE TABLE "student_mgt"."AttendanceRegister" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "classroom_definition_id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "term_template_item_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "taken_by_id" TEXT NOT NULL,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceRegister_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_mgt"."AttendanceRecord" (
    "id" TEXT NOT NULL,
    "register_id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "status" "student_mgt"."AttendanceStatus" NOT NULL,
    "note" TEXT,

    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttendanceRegister_school_id_date_idx" ON "student_mgt"."AttendanceRegister"("school_id", "date");

-- CreateIndex
CREATE INDEX "AttendanceRegister_academic_year_id_term_template_item_id_idx" ON "student_mgt"."AttendanceRegister"("academic_year_id", "term_template_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRegister_classroom_definition_id_date_key" ON "student_mgt"."AttendanceRegister"("classroom_definition_id", "date");

-- CreateIndex
CREATE INDEX "AttendanceRecord_student_id_idx" ON "student_mgt"."AttendanceRecord"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecord_register_id_student_id_key" ON "student_mgt"."AttendanceRecord"("register_id", "student_id");

-- AddForeignKey
ALTER TABLE "student_mgt"."AttendanceRegister" ADD CONSTRAINT "AttendanceRegister_classroom_definition_id_fkey" FOREIGN KEY ("classroom_definition_id") REFERENCES "results_mgt"."ClassroomDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_mgt"."AttendanceRegister" ADD CONSTRAINT "AttendanceRegister_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "results_mgt"."AcademicYear"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_mgt"."AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_register_id_fkey" FOREIGN KEY ("register_id") REFERENCES "student_mgt"."AttendanceRegister"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_mgt"."AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_mgt"."Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

