-- CreateTable
CREATE TABLE "results_mgt"."AcademicYearTerm" (
    "id" TEXT NOT NULL,
    "academic_year_id" TEXT NOT NULL,
    "term_template_item_id" TEXT NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AcademicYearTerm_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AcademicYearTerm_term_template_item_id_idx" ON "results_mgt"."AcademicYearTerm"("term_template_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "AcademicYearTerm_academic_year_id_term_template_item_id_key" ON "results_mgt"."AcademicYearTerm"("academic_year_id", "term_template_item_id");

-- AddForeignKey
ALTER TABLE "results_mgt"."AcademicYearTerm" ADD CONSTRAINT "AcademicYearTerm_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "results_mgt"."AcademicYear"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "results_mgt"."AcademicYearTerm" ADD CONSTRAINT "AcademicYearTerm_term_template_item_id_fkey" FOREIGN KEY ("term_template_item_id") REFERENCES "results_mgt"."TermTemplateItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill: one row per existing year and template term, the year split evenly.
-- Each term starts on a day boundary; it ends the day before the next one starts,
-- and the last term ends with the year. Admins set the real dates afterwards.
WITH items AS (
  SELECT y.id AS year_id, y.start_date AS ys, y.end_date AS ye, i.id AS item_id,
         ROW_NUMBER() OVER (PARTITION BY y.id ORDER BY i.ordinal) AS k,
         COUNT(*) OVER (PARTITION BY y.id) AS n
  FROM "results_mgt"."AcademicYear" y
  JOIN "results_mgt"."TermTemplateItem" i ON i.term_template_id = y.term_template_id
), starts AS (
  SELECT *, date_trunc('day', ys + (ye - ys) * ((k - 1)::float / n)) AS ts,
            date_trunc('day', ys + (ye - ys) * (k::float / n)) AS next_ts
  FROM items
)
INSERT INTO "results_mgt"."AcademicYearTerm"
  ("id", "academic_year_id", "term_template_item_id", "start_date", "end_date", "updated_at")
SELECT gen_random_uuid()::text, year_id, item_id,
       CASE WHEN k = 1 THEN ys ELSE ts END,
       CASE WHEN k = n THEN ye ELSE next_ts - interval '1 day' END,
       CURRENT_TIMESTAMP
FROM starts;
