-- SQL demonstrations of trusted service operations. No HTTP or provider is present.
SET search_path=portal,lab,pg_catalog;
SET TIME ZONE 'UTC';
CREATE VIEW lab.source_cases AS
 SELECT 'requirement'::text AS kind,requirement_id AS object_id,NULL::int AS sequence,case_id FROM evidence_requirement
 UNION ALL SELECT 'review_replacement', s.submission_id,r.review_no,e.case_id
 FROM submission_review r JOIN document_submission s USING(submission_id) JOIN evidence_requirement e USING(requirement_id)
 UNION ALL SELECT 'progress',p.update_id,r.revision_no,p.case_id
 FROM progress_update_revision r JOIN published_progress_update p USING(update_id)
 UNION ALL SELECT 'task',task_id,NULL,case_id FROM case_task
 UNION ALL SELECT kinds.kind,a.appointment_id,h.change_no,a.case_id
 FROM appointment_change h JOIN appointment a USING(appointment_id)
 CROSS JOIN (VALUES ('appointment'), ('appointment_reminder')) AS kinds(kind);
-- The transaction tests also use this view to resolve all six alert kinds.
SELECT verify('N01 all five sources resolve to owning case',
 (SELECT count(*)=5 AND bool_and(s.case_id=n.case_id) FROM portal_notification n
 JOIN lab.source_cases s ON s.kind=n.alert_kind AND s.object_id=coalesce(n.requirement_id,n.submission_id,n.update_id,n.task_id,n.appointment_id)
 AND s.sequence IS NOT DISTINCT FROM coalesce(n.review_no,n.revision_no,n.change_no)));
SELECT probe('N01 guarded wrong-case insert selects no row','ACCEPT',$$
INSERT INTO portal_notification(recipient_account_id,case_id,requirement_id,alert_kind,event_key,visible_from)
 SELECT id(3),s.case_id,s.object_id,'requirement','guard-test',now() FROM lab.source_cases s
 WHERE s.kind='requirement' AND s.object_id=id(52) AND s.case_id=id(32);
SELECT ensure(NOT EXISTS(SELECT FROM portal_notification WHERE event_key='guard-test'))
$$);
CREATE VIEW lab.client_requirements AS
 SELECT a.account_id,e.requirement_id FROM account a JOIN client c USING(account_id)
 JOIN consultancy_case cs ON cs.main_client_id=c.client_id JOIN evidence_requirement e USING(case_id)
 LEFT JOIN case_applicant p ON (p.case_id,p.applicant_id)=(e.case_id,e.applicant_id)
 WHERE a.role='client' AND a.access_state='enabled' AND a.activated_at IS NOT NULL
 AND e.client_visible AND e.retired_at IS NULL AND (e.applicant_id IS NULL OR
 (p.removed_at IS NULL AND (p.main_client_id=c.client_id OR EXISTS
 (SELECT FROM applicant_access_authorisation g WHERE g.applicant_id=p.applicant_id AND g.grantee_client_id=c.client_id AND g.revoked_at IS NULL))));
