-- Failed sign-ins, for the support/security view (kept 90 days).
CREATE TABLE "user_mgt"."LoginAttempt" (
    "id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "email" TEXT NOT NULL,
    "user_id" TEXT,
    "reason" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "location" TEXT,

    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LoginAttempt_reason_check" CHECK ("reason" IN ('BAD_PASSWORD', 'UNKNOWN_EMAIL', 'INACTIVE'))
);

CREATE INDEX "LoginAttempt_user_id_created_at_idx" ON "user_mgt"."LoginAttempt"("user_id", "created_at");
CREATE INDEX "LoginAttempt_email_created_at_idx" ON "user_mgt"."LoginAttempt"("email", "created_at");
CREATE INDEX "LoginAttempt_ip_address_created_at_idx" ON "user_mgt"."LoginAttempt"("ip_address", "created_at");
CREATE INDEX "LoginAttempt_created_at_idx" ON "user_mgt"."LoginAttempt"("created_at");
