-- Phase 4b: message credit ledger (append-only)
CREATE TYPE "subscription_mgt"."CreditEntryKind" AS ENUM ('MONTHLY_ALLOWANCE', 'ALLOWANCE_EXPIRED', 'TOPUP', 'RESERVE', 'RELEASE', 'SPEND', 'ADJUSTMENT');
CREATE TYPE "subscription_mgt"."CreditBucket" AS ENUM ('ALLOWANCE', 'TOPUP');

CREATE TABLE "subscription_mgt"."CreditLedgerEntry" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "kind" "subscription_mgt"."CreditEntryKind" NOT NULL,
    "bucket" "subscription_mgt"."CreditBucket" NOT NULL,
    "period_key" TEXT,
    "reference" TEXT,
    "actor_user_id" TEXT,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CreditLedgerEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CreditLedgerEntry_adjustment_reason" CHECK ("kind" <> 'ADJUSTMENT' OR coalesce(btrim("reason"), '') <> '')
);

CREATE UNIQUE INDEX "CreditLedgerEntry_school_id_kind_bucket_period_key_key" ON "subscription_mgt"."CreditLedgerEntry"("school_id", "kind", "bucket", "period_key");
CREATE UNIQUE INDEX "CreditLedgerEntry_school_id_kind_bucket_reference_key" ON "subscription_mgt"."CreditLedgerEntry"("school_id", "kind", "bucket", "reference");
CREATE INDEX "CreditLedgerEntry_school_id_created_at_idx" ON "subscription_mgt"."CreditLedgerEntry"("school_id", "created_at");

ALTER TABLE "subscription_mgt"."CreditLedgerEntry" ADD CONSTRAINT "CreditLedgerEntry_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "user_mgt"."School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rows are never changed (deleting a school still cascades)
CREATE FUNCTION "subscription_mgt"."credit_ledger_no_update"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'CreditLedgerEntry rows cannot be changed';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "credit_ledger_no_update"
  BEFORE UPDATE ON "subscription_mgt"."CreditLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION "subscription_mgt"."credit_ledger_no_update"();