SELECT verify('X07 client entitled to visible family request only', (SELECT array_agg(requirement_id)=ARRAY[id(52)] FROM lab.client_requirements WHERE account_id=id(3)));
SELECT probe('C03/D02/N02 revoked grant removes download and alert eligibility','ACCEPT',$$
UPDATE applicant_access_authorisation SET revoked_at=now() WHERE applicant_id=id(42);
SELECT ensure(NOT EXISTS(SELECT FROM lab.client_requirements p JOIN document_submission s USING(requirement_id) WHERE account_id=id(3) AND submission_id=id(56)));
SELECT ensure(NOT EXISTS(SELECT FROM lab.client_requirements p JOIN portal_notification n USING(requirement_id) WHERE p.account_id=n.recipient_account_id AND n.notification_id=id(91)))
$$);
SELECT probe('C03 own applicant and shared visible request need no grant','ACCEPT',$$
UPDATE evidence_requirement SET applicant_id=id(41) WHERE requirement_id=id(52);
UPDATE evidence_requirement SET client_visible=true WHERE requirement_id=id(54);
UPDATE applicant_access_authorisation SET revoked_at=now();
SELECT ensure((SELECT count(*)=2 FROM lab.client_requirements WHERE account_id=id(3)))
$$);
SELECT probe('I03 disabled account excluded by read predicate','ACCEPT',$$
UPDATE account SET access_state='disabled' WHERE account_id=id(3);
SELECT ensure(NOT EXISTS(SELECT FROM lab.client_requirements WHERE account_id=id(3)))
$$);
SELECT probe('C03 guarded grant refuses unrelated client','ACCEPT',$$
INSERT INTO applicant_access_authorisation(applicant_id,grantee_client_id,granted_at)
 SELECT p.applicant_id,cs.main_client_id,now() FROM case_applicant p JOIN consultancy_case cs USING(case_id)
 WHERE p.applicant_id=id(42) AND p.removed_at IS NULL AND cs.main_client_id=id(12);
SELECT ensure(NOT EXISTS(SELECT FROM applicant_access_authorisation WHERE grantee_client_id=id(12)))
$$);
CREATE VIEW lab.requirement_state AS
 SELECT e.requirement_id, CASE WHEN s.submission_id IS NULL OR s.invalidated_at IS NOT NULL THEN 'missing'
 WHEN r.decision IS NULL THEN 'awaiting_review' ELSE r.decision END AS state
 FROM evidence_requirement e LEFT JOIN LATERAL
 (SELECT * FROM document_submission s WHERE s.requirement_id=e.requirement_id ORDER BY version_no DESC LIMIT 1) s ON true
 LEFT JOIN LATERAL (SELECT decision FROM submission_review r WHERE r.submission_id=s.submission_id ORDER BY review_no DESC LIMIT 1) r ON true;
SELECT probe('D02 receipt re-review and purge lifecycle','ACCEPT',$$
SELECT ensure((SELECT state='missing' FROM lab.requirement_state WHERE requirement_id=id(53)));
INSERT INTO document_submission SELECT id(57),requirement_id,3,uploaded_by_account_id,now(),'sample','sample/three',10,'application/pdf',NULL,NULL,NULL FROM document_submission WHERE submission_id=id(56);
SELECT ensure((SELECT state='awaiting_review' FROM lab.requirement_state WHERE requirement_id=id(52)));
INSERT INTO submission_review VALUES(id(57),1,id(1),now(),'accepted',NULL),(id(57),2,id(1),now(),'replacement_requested','Unreadable');
SELECT ensure((SELECT state='replacement_requested' FROM lab.requirement_state WHERE requirement_id=id(52)));
UPDATE document_submission SET purged_at=now(),storage_key=NULL WHERE submission_id=id(57);
SELECT ensure((SELECT state='replacement_requested' FROM lab.requirement_state WHERE requirement_id=id(52)));
UPDATE document_submission SET invalidated_at=now(),invalidation_reason='Wrong material' WHERE submission_id=id(57);
SELECT ensure((SELECT state='missing' FROM lab.requirement_state WHERE requirement_id=id(52)))
$$);
CREATE VIEW lab.visible_updates AS
 SELECT p.case_id,p.publication_no,r.published_stage_id,r.client_message FROM published_progress_update p
 JOIN LATERAL (SELECT * FROM progress_update_revision r WHERE r.update_id=p.update_id ORDER BY revision_no DESC LIMIT 1) r ON true
 WHERE r.action <> 'withdraw';
