SET search_path = portal, lab, pg_catalog;

-- A valid rejection, a zero-row update and a broken query must be distinguishable.
BEGIN;
SELECT probe('helper rejection', 'REJECT', $$INSERT INTO destination_country(country_name) VALUES('')$$);
SELECT probe('helper zero rows', 'REJECT', $$UPDATE client SET account_id=NULL WHERE false$$);
SELECT probe('helper missing positive fixture', 'ACCEPT', $$UPDATE client SET account_id=NULL WHERE false$$);
SELECT probe('helper missing relation', 'REJECT', $$SELECT * FROM lab.absent_table$$);
SELECT ensure((SELECT status='PASS' AND actual='23514' FROM results WHERE test='helper rejection'));
SELECT ensure((SELECT status='FAIL' FROM results WHERE test='helper zero rows'));
SELECT ensure((SELECT status='FAIL' AND actual='P0001' AND detail='Missing test fixture'
               FROM results WHERE test='helper missing positive fixture'));
SELECT ensure((SELECT status='FAIL' AND actual='42P01' FROM results WHERE test='helper missing relation'));
ROLLBACK;

SELECT probe('linked account role change', '23514', $$
UPDATE account SET role='employee',display_name='Worker' WHERE account_id=id(3)
$$);
SELECT probe('appointment rejects unknown zone', '23514', $$
UPDATE appointment_change SET time_zone='Unknown/Example' WHERE appointment_id=id(72)
$$);
SELECT probe('appointment accepts UTC', 'ACCEPT', $$
UPDATE appointment_change SET time_zone='UTC' WHERE appointment_id=id(72);
SELECT ensure(EXISTS(SELECT FROM appointment_change WHERE time_zone='UTC'))
$$);
SELECT probe('reminder rejects wrong case on insert', '23514', $$
INSERT INTO portal_notification(recipient_account_id,case_id,appointment_id,change_no,alert_kind,event_key,visible_from)
VALUES(id(3),id(32),id(72),1,'appointment_reminder','wrong-reminder',now())
$$);
SELECT probe('finished claim releases slot for retry', 'ACCEPT', $$
INSERT INTO email_delivery_attempt VALUES(id(93),1,now(),NULL,'pending',NULL,NULL);
UPDATE email_delivery_attempt SET outcome='failed',finished_at=now() WHERE notification_id=id(93);
INSERT INTO email_delivery_attempt VALUES(id(93),2,now(),NULL,'pending',NULL,NULL);
SELECT ensure((SELECT count(*)=1 FROM email_delivery_attempt WHERE notification_id=id(93) AND outcome='pending'))
$$);
SELECT probe('worker eligibility skips successful and pending alerts', 'ACCEPT', $$
INSERT INTO email_delivery_attempt VALUES(id(92),1,now(),NULL,'pending',NULL,NULL);
SELECT ensure((SELECT array_agg(notification_id) = ARRAY[id(93)] FROM portal_notification n
 WHERE n.notification_id IN (id(91),id(92),id(93))
 AND NOT EXISTS (SELECT FROM email_delivery_attempt e WHERE e.notification_id=n.notification_id
                 AND outcome IN ('pending','succeeded'))))
$$);

-- Preserve these counterexamples until the corresponding service tests exist.
SELECT probe('FOLLOWUP P01 history diverges from current stage', 'REJECT', $$
INSERT INTO case_stage_change VALUES(id(32),2,id(22),id(23),id(1),now())
$$);
SELECT probe('FOLLOWUP W01 client task hidden from recipient', 'REJECT', $$
UPDATE case_task SET responsible_party='client',responsible_staff_account_id=NULL,client_visible=false
WHERE task_id=id(71)
$$);
BEGIN;
SET LOCAL ROLE portal_test_runtime;
SELECT (SELECT count(*)=1 FROM portal.destination_country WHERE retired_at IS NULL)
 AND (SELECT array_agg(name::text)=ARRAY['0001_baseline.cjs'] FROM public.knex_migrations) AS runtime_ok \gset
