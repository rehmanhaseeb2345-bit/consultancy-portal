-- Real top-level failures as seen by a psql client. Capture SQLSTATE before ROLLBACK.
SET search_path=portal,lab,pg_catalog;
SET TIME ZONE 'UTC';
SELECT current_stage_id AS initial_stage FROM consultancy_case WHERE case_id=id(32) \gset
BEGIN;
UPDATE consultancy_case SET current_stage_id=id(23) WHERE case_id=id(32);
\set ON_ERROR_STOP off
INSERT INTO case_stage_change SELECT * FROM case_stage_change WHERE case_id=id(32) AND change_no=1;
\set stage_failure :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK;
SELECT verify('X08 full transaction stage failure and rollback',
 :'stage_failure'='23505' AND (SELECT current_stage_id=:'initial_stage'::uuid FROM consultancy_case WHERE case_id=id(32)));
SELECT total_received AS initial_received FROM case_fee WHERE case_id=id(31) \gset
BEGIN;
UPDATE case_fee SET total_received=total_received+1 WHERE case_id=id(31);
\set ON_ERROR_STOP off
INSERT INTO fee_change SELECT * FROM fee_change WHERE case_id=id(31) AND change_no=1;
\set fee_failure :SQLSTATE
\set ON_ERROR_STOP on
ROLLBACK;
SELECT verify('X08 full transaction fee failure and rollback',
 :'fee_failure'='23505' AND (SELECT total_received=:'initial_received'::numeric FROM case_fee WHERE case_id=id(31)));
SELECT probe('N01 guarded insert derives case across all six alert kinds','ACCEPT',$$
INSERT INTO portal_notification
 (recipient_account_id,case_id,requirement_id,submission_id,review_no,update_id,revision_no,task_id,appointment_id,change_no,alert_kind,event_key,visible_from)
 SELECT n.recipient_account_id,s.case_id,n.requirement_id,n.submission_id,n.review_no,n.update_id,n.revision_no,n.task_id,n.appointment_id,n.change_no,n.alert_kind,
 'derived:'||n.event_key,now() FROM portal_notification n JOIN lab.source_cases s
 ON s.kind=n.alert_kind AND s.object_id=coalesce(n.requirement_id,n.submission_id,n.update_id,n.task_id,n.appointment_id)
 AND s.sequence IS NOT DISTINCT FROM coalesce(n.review_no,n.revision_no,n.change_no)
 WHERE (n.notification_id IN (id(91),id(92),id(93),id(94),id(95)) OR n.event_key='reminder:72:2026-02-01T07:00:00Z');
SELECT ensure((SELECT count(*)=6 AND count(DISTINCT alert_kind)=6 AND bool_and(case_id=id(31)) FROM portal_notification WHERE event_key LIKE 'derived:%'))
$$);
SELECT probe('N01 guarded write refuses foreign case for each source','ACCEPT',$$
INSERT INTO portal_notification
 (recipient_account_id,case_id,requirement_id,submission_id,review_no,update_id,revision_no,task_id,appointment_id,change_no,alert_kind,event_key,visible_from)
 SELECT n.recipient_account_id,s.case_id,n.requirement_id,n.submission_id,n.review_no,n.update_id,n.revision_no,n.task_id,n.appointment_id,n.change_no,n.alert_kind,
 'mismatch:'||n.event_key,now() FROM portal_notification n JOIN lab.source_cases s
 ON s.kind=n.alert_kind AND s.object_id=coalesce(n.requirement_id,n.submission_id,n.update_id,n.task_id,n.appointment_id)
 AND s.sequence IS NOT DISTINCT FROM coalesce(n.review_no,n.revision_no,n.change_no)
 WHERE s.case_id=id(32) AND (n.notification_id IN (id(91),id(92),id(93),id(94),id(95)) OR n.event_key='reminder:72:2026-02-01T07:00:00Z');
SELECT ensure(NOT EXISTS(SELECT FROM portal_notification WHERE event_key LIKE 'mismatch:%'))
$$);
