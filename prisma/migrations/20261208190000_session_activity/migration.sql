-- Support view: how long people are on. Each session now records its last activity and active time.
ALTER TABLE "user_mgt"."Session"
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'ACCESS',
  ADD COLUMN "last_active_at" TIMESTAMP(3),
  ADD COLUMN "active_seconds" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "last_school_id" TEXT,
  ADD COLUMN "ended_reason" TEXT;

-- Existing refresh-token sessions are the 30-day ones (sign-ins last 7 days)
UPDATE "user_mgt"."Session" SET "kind" = 'REFRESH'
WHERE "expires_at" - "created_at" > INTERVAL '8 days';

CREATE INDEX "Session_kind_last_active_at_idx" ON "user_mgt"."Session"("kind", "last_active_at");
CREATE INDEX "Session_created_at_idx" ON "user_mgt"."Session"("created_at");
