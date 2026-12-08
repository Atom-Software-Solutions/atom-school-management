-- "Mark as left" (transfer, drop-out, expulsion) is recorded in the class history too.
ALTER TABLE "results_mgt"."PlacementEvent" DROP CONSTRAINT "PlacementEvent_action_check";
ALTER TABLE "results_mgt"."PlacementEvent" ADD CONSTRAINT "PlacementEvent_action_check"
  CHECK ("action" IN ('PROMOTE', 'RETAIN', 'COMPLETE', 'LEAVE'));