SELECT probe('P02 last effective stage survives message-only item and withdrawal','ACCEPT',$$
INSERT INTO published_progress_update VALUES(id(62),id(31),2);
INSERT INTO progress_update_revision VALUES(id(62),1,'publish',NULL,'Message only',id(1),now());
SELECT ensure((SELECT published_stage_id=id(22) FROM lab.visible_updates WHERE case_id=id(31) AND published_stage_id IS NOT NULL ORDER BY publication_no DESC LIMIT 1));
INSERT INTO progress_update_revision VALUES(id(61),2,'withdraw',NULL,NULL,id(1),now());
SELECT ensure(NOT EXISTS(SELECT FROM lab.visible_updates WHERE case_id=id(31) AND published_stage_id IS NOT NULL))
$$);
SELECT probe('W02 completed work excluded from overdue list','ACCEPT',$$
UPDATE case_task SET due_on=DATE '2026-01-01',completed_at=now() WHERE task_id=id(71);
SELECT ensure(NOT EXISTS(SELECT FROM case_task WHERE completed_at IS NULL AND cancelled_at IS NULL AND due_on<DATE '2026-01-02'))
$$);
SELECT probe('W02 trusted named-zone lookup rejects unknown input','ACCEPT',$$
SELECT ensure(EXISTS(SELECT FROM pg_timezone_names WHERE name='Asia/Karachi') AND NOT EXISTS(SELECT FROM pg_timezone_names WHERE name='Unknown/Example'))
$$);
-- Example reminder eligibility at a supplied instant; cancellation suppresses reminders.
CREATE FUNCTION lab.reminder_ok(booking uuid, requested_change integer, recipient uuid, at_time timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT FROM appointment b
 JOIN LATERAL (SELECT * FROM appointment_change h WHERE h.appointment_id=b.appointment_id ORDER BY change_no DESC LIMIT 1) latest ON true
 JOIN consultancy_case cs USING(case_id) JOIN client c ON c.client_id=cs.main_client_id JOIN account a ON a.account_id=c.account_id
 LEFT JOIN case_applicant p ON p.applicant_id=b.applicant_id
 WHERE b.appointment_id=booking AND latest.change_no=requested_change AND a.account_id=recipient AND a.role='client'
 AND a.access_state='enabled' AND a.activated_at IS NOT NULL AND latest.client_visible AND latest.status='scheduled'
 AND latest.changed_at <= latest.scheduled_for-interval '24 hours' AND at_time>=latest.scheduled_for-interval '24 hours' AND at_time<latest.scheduled_for
 AND (b.applicant_id IS NULL OR (p.removed_at IS NULL AND (p.main_client_id=c.client_id OR EXISTS(SELECT FROM applicant_access_authorisation g
 WHERE g.applicant_id=p.applicant_id AND g.grantee_client_id=c.client_id AND g.revoked_at IS NULL)))))
