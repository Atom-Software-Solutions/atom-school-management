-- School.domain becomes unique (the API makes it from the name: slug, then -2, -3, ...).
-- Any existing duplicates are fixed first: the oldest school keeps the domain, later ones get -2, -3, ...
-- (skipping suffixes another school already uses).
DO $$
DECLARE
  r RECORD;
  n INT;
  candidate TEXT;
BEGIN
  FOR r IN
    SELECT id, domain FROM (
      SELECT id, domain, row_number() OVER (PARTITION BY domain ORDER BY created_at, id) AS rn
      FROM "user_mgt"."School"
    ) d
    WHERE rn > 1
    ORDER BY domain, rn
  LOOP
    n := 2;
    LOOP
      candidate := r.domain || '-' || n;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "user_mgt"."School" WHERE domain = candidate);
      n := n + 1;
    END LOOP;
    UPDATE "user_mgt"."School" SET domain = candidate WHERE id = r.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX "School_domain_key" ON "user_mgt"."School"("domain");
