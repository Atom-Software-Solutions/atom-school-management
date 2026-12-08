-- Audit trail: one entry per task (change or sensitive view), append-only.
CREATE TABLE "user_mgt"."AuditEvent" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "school_id" TEXT,
    "actor_id" TEXT,
    "actor_role" TEXT,
    "actor_support" BOOLEAN NOT NULL DEFAULT false,
    "action" TEXT NOT NULL,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "description" TEXT NOT NULL,
    "changes" JSONB,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status_code" INTEGER NOT NULL,
    "ip_address" TEXT,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AuditEvent_action_check" CHECK ("action" IN ('CREATE', 'UPDATE', 'DELETE', 'VIEW', 'EXPORT', 'ACTION'))
);

CREATE INDEX "AuditEvent_school_id_created_at_idx" ON "user_mgt"."AuditEvent"("school_id", "created_at");
CREATE INDEX "AuditEvent_actor_id_created_at_idx" ON "user_mgt"."AuditEvent"("actor_id", "created_at");
CREATE INDEX "AuditEvent_entity_type_entity_id_idx" ON "user_mgt"."AuditEvent"("entity_type", "entity_id");
CREATE INDEX "AuditEvent_created_at_idx" ON "user_mgt"."AuditEvent"("created_at");

-- Append-only: no edits ever; deletes only once an entry is past the 2-year retention.
CREATE OR REPLACE FUNCTION "user_mgt"."audit_event_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Audit entries cannot be changed';
  END IF;
  IF TG_OP = 'DELETE' AND OLD."created_at" > now() - INTERVAL '2 years' THEN
    RAISE EXCEPTION 'Audit entries are kept for 2 years';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditEvent_append_only"
BEFORE UPDATE OR DELETE ON "user_mgt"."AuditEvent"
FOR EACH ROW EXECUTE FUNCTION "user_mgt"."audit_event_append_only"();
