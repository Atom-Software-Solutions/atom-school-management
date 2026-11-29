-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "legal_mgt";

-- CreateEnum
CREATE TYPE "legal_mgt"."LegalDocumentType" AS ENUM ('TERMS_OF_SERVICE', 'DPA', 'PRIVACY_POLICY', 'ACCEPTABLE_USE');

-- AlterTable
ALTER TABLE "user_mgt"."School" ADD COLUMN     "terms_deadline" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "legal_mgt"."LegalDocument" (
    "id" TEXT NOT NULL,
    "type" "legal_mgt"."LegalDocumentType" NOT NULL,
    "version" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "is_material" BOOLEAN NOT NULL DEFAULT true,
    "change_summary" TEXT,
    "subprocessors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "published_at" TIMESTAMP(3),
    "effective_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegalDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_mgt"."SchoolAgreement" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "accepted_by" TEXT,
    "signatory_name" TEXT NOT NULL,
    "signatory_title" TEXT NOT NULL,
    "confirmed_authority" BOOLEAN NOT NULL,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_address" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "SchoolAgreement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_mgt"."UserAgreement" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "school_id" TEXT,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_address" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "UserAgreement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LegalDocument_type_published_at_idx" ON "legal_mgt"."LegalDocument"("type", "published_at");

-- CreateIndex
CREATE UNIQUE INDEX "LegalDocument_type_version_key" ON "legal_mgt"."LegalDocument"("type", "version");

-- CreateIndex
CREATE INDEX "SchoolAgreement_document_id_idx" ON "legal_mgt"."SchoolAgreement"("document_id");

-- CreateIndex
CREATE UNIQUE INDEX "SchoolAgreement_school_id_document_id_key" ON "legal_mgt"."SchoolAgreement"("school_id", "document_id");

-- CreateIndex
CREATE INDEX "UserAgreement_document_id_idx" ON "legal_mgt"."UserAgreement"("document_id");

-- CreateIndex
CREATE UNIQUE INDEX "UserAgreement_user_id_document_id_key" ON "legal_mgt"."UserAgreement"("user_id", "document_id");

-- AddForeignKey
ALTER TABLE "legal_mgt"."SchoolAgreement" ADD CONSTRAINT "SchoolAgreement_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "user_mgt"."School"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_mgt"."SchoolAgreement" ADD CONSTRAINT "SchoolAgreement_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "legal_mgt"."LegalDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_mgt"."SchoolAgreement" ADD CONSTRAINT "SchoolAgreement_accepted_by_fkey" FOREIGN KEY ("accepted_by") REFERENCES "user_mgt"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_mgt"."UserAgreement" ADD CONSTRAINT "UserAgreement_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_mgt"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_mgt"."UserAgreement" ADD CONSTRAINT "UserAgreement_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "legal_mgt"."LegalDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Agreements are evidence: append-only. The only change allowed is clearing accepted_by
-- (ON DELETE SET NULL); the signatory name and title still record who signed.
CREATE OR REPLACE FUNCTION "legal_mgt"."agreements_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'SchoolAgreement'
     AND NEW."accepted_by" IS NULL
     AND (to_jsonb(NEW) - 'accepted_by') = (to_jsonb(OLD) - 'accepted_by') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'legal_mgt.% records are append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SchoolAgreement_append_only" BEFORE UPDATE OR DELETE ON "legal_mgt"."SchoolAgreement"
  FOR EACH ROW EXECUTE FUNCTION "legal_mgt"."agreements_append_only"();
CREATE TRIGGER "UserAgreement_append_only" BEFORE UPDATE OR DELETE ON "legal_mgt"."UserAgreement"
  FOR EACH ROW EXECUTE FUNCTION "legal_mgt"."agreements_append_only"();
