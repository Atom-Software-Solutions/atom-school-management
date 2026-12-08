-- Subscription plans decided 2026-11-29 (subscriptions plan, Phase 4b): monthly and per term (4 months).
-- Platform admins can edit them afterwards; existing codes are left untouched.
INSERT INTO "subscription_mgt"."SubscriptionPlan" ("id", "code", "name", "description", "price", "currency", "interval_months", "is_active", "sort_order", "updated_at")
VALUES
  (gen_random_uuid()::text, 'STARTER_MONTHLY',  'Starter (monthly)',  '1,500 message credits a month; 300 Ask Atom questions; email support',                       450000,  'UGX', 1, true, 10, now()),
  (gen_random_uuid()::text, 'STARTER_TERM',     'Starter (term)',     '1,500 message credits a month; 300 Ask Atom questions; email support',                       1575000, 'UGX', 4, true, 11, now()),
  (gen_random_uuid()::text, 'STANDARD_MONTHLY', 'Standard (monthly)', '3,000 message credits a month; WhatsApp; 1,500 Ask Atom questions; email and chat support', 750000,  'UGX', 1, true, 20, now()),
  (gen_random_uuid()::text, 'STANDARD_TERM',    'Standard (term)',    '3,000 message credits a month; WhatsApp; 1,500 Ask Atom questions; email and chat support', 2625000, 'UGX', 4, true, 21, now()),
  (gen_random_uuid()::text, 'PREMIUM_MONTHLY',  'Premium (monthly)',  '6,000 message credits a month; WhatsApp; 5,000 Ask Atom questions; priority support',      1000000, 'UGX', 1, true, 30, now()),
  (gen_random_uuid()::text, 'PREMIUM_TERM',     'Premium (term)',     '6,000 message credits a month; WhatsApp; 5,000 Ask Atom questions; priority support',      3500000, 'UGX', 4, true, 31, now())
ON CONFLICT ("code") DO NOTHING;
