-- Who moved a student between classes, and when (promote, repeat, complete; undo marks undone_at).
CREATE TABLE "results_mgt"."PlacementEvent" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "student_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "from_enrollment_id" TEXT NOT NULL,
    "to_enrollment_id" TEXT,
    "from_class" TEXT NOT NULL,
    "from_year" TEXT NOT NULL,
    "to_class" TEXT,
    "to_year" TEXT,
    "effective_date" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "actor_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undone_at" TIMESTAMP(3),
    "undone_by" TEXT,

    CONSTRAINT "PlacementEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PlacementEvent_action_check" CHECK ("action" IN ('PROMOTE', 'RETAIN', 'COMPLETE'))
);

CREATE INDEX "PlacementEvent_student_id_created_at_idx" ON "results_mgt"."PlacementEvent"("student_id", "created_at");
CREATE INDEX "PlacementEvent_school_id_created_at_idx" ON "results_mgt"."PlacementEvent"("school_id", "created_at");
CREATE INDEX "PlacementEvent_from_enrollment_id_idx" ON "results_mgt"."PlacementEvent"("from_enrollment_id");
