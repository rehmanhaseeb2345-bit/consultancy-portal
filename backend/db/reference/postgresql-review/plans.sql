-- Structural index check on tiny fixtures. No latency or cardinality conclusions.
SET search_path=portal_review,lab,pg_catalog;
SET enable_seqscan=off;
EXPLAIN (COSTS OFF) SELECT * FROM submission_review WHERE submission_id=id(56) ORDER BY review_no DESC LIMIT 1;
EXPLAIN (COSTS OFF) SELECT * FROM assignment_change WHERE case_id=id(31) ORDER BY change_no DESC LIMIT 1;
EXPLAIN (COSTS OFF) SELECT * FROM case_task WHERE case_id=id(31) AND completed_at IS NULL AND cancelled_at IS NULL;
EXPLAIN (COSTS OFF) SELECT notification_id FROM portal_notification WHERE recipient_account_id=id(3) AND suppressed_at IS NULL AND visible_from<=now() ORDER BY visible_from DESC;
RESET enable_seqscan;
