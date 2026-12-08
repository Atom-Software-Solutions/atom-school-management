-- Promotions and retentions used to create the new placement as 'pending', and nothing in the
-- app ever made it 'active'. Results entry, fees, invoices and class lists only look at active
-- placements, so promoted/retained students disappeared from their new class. New placements are
-- now created active; this activates the ones left pending.
UPDATE "results_mgt"."StudentEnrollment"
SET "status" = 'active', "updated_at" = now()
WHERE "status" = 'pending'
  AND "type" IN ('promotion', 'retention')
  AND "end_date" IS NULL
  AND "deleted_at" IS NULL;
