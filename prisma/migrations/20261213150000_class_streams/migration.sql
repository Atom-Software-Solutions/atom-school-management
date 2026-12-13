-- Class streams: a school may split classes into streams (S1 East, S1 West).
-- A stream is a ClassroomDefinition linked to its parent class. Existing schools and classes are unchanged.
ALTER TABLE "user_mgt"."School" ADD COLUMN "uses_streams" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "results_mgt"."ClassroomDefinition"
  ADD COLUMN "parent_id" TEXT,
  ADD COLUMN "stream_name" TEXT;

ALTER TABLE "results_mgt"."ClassroomDefinition"
  ADD CONSTRAINT "ClassroomDefinition_parent_id_fkey"
  FOREIGN KEY ("parent_id") REFERENCES "results_mgt"."ClassroomDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "ClassroomDefinition_parent_id_idx" ON "results_mgt"."ClassroomDefinition"("parent_id");
