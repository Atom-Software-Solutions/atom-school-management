-- Term dates live per year in AcademicYearTerm; the template keeps names and order only.
ALTER TABLE "results_mgt"."TermTemplateItem" DROP COLUMN "start_date",
DROP COLUMN "end_date";