$$;
SELECT probe('W03/N02 due reminder and last-moment authority check','ACCEPT',$$
SELECT ensure(reminder_ok(id(72),1,id(3),'2026-01-31 07:00Z') AND NOT reminder_ok(id(72),1,id(3),'2026-01-31 06:59Z'));
UPDATE applicant_access_authorisation SET revoked_at=now();
SELECT ensure(NOT reminder_ok(id(72),1,id(3),'2026-01-31 07:00Z'))
$$);
SELECT probe('W03/N02 reschedule short notice suppresses stale and new reminder','ACCEPT',$$
INSERT INTO appointment_change SELECT appointment_id,2,title,instructions,'2026-01-31 10:00Z',time_zone,status,client_visible,changed_by_account_id,'2026-01-31 06:00Z' FROM appointment_change WHERE appointment_id=id(72);
SELECT ensure(NOT reminder_ok(id(72),1,id(3),'2026-01-31 07:00Z') AND NOT reminder_ok(id(72),2,id(3),'2026-01-31 07:00Z'))
$$);
SELECT probe('N02 guarded read recipient, schedule and suppression','ACCEPT',$$
UPDATE portal_notification SET suppressed_at=now() WHERE notification_id=id(91);
UPDATE portal_notification SET visible_from='2030-01-01' WHERE notification_id=id(92);
UPDATE portal_notification SET read_at='2026-02-01' WHERE recipient_account_id=id(4) AND visible_from<='2026-02-01' AND suppressed_at IS NULL;
SELECT ensure(NOT EXISTS(SELECT FROM portal_notification WHERE read_at IS NOT NULL));
UPDATE portal_notification SET read_at='2026-02-01' WHERE recipient_account_id=id(3) AND visible_from<='2026-02-01' AND suppressed_at IS NULL;
SELECT ensure((SELECT count(read_at)=3 FROM portal_notification))
$$);
-- Illustrative runtime privilege boundary, separate from authenticated application users.
CREATE ROLE review_history_writer NOLOGIN;
GRANT USAGE ON SCHEMA portal TO review_history_writer;
GRANT INSERT ON portal.audit_event TO review_history_writer;
SELECT probe('A01 restricted DB role cannot rewrite audit','42501',$$
SET LOCAL ROLE review_history_writer; UPDATE portal.audit_event SET action='changed'
$$);
SELECT probe('A01 restricted DB role cannot delete audit','42501',$$
SET LOCAL ROLE review_history_writer; DELETE FROM portal.audit_event
$$);
SELECT probe('A01 restricted DB role cannot read private notes','42501',$$
SET LOCAL ROLE review_history_writer; SELECT note_text FROM portal.private_case_note
$$);
SELECT probe('A01 restricted DB role can append audit','ACCEPT',$$
SET LOCAL ROLE review_history_writer; INSERT INTO portal.audit_event(actor_kind,action,target_kind,target_key,occurred_at)
VALUES('system','recorded','job','synthetic',now())
$$);
-- The actual provider would supply verified-email status and an authenticated subject.
CREATE FUNCTION lab.consume_invite(inv uuid, target uuid, verified boolean, at_time timestamptz)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE consumed uuid;
BEGIN
 PERFORM 1 FROM account WHERE account_id=target AND activated_at IS NULL AND access_state='enabled' FOR UPDATE;
 IF NOT FOUND OR verified IS DISTINCT FROM true THEN RETURN false; END IF;
 UPDATE account_invitation SET redeemed_at=at_time WHERE invitation_id=inv AND invitee_account_id=target
 AND issued_at<=at_time AND expires_at>at_time AND revoked_at IS NULL AND redeemed_at IS NULL RETURNING invitation_id INTO consumed;
 IF consumed IS NULL THEN RETURN false; END IF;
 UPDATE account SET activated_at=at_time WHERE account_id=target;
 RETURN true;
END $$;
SELECT probe('I02 verified live first activation and sibling resend','ACCEPT',$$
INSERT INTO account_invitation VALUES(id(6),id(4),id(1),'2026-01-01','2026-01-05',NULL,NULL);
SELECT ensure(NOT consume_invite(id(5),id(4),false,'2026-01-03') AND NOT consume_invite(id(5),id(4),true,'2026-01-05'));
UPDATE account_invitation SET revoked_at='2026-01-02' WHERE invitation_id=id(6);
SELECT ensure(NOT consume_invite(id(6),id(4),true,'2026-01-03'));
SELECT ensure(consume_invite(id(5),id(4),true,'2026-01-03'));
SELECT ensure(NOT consume_invite(id(5),id(4),true,'2026-01-03'))
$$);
SELECT probe('C03 removed applicant guarded new work direct and via request','ACCEPT',$$
UPDATE case_applicant SET removed_at=now() WHERE applicant_id=id(42);
SELECT ensure(NOT EXISTS(SELECT FROM case_applicant WHERE applicant_id=id(42) AND removed_at IS NULL));
SELECT ensure(NOT EXISTS(SELECT FROM evidence_requirement e JOIN case_applicant p ON (e.case_id,e.applicant_id)=(p.case_id,p.applicant_id)
 WHERE e.requirement_id=id(52) AND p.removed_at IS NULL))
$$);
SELECT probe('D03 current usable review guard excludes stale and purged file','ACCEPT',$$
UPDATE document_submission SET purged_at=now(),storage_key=NULL WHERE submission_id=id(56);
SELECT ensure(NOT EXISTS(SELECT FROM (SELECT * FROM document_submission WHERE requirement_id=id(52) ORDER BY version_no DESC LIMIT 1) cur
 WHERE cur.submission_id=id(55) OR (cur.submission_id=id(56) AND cur.invalidated_at IS NULL AND cur.purged_at IS NULL)))
$$);
SELECT probe('A01 restricted audit role cannot truncate','42501',$$
SET LOCAL ROLE review_history_writer; TRUNCATE portal.audit_event
$$);