ROLLBACK;
SELECT verify('runtime country lookup and version', :'runtime_ok'::boolean);
SELECT probe('runtime cannot read clients','42501',$$
SET LOCAL ROLE portal_test_runtime; SELECT * FROM portal.client
$$);
SELECT probe('runtime cannot edit countries','42501',$$
SET LOCAL ROLE portal_test_runtime; UPDATE portal.destination_country SET retired_at=now()
$$);
SELECT probe('runtime cannot rewrite audit','42501',$$
SET LOCAL ROLE portal_test_runtime; UPDATE portal.audit_event SET action='changed'
$$);
SELECT probe('runtime cannot delete audit','42501',$$
SET LOCAL ROLE portal_test_runtime; DELETE FROM portal.audit_event
$$);
SELECT probe('runtime cannot truncate audit','42501',$$
SET LOCAL ROLE portal_test_runtime; TRUNCATE portal.audit_event
$$);
SELECT probe('runtime cannot change migration records','42501',$$
SET LOCAL ROLE portal_test_runtime; DELETE FROM public.knex_migrations
$$);
SELECT verify('runtime has read-only country access across portal', (
 SELECT bool_and(has_table_privilege('portal_test_runtime',c.oid,'SELECT') = (relname='destination_country')
     AND NOT has_table_privilege('portal_test_runtime',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
 FROM pg_class c WHERE relnamespace='portal'::regnamespace AND relkind='r'
));
SELECT verify('runtime cannot create portal objects',
 NOT has_schema_privilege('portal_test_runtime','portal','CREATE'));

-- Each move is otherwise legal, including the review-only indirect link.
SELECT probe('protect requirement with review alert only','23514',$$
DELETE FROM email_delivery_attempt WHERE notification_id=id(91);
DELETE FROM portal_notification WHERE notification_id=id(91);
UPDATE evidence_requirement SET applicant_id=NULL,case_id=id(32) WHERE requirement_id=id(52)
$$);
SELECT probe('protect reviewed submission','23514',$$
UPDATE document_submission SET requirement_id=id(53) WHERE submission_id=id(56)
$$);
SELECT probe('protect publication case','23514',$$
UPDATE published_progress_update SET case_id=id(32) WHERE update_id=id(61)
$$);
SELECT probe('protect task case','23514',$$
UPDATE case_task SET case_id=id(32) WHERE task_id=id(71)
$$);
SELECT probe('protect booking case','23514',$$
UPDATE appointment SET applicant_id=NULL,case_id=id(32) WHERE appointment_id=id(72)
$$);
SELECT probe('unreferenced task can move','ACCEPT',$$
DELETE FROM portal_notification WHERE notification_id=id(94);
UPDATE case_task SET case_id=id(32) WHERE task_id=id(71);
SELECT ensure(EXISTS(SELECT FROM case_task WHERE task_id=id(71) AND case_id=id(32)))
$$);
SELECT verify('expected source triggers rejected each move', (
 SELECT count(*)=5 AND count(DISTINCT detail)=5 AND bool_and(detail LIKE 'protect_%')
 FROM results WHERE test LIKE 'protect %'
));
SELECT probe('guarded client task creation excludes hidden tasks','ACCEPT',$$
INSERT INTO case_task(case_id,created_by_account_id,responsible_party,title,client_visible,completion_rule)
 SELECT id(31),id(1),'client','Synthetic',visible,'manual'
 FROM (VALUES (true),(false)) AS choices(visible) WHERE visible;
SELECT ensure((SELECT count(*)=1 AND bool_and(client_visible) FROM case_task WHERE responsible_party='client'))
$$);
SELECT probe('case opening excludes retired destinations','ACCEPT',$$
UPDATE destination_country SET retired_at=now() WHERE country_id=id(20);
INSERT INTO consultancy_case SELECT id(34),NULL,id(11),country_id,id(21),id(22),id(1),now(),'CASE-RETIRED'
 FROM destination_country WHERE country_id=id(20) AND retired_at IS NULL;
SELECT ensure(NOT EXISTS(SELECT FROM consultancy_case WHERE case_id=id(34))
              AND EXISTS(SELECT FROM consultancy_case WHERE country_id=id(20)))
$$);
