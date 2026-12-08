-- A usage warning (e.g. "CREDITS_80:2026-12") is recorded, and so emailed, once per subscription
CREATE UNIQUE INDEX "SubscriptionAuditLog_usage_warning_once"
  ON "subscription_mgt"."SubscriptionAuditLog" ("subscription_id", ("details"->>'key'))
  WHERE "action" = 'USAGE_WARNING_SENT';
