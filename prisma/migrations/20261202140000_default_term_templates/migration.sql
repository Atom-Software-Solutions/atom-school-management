-- Every existing school gets its own copy of the two default term templates
-- (skipped where the school already has a template with that name).
WITH defaults(name, terms) AS (
  VALUES
    ('Standard 3 - Term Template', ARRAY['Term 1', 'Term 2', 'Term 3']),
    ('Standard 2 - Semester Template', ARRAY['Semester 1', 'Semester 2'])
),
created AS (
  INSERT INTO "results_mgt"."TermTemplate" ("id", "school_id", "name", "is_locked", "created_at", "updated_at")
  SELECT gen_random_uuid()::text, s."id", d.name, false, now(), now()
  FROM "user_mgt"."School" s
  CROSS JOIN defaults d
  WHERE NOT EXISTS (
    SELECT 1 FROM "results_mgt"."TermTemplate" t WHERE t."school_id" = s."id" AND t."name" = d.name
  )
  RETURNING "id", "name"
)
INSERT INTO "results_mgt"."TermTemplateItem" ("id", "term_template_id", "ordinal", "name", "created_at", "updated_at")
SELECT gen_random_uuid()::text, c."id", x.ord::int, x.term, now(), now()
FROM created c
JOIN defaults d ON d.name = c."name"
CROSS JOIN LATERAL unnest(d.terms) WITH ORDINALITY AS x(term, ord);
