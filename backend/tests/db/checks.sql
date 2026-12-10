-- Run once after fixtures.sql. Successful and rejected probes both roll back their writes.
SET search_path = portal, lab, pg_catalog;
SET TIME ZONE 'UTC';
CREATE TABLE lab.results (
    seq integer GENERATED ALWAYS AS IDENTITY, test text, expected text, actual text,
    status text, detail text
);
CREATE FUNCTION lab.probe(label text, wanted text, statement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE affected bigint; observed text; info text; obj text;
BEGIN
    BEGIN
        EXECUTE statement;
        -- Positive probes finish with an affected row or an explicit SELECT ensure(...).
        -- Guarded writes that intentionally affect zero rows assert their postcondition.
        IF wanted='ACCEPT' OR (wanted='REJECT' AND statement ~* '^\s*(INSERT|UPDATE|DELETE)') THEN
            GET DIAGNOSTICS affected = ROW_COUNT;
            IF affected = 0 THEN RAISE EXCEPTION 'Missing test fixture'; END IF;
        END IF;
        RAISE EXCEPTION SQLSTATE 'Z0001' USING MESSAGE = 'successful probe; undo writes';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN observed := 'ACCEPT';
    WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS observed = RETURNED_SQLSTATE, info = MESSAGE_TEXT, obj = CONSTRAINT_NAME;
    END;
    INSERT INTO lab.results(test, expected, actual, status, detail)
    VALUES(label,wanted,observed,CASE
        WHEN wanted=observed THEN 'PASS'
        WHEN wanted='REJECT' AND (observed LIKE '23%' OR observed='42501') THEN 'PASS'
        WHEN wanted='REJECT' AND observed='ACCEPT' THEN 'DEFERRED'
        ELSE 'FAIL'
    END,coalesce(nullif(obj,''),info,''));
END $$;
CREATE FUNCTION lab.verify(label text, ok boolean) RETURNS void LANGUAGE sql AS $$
 INSERT INTO lab.results(test,expected,actual,status,detail)
 VALUES(label,'true',coalesce(ok::text,'NULL'),CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END,'')
$$;
-- Assertions inside a rollback-only probe.
CREATE FUNCTION lab.ensure(ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'postcondition failed'; END IF; END $$;
DO $$
DECLARE r record; f record; v text; cond text; rhs text; rel text; par text; col text; lastcol text; chosen text; prior text;
BEGIN
 FOR r IN SELECT table_name,column_name FROM information_schema.columns
          WHERE table_schema='portal' AND is_nullable='NO' ORDER BY 1,ordinal_position LOOP
   PERFORM probe('X03 NULL '||r.table_name||'.'||r.column_name,'23502',
     format('UPDATE %I SET %I=NULL WHERE ctid=(SELECT ctid FROM %I LIMIT 1)',r.table_name,r.column_name,r.table_name));
 END LOOP;
 FOR f IN SELECT c.*, c.conrelid::regclass AS child,c.confrelid::regclass AS parent
          FROM pg_constraint c WHERE c.connamespace='portal'::regnamespace AND contype='f' ORDER BY conname LOOP
   SELECT string_agg(format('%I IS NOT NULL',a.attname),' AND ' ORDER BY u.i),
          (array_agg(a.attname ORDER BY u.i DESC))[1]
   INTO cond,lastcol FROM unnest(f.conkey) WITH ORDINALITY u(n,i)
   JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=u.n;
   rel:=f.child::text; par:=f.parent::text;
   EXECUTE format('SELECT EXISTS(SELECT FROM %s WHERE %s)',rel,cond) INTO chosen;
   -- Populate optional links that the normal fixtures legitimately leave empty.
   prior:=CASE WHEN rel='case_task' AND lastcol='applicant_id' THEN 'UPDATE case_task SET applicant_id=id(42); '
               WHEN rel='case_task' AND lastcol='requirement_id' THEN 'UPDATE case_task SET requirement_id=id(52); '
               WHEN rel='case_stage_change' AND lastcol='previous_stage_id' THEN
                 'INSERT INTO case_stage_change VALUES(id(31),2,id(22),id(23),id(1),now()); ' ELSE '' END;
   PERFORM ensure(chosen::boolean OR prior<>'');
   rhs:=CASE WHEN lastcol LIKE '%_no' THEN '1999999999' ELSE 'id(987654)' END;
   -- Incoming references on a populated parent can mask the outgoing orphan violation.
   -- For these four keys, insert an unreferenced child with a fresh identity instead.
   v:=CASE WHEN rel='case_fee' THEN 'INSERT INTO case_fee VALUES(id(987654),100,0)'
           WHEN rel='appointment_change' AND lastcol='appointment_id' THEN
             'INSERT INTO appointment_change SELECT id(987654),1,title,instructions,scheduled_for,time_zone,status,client_visible,changed_by_account_id,changed_at FROM appointment_change LIMIT 1'
           WHEN rel='progress_update_revision' AND lastcol='update_id' THEN
             'INSERT INTO progress_update_revision SELECT id(987654),1,action,published_stage_id,client_message,actor_account_id,recorded_at FROM progress_update_revision WHERE revision_no=1 LIMIT 1'
           WHEN rel='consultancy_case' AND lastcol='main_client_id' THEN
             'INSERT INTO consultancy_case SELECT id(987653),NULL,id(987654),country_id,visa_type_id,current_stage_id,created_by_account_id,opened_at,''CASE-ORPHAN'' FROM consultancy_case LIMIT 1'
           ELSE prior||format('UPDATE %s SET %I=%s WHERE ctid=(SELECT ctid FROM %s WHERE %s LIMIT 1)',rel,lastcol,rhs,rel,cond) END;
   PERFORM probe('X04 orphan '||f.conname,'23503',v);
   PERFORM verify('X04 named orphan constraint '||f.conname,
     (SELECT detail=f.conname FROM lab.results WHERE test='X04 orphan '||f.conname));
   PERFORM verify('X04 actions '||f.conname, f.confupdtype='r' AND f.confdeltype='r' AND NOT f.condeferrable AND f.convalidated);
 END LOOP;
 FOR r IN SELECT conrelid::regclass AS t, conname FROM pg_constraint WHERE connamespace='portal'::regnamespace AND contype='p' ORDER BY conname LOOP
   PERFORM probe('X06 duplicate primary key '||r.t,'23505',format('INSERT INTO %s SELECT * FROM %s LIMIT 1',r.t,r.t));
 END LOOP;
END $$;

SELECT lab.probe('X06 duplicate alternate account auth_subject', '23505', $test$
INSERT INTO account SELECT gen_random_uuid(), auth_subject, display_name, role, access_state, activated_at, created_at FROM account WHERE auth_subject IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 duplicate alternate client client_reference', '23505', $test$
INSERT INTO client SELECT gen_random_uuid(), client_reference, NULL, full_name, contact_phone, contact_email, preferred_language, registered_by_account_id, registered_at FROM client WHERE client_reference IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 duplicate alternate client account_id', '23505', $test$
INSERT INTO client SELECT gen_random_uuid(), 'another-client-ref', account_id, full_name, contact_phone, contact_email, preferred_language, registered_by_account_id, registered_at FROM client WHERE account_id IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 duplicate alternate destination_country country_name', '23505', $test$
INSERT INTO destination_country SELECT gen_random_uuid(), country_name, retired_at FROM destination_country WHERE country_name IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 duplicate alternate visa_type visa_type_name', '23505', $test$
INSERT INTO visa_type SELECT gen_random_uuid(), visa_type_name, retired_at FROM visa_type WHERE visa_type_name IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 candidate key consultancy_case case_id,main_client_id', 'ACCEPT', $test$
SELECT ensure(EXISTS (SELECT FROM pg_constraint WHERE conrelid='consultancy_case'::regclass AND contype='u' AND pg_get_constraintdef(oid)='UNIQUE (case_id, main_client_id)'))
$test$);

SELECT lab.probe('X06 duplicate alternate consultancy_case case_reference', '23505', $test$
INSERT INTO consultancy_case SELECT gen_random_uuid(), prior_case_id, main_client_id, country_id, visa_type_id, current_stage_id, created_by_account_id, opened_at, case_reference FROM consultancy_case WHERE case_reference IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 candidate key case_applicant case_id,applicant_id', 'ACCEPT', $test$
SELECT ensure(EXISTS (SELECT FROM pg_constraint WHERE conrelid='case_applicant'::regclass AND contype='u' AND pg_get_constraintdef(oid)='UNIQUE (case_id, applicant_id)'))
$test$);

SELECT lab.probe('X06 duplicate alternate case_applicant case_id,main_client_id', '23505', $test$
INSERT INTO case_applicant SELECT gen_random_uuid(), case_id, full_name, main_client_id, relationship_to_main_client, submitted_on, official_outcome, decision_on, removed_at FROM case_applicant WHERE case_id IS NOT NULL AND main_client_id IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 candidate key evidence_requirement case_id,requirement_id', 'ACCEPT', $test$
SELECT ensure(EXISTS (SELECT FROM pg_constraint WHERE conrelid='evidence_requirement'::regclass AND contype='u' AND pg_get_constraintdef(oid)='UNIQUE (case_id, requirement_id)'))
$test$);

SELECT lab.probe('X06 duplicate alternate document_submission storage_key', '23505', $test$
INSERT INTO document_submission SELECT gen_random_uuid(), requirement_id, version_no+10, uploaded_by_account_id, received_at, original_filename, storage_key, size_bytes, content_type, invalidated_at, invalidation_reason, purged_at FROM document_submission WHERE storage_key IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 duplicate alternate document_submission requirement_id,version_no', '23505', $test$
INSERT INTO document_submission SELECT gen_random_uuid(), requirement_id, version_no, uploaded_by_account_id, received_at, original_filename, 'another-key', size_bytes, content_type, invalidated_at, invalidation_reason, purged_at FROM document_submission WHERE requirement_id IS NOT NULL AND version_no IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 duplicate alternate case_stage stage_name', '23505', $test$
INSERT INTO case_stage SELECT gen_random_uuid(), stage_name, stage_category, display_order, retired_at FROM case_stage WHERE stage_name IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 duplicate alternate published_progress_update case_id,publication_no', '23505', $test$
INSERT INTO published_progress_update SELECT gen_random_uuid(), case_id, publication_no FROM published_progress_update WHERE case_id IS NOT NULL AND publication_no IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('X06 duplicate alternate portal_notification recipient_account_id,event_key', '23505', $test$
INSERT INTO portal_notification SELECT gen_random_uuid(), recipient_account_id, case_id, requirement_id, submission_id, review_no, update_id, revision_no, task_id, appointment_id, change_no, alert_kind, event_key, created_at, visible_from, read_at, suppressed_at FROM portal_notification WHERE recipient_account_id IS NOT NULL AND event_key IS NOT NULL LIMIT 1
$test$);

SELECT lab.probe('I01 offline case and shared contact', 'ACCEPT', $test$
SELECT ensure((SELECT count(*)=2 FROM client WHERE contact_phone='03000000000') AND EXISTS(SELECT FROM consultancy_case JOIN client ON client_id=main_client_id WHERE account_id IS NULL AND client_reference='0002') AND EXISTS(SELECT FROM client WHERE full_name='نمونہ'))
$test$);

SELECT lab.probe('I01 later account link', 'ACCEPT', $test$
WITH linked AS (
  UPDATE client SET account_id=id(4) WHERE client_id=id(12) RETURNING client_id,account_id
)
SELECT ensure((SELECT (client_id,account_id)=(id(12),id(4)) FROM linked))
$test$);

SELECT lab.probe('GAP I01 staff as client account', '23514', $test$
UPDATE client SET account_id=id(2) WHERE client_id=id(12)
$test$);

SELECT lab.probe('I01 multiple unlinked clients and generated defaults', 'ACCEPT', $test$
INSERT INTO client(client_reference,full_name,contact_phone,registered_by_account_id) VALUES ('0003','One','0000',id(1)),('0004','Two','0000',id(1));
SELECT ensure((SELECT count(DISTINCT client_id)=2 FROM client WHERE client_reference IN ('0003','0004') AND registered_at IS NOT NULL AND account_id IS NULL))
$test$);

SELECT lab.probe('I01 blank role name', '23514', $test$
UPDATE account SET display_name=E' \t\n' WHERE account_id=id(1)
$test$);

SELECT lab.probe('I02 expiry boundary', '23514', $test$
UPDATE account_invitation SET redeemed_at=expires_at
$test$);

SELECT lab.probe('I02 before issue', '23514', $test$
UPDATE account_invitation SET redeemed_at=issued_at-interval '1 second'
$test$);

SELECT lab.probe('I02 revoke and redeem', '23514', $test$
UPDATE account_invitation SET redeemed_at=issued_at,revoked_at=issued_at
$test$);

SELECT lab.probe('I02 resend retains both invitations', 'ACCEPT', $test$
INSERT INTO account_invitation VALUES(id(6),id(4),id(1),'2026-01-02','2026-01-06',NULL,NULL); SELECT ensure((SELECT count(*)=2 FROM account_invitation WHERE invitee_account_id=id(4)))
$test$);

SELECT lab.probe('GAP I03 unassigned employee writes historical private note', 'REJECT', $test$
INSERT INTO private_case_note(case_id,author_account_id,note_text) VALUES(id(31),id(2),'Synthetic')
$test$);

SELECT lab.probe('GAP I03 client as reviewer', 'REJECT', $test$
UPDATE submission_review SET reviewer_account_id=id(3)
$test$);

SELECT lab.probe('I03 disable preserves actor history', 'ACCEPT', $test$
UPDATE account SET access_state='disabled' WHERE account_id=id(1); SELECT ensure(EXISTS(SELECT FROM submission_review WHERE reviewer_account_id=id(1)))
$test$);

SELECT lab.probe('X04 preserve referenced account', '23503', $test$
DELETE FROM account WHERE account_id=id(1)
$test$);

SELECT lab.probe('X04 preserve referenced consultancy_case', '23503', $test$
DELETE FROM consultancy_case WHERE case_id=id(31)
$test$);

SELECT lab.probe('X04 preserve referenced document_submission', '23503', $test$
DELETE FROM document_submission WHERE submission_id=id(55)
$test$);

SELECT lab.probe('X04 preserve referenced audit_event', '23503', $test$
DELETE FROM audit_event WHERE audit_event_id=id(81)
$test$);

SELECT lab.probe('X04 preserve referenced case_fee', '23503', $test$
DELETE FROM case_fee WHERE case_id=id(31)
$test$);

SELECT lab.probe('X04 preserve referenced checklist_template_item', '23503', $test$
DELETE FROM checklist_template_item WHERE template_item_id=id(51)
$test$);

SELECT lab.probe('X04 preserve referenced destination_country', '23503', $test$
DELETE FROM destination_country WHERE country_id=id(20)
$test$);

SELECT lab.probe('X04 block used account key update', '23503', $test$
UPDATE account SET account_id=id(1234) WHERE account_id=id(1)
$test$);

SELECT lab.probe('C01 current family sizes', 'ACCEPT', $test$
SELECT ensure((SELECT count(*)=2 FROM case_applicant WHERE case_id=id(31) AND removed_at IS NULL) AND (SELECT count(*)=1 FROM case_applicant WHERE case_id=id(32) AND removed_at IS NULL))
$test$);

SELECT lab.probe('C01 wrong main contact', '23503', $test$
UPDATE case_applicant SET main_client_id=id(12) WHERE applicant_id=id(42)
$test$);

SELECT lab.probe('C01 second own applicant', '23505', $test$
UPDATE case_applicant SET main_client_id=id(11) WHERE applicant_id=id(42)
$test$);

SELECT lab.probe('C01 removed main applicant', '23514', $test$
UPDATE case_applicant SET removed_at=now() WHERE applicant_id=id(41)
$test$);

SELECT lab.probe('C02 mixed outcomes and no decision', 'ACCEPT', $test$
UPDATE case_applicant SET official_outcome='approved' WHERE applicant_id=id(41); UPDATE case_applicant SET official_outcome='refused' WHERE applicant_id=id(42); SELECT ensure((SELECT count(DISTINCT official_outcome)=2 FROM case_applicant WHERE case_id=id(31)) AND (SELECT official_outcome IS NULL FROM case_applicant WHERE applicant_id=id(43)))
$test$);

SELECT lab.probe('C02 same prior case', '23514', $test$
UPDATE consultancy_case SET prior_case_id=case_id WHERE case_id=id(31)
$test$);

SELECT lab.probe('GAP C02 circular prior chain', 'REJECT', $test$
UPDATE consultancy_case SET prior_case_id=id(33) WHERE case_id=id(31)
$test$);

SELECT lab.probe('C02 retire country preserve existing case', 'ACCEPT', $test$
UPDATE destination_country SET retired_at=now(); SELECT ensure(EXISTS(SELECT FROM consultancy_case JOIN destination_country USING(country_id) WHERE retired_at IS NOT NULL))
$test$);

SELECT lab.probe('GAP C03 unrelated grant', 'REJECT', $test$
INSERT INTO applicant_access_authorisation VALUES(id(46),id(42),id(12),now(),NULL)
$test$);

SELECT lab.probe('C03 duplicate live grant', '23505', $test$
INSERT INTO applicant_access_authorisation VALUES(id(46),id(42),id(11),now(),NULL)
$test$);

SELECT lab.probe('C03 grant revoke and regrant', 'ACCEPT', $test$
UPDATE applicant_access_authorisation SET revoked_at=now(); INSERT INTO applicant_access_authorisation VALUES(id(46),id(42),id(11),now(),NULL); SELECT ensure((SELECT count(*)=2 AND count(revoked_at)=1 FROM applicant_access_authorisation))
$test$);

SELECT lab.probe('GAP C03 request for removed applicant', 'REJECT', $test$
UPDATE case_applicant SET removed_at=now() WHERE applicant_id=id(42); UPDATE evidence_requirement SET applicant_id=id(42) WHERE requirement_id=id(54)
$test$);

SELECT lab.probe('C04 reassignment then unassignment', 'ACCEPT', $test$
INSERT INTO assignment_change VALUES(id(31),2,id(2),id(1),now()),(id(31),3,NULL,id(1),now()); SELECT ensure((SELECT assignee_account_id IS NULL FROM assignment_change WHERE case_id=id(31) ORDER BY change_no DESC LIMIT 1))
$test$);

SELECT lab.probe('D01 cross-case applicant', '23503', $test$
UPDATE evidence_requirement SET applicant_id=id(43) WHERE requirement_id=id(52)
$test$);

SELECT lab.probe('D01 snapshot survives template edit and retirement', 'ACCEPT', $test$
UPDATE checklist_template_item SET label='Renamed', retired_at=now(); SELECT ensure((SELECT label='Sample request' FROM evidence_requirement WHERE requirement_id=id(52)))
$test$);

SELECT lab.probe('D02 invalid review choice', '23514', $test$
UPDATE submission_review SET decision='other'
$test$);

SELECT lab.probe('D03 replacement needs text', '23514', $test$
UPDATE submission_review SET feedback=NULL WHERE decision='replacement_requested'
$test$);

SELECT lab.probe('D03 whitespace feedback', '23514', $test$
UPDATE submission_review SET feedback=E' \n\t' WHERE decision='replacement_requested'
$test$);

SELECT lab.probe('D03 key cleared prematurely', '23514', $test$
UPDATE document_submission SET storage_key=NULL WHERE version_no=2
$test$);

SELECT lab.probe('D03 purge both keys and retain latest result', 'ACCEPT', $test$
UPDATE document_submission SET storage_key=NULL,purged_at=now();
SELECT ensure((SELECT count(*)=2 FROM document_submission WHERE storage_key IS NULL) AND
(SELECT decision='replacement_requested' FROM submission_review WHERE submission_id=id(56) ORDER BY review_no DESC LIMIT 1))
$test$);

SELECT lab.probe('D03 invalidate latest without fallback', 'ACCEPT', $test$
UPDATE document_submission SET invalidated_at=now(),invalidation_reason='Incorrect sample' WHERE submission_id=id(56);
SELECT ensure((SELECT invalidated_at IS NOT NULL FROM document_submission WHERE requirement_id=id(52) ORDER BY version_no DESC LIMIT 1))
$test$);

SELECT lab.probe('GAP D03 re-review obsolete version', 'REJECT', $test$
INSERT INTO submission_review VALUES(id(55),2,id(1),now(),'accepted',NULL)
$test$);

SELECT lab.probe('D03 negative size', '23514', $test$
UPDATE document_submission SET size_bytes=-1
$test$);

SELECT lab.probe('X05 zero-byte draft boundary', 'ACCEPT', $test$
UPDATE document_submission SET size_bytes=0
$test$);

SELECT lab.probe('X05 byte overflow', '22003', $test$
UPDATE document_submission SET size_bytes=9223372036854775808
$test$);

SELECT lab.probe('X05 history overflow', '22003', $test$
UPDATE assignment_change SET change_no=2147483648
$test$);

SELECT lab.probe('X05 nonpositive version', '23514', $test$
UPDATE document_submission SET version_no=0
$test$);

SELECT lab.probe('P01 missing previous stage', '23514', $test$
INSERT INTO case_stage_change VALUES(id(31),2,NULL,id(23),id(1),now())
$test$);

SELECT lab.probe('GAP P01 stale previous stage and current snapshot mismatch', 'REJECT', $test$
INSERT INTO case_stage_change VALUES(id(31),2,id(23),id(22),id(1),now())
$test$);

SELECT lab.probe('P01 close rename reopen and preserve chain', 'ACCEPT', $test$
UPDATE consultancy_case SET current_stage_id=id(23) WHERE case_id=id(31);
INSERT INTO case_stage_change VALUES(id(31),2,id(22),id(23),id(1),now());
UPDATE case_stage SET stage_name='Finished' WHERE stage_id=id(23);
SELECT ensure((SELECT stage_category='closed' FROM case_stage WHERE stage_id=id(23)));
UPDATE consultancy_case SET current_stage_id=id(22) WHERE case_id=id(31);
INSERT INTO case_stage_change VALUES(id(31),3,id(23),id(22),id(1),now());
SELECT ensure((SELECT count(*)=3 FROM case_stage_change WHERE case_id=id(31)))
$test$);

SELECT lab.probe('P02 correct then withdraw preserves original position', 'ACCEPT', $test$
INSERT INTO progress_update_revision VALUES(id(61),2,'correct',id(23),'Correction',id(1),now()),(id(61),3,'withdraw',NULL,NULL,id(1),now());
SELECT ensure((SELECT publication_no=1 FROM published_progress_update WHERE update_id=id(61)) AND
(SELECT action='withdraw' FROM progress_update_revision WHERE update_id=id(61) ORDER BY revision_no DESC LIMIT 1))
$test$);

SELECT lab.probe('P02 empty publication', '23514', $test$
UPDATE progress_update_revision SET published_stage_id=NULL,client_message=NULL
$test$);

SELECT lab.probe('W01/W02 requirement scope', 'ACCEPT', $test$
UPDATE case_task SET requirement_id=id(52)
$test$);

SELECT lab.probe('W01/W02 applicant scope', 'ACCEPT', $test$
UPDATE case_task SET applicant_id=id(42)
$test$);

SELECT lab.probe('W01/W02 both scopes', '23514', $test$
UPDATE case_task SET applicant_id=id(42),requirement_id=id(52)
$test$);

SELECT lab.probe('W01/W02 foreign requirement', '23503', $test$
UPDATE case_task SET requirement_id=id(53)
$test$);

SELECT lab.probe('W01/W02 foreign applicant', '23503', $test$
UPDATE case_task SET applicant_id=id(43)
$test$);

SELECT lab.probe('W01/W02 unassigned staff', 'ACCEPT', $test$
UPDATE case_task SET responsible_staff_account_id=NULL
$test$);

SELECT lab.probe('W01/W02 client with staff assignee', '23514', $test$
UPDATE case_task SET responsible_party='client'
$test$);

SELECT lab.probe('W01/W02 date only', 'ACCEPT', $test$
UPDATE case_task SET due_on='2026-01-02'
$test$);

SELECT lab.probe('W01/W02 exact and zone', 'ACCEPT', $test$
UPDATE case_task SET due_at='2026-01-01 19:00Z',due_time_zone='Asia/Karachi'
$test$);

SELECT lab.probe('W01/W02 both deadline forms', '23514', $test$
UPDATE case_task SET due_on=current_date,due_at=now(),due_time_zone='UTC'
$test$);

SELECT lab.probe('W01/W02 missing zone', '23514', $test$
UPDATE case_task SET due_at=now()
$test$);

SELECT lab.probe('W01/W02 orphan zone', '23514', $test$
UPDATE case_task SET due_time_zone='UTC'
$test$);

SELECT lab.probe('W01/W02 both terminal states', '23514', $test$
UPDATE case_task SET completed_at=now(),cancelled_at=now()
$test$);

SELECT lab.probe('W02 Pakistan date changes at 19 UTC', 'ACCEPT', $test$
SELECT ensure(('2026-01-01 18:59:59Z'::timestamptz AT TIME ZONE 'Asia/Karachi')::date = DATE '2026-01-01' AND ('2026-01-01 19:00Z'::timestamptz AT TIME ZONE 'Asia/Karachi')::date = DATE '2026-01-02')
$test$);

SELECT lab.probe('GAP W02 unknown named zone', '23514', $test$
UPDATE case_task SET due_at=now(),due_time_zone='Unknown/Example'
$test$);

SELECT lab.probe('W03 foreign booking applicant', '23503', $test$
UPDATE appointment SET applicant_id=id(43) WHERE appointment_id=id(72)
$test$);

SELECT lab.probe('W03 reschedule and cancel latest booking', 'ACCEPT', $test$
INSERT INTO appointment_change SELECT appointment_id,2,title,instructions,scheduled_for+interval '1 day',time_zone,'scheduled',client_visible,changed_by_account_id,now() FROM appointment_change WHERE appointment_id=id(72);
INSERT INTO appointment_change SELECT appointment_id,3,title,instructions,scheduled_for,time_zone,'cancelled',client_visible,changed_by_account_id,now() FROM appointment_change WHERE appointment_id=id(72) AND change_no=2;
SELECT ensure((SELECT status='cancelled' FROM appointment_change WHERE appointment_id=id(72) ORDER BY change_no DESC LIMIT 1))
$test$);

SELECT lab.probe('F01 pair NULL / NULL', 'ACCEPT', $test$
UPDATE case_fee SET agreed_amount=NULL,total_received=NULL
$test$);

SELECT lab.probe('F01 pair 0 / 0', 'ACCEPT', $test$
UPDATE case_fee SET agreed_amount=0,total_received=0
$test$);

SELECT lab.probe('F01 pair 150000 / 0', 'ACCEPT', $test$
UPDATE case_fee SET agreed_amount=150000,total_received=0
$test$);

SELECT lab.probe('F01 pair 150000 / 50000', 'ACCEPT', $test$
UPDATE case_fee SET agreed_amount=150000,total_received=50000
$test$);

SELECT lab.probe('F01 pair 150000 / 150000', 'ACCEPT', $test$
UPDATE case_fee SET agreed_amount=150000,total_received=150000
$test$);

SELECT lab.probe('F01 pair -1 / 0', '23514', $test$
UPDATE case_fee SET agreed_amount=-1,total_received=0
$test$);

SELECT lab.probe('F01 pair 1 / -1', '23514', $test$
UPDATE case_fee SET agreed_amount=1,total_received=-1
$test$);

SELECT lab.probe('F01 pair 1 / 2', '23514', $test$
UPDATE case_fee SET agreed_amount=1,total_received=2
$test$);

SELECT lab.probe('F01 pair 1 / NULL', '23514', $test$
UPDATE case_fee SET agreed_amount=1,total_received=NULL
$test$);

SELECT lab.probe('F01 pair NULL / 1', '23514', $test$
UPDATE case_fee SET agreed_amount=NULL,total_received=1
$test$);

SELECT lab.probe('F01 pair 9999999999.99 / 0', 'ACCEPT', $test$
UPDATE case_fee SET agreed_amount=9999999999.99,total_received=0
$test$);

SELECT lab.probe('F01 pair 10000000000 / 0', '23514', $test$
UPDATE case_fee SET agreed_amount=10000000000,total_received=0
$test$);

SELECT lab.probe('F01 pair 1.009 / 0', '23514', $test$
UPDATE case_fee SET agreed_amount=1.009,total_received=0
$test$);

SELECT lab.probe('F01 pair 1 / 0.009', '23514', $test$
UPDATE case_fee SET agreed_amount=1,total_received=0.009
$test$);

SELECT lab.probe('F01 pair NaN / NaN', '23514', $test$
UPDATE case_fee SET agreed_amount='NaN',total_received='NaN'
$test$);

SELECT lab.probe('F01 pair Infinity / 0', '23514', $test$
UPDATE case_fee SET agreed_amount='Infinity',total_received=0
$test$);

SELECT lab.probe('F01 proposed typmod rounds input', 'ACCEPT', $test$
SELECT ensure((1.009::numeric(12,2)=1.01))
$test$);

SELECT lab.probe('F02 clear exclude and restore agreement', 'ACCEPT', $test$
INSERT INTO fee_change VALUES(id(31),2,'entered_in_error',150000,50000,NULL,NULL,id(1),now(),'Wrong case');
UPDATE case_fee SET agreed_amount=NULL,total_received=NULL WHERE case_id=id(31);
SELECT ensure((SELECT count(agreed_amount)=0 AND sum(agreed_amount) IS NULL FROM case_fee));
INSERT INTO fee_change VALUES(id(31),3,'agreement',NULL,NULL,100,0,id(1),now(),NULL);
UPDATE case_fee SET agreed_amount=100,total_received=0 WHERE case_id=id(31);
SELECT ensure((SELECT max(change_no)=3 AND count(*)=3 FROM fee_change WHERE case_id=id(31)))
$test$);

SELECT lab.probe('F02 blank reason', '23514', $test$
INSERT INTO fee_change VALUES(id(31),2,'revision',150000,50000,160000,50000,id(1),now(),E' 	')
$test$);

SELECT lab.probe('F02 half-null prior history', '23514', $test$
INSERT INTO fee_change VALUES(id(31),2,'receipt',150000,NULL,150000,50001,id(1),now(),NULL)
$test$);

SELECT lab.probe('GAP F02 history previous differs from current', 'REJECT', $test$
INSERT INTO fee_change VALUES(id(31),2,'receipt',150000,0,150000,50001,id(1),now(),NULL)
$test$);

SELECT lab.probe('A01 human requires actor', '23514', $test$
UPDATE audit_event SET actor_account_id=NULL WHERE audit_event_id=id(81)
$test$);

SELECT lab.probe('A01 self correction', '23514', $test$
UPDATE audit_event SET corrects_event_id=audit_event_id WHERE audit_event_id=id(81)
$test$);

SELECT lab.probe('GAP A01 future target and correction cycle', 'REJECT', $test$
UPDATE audit_event SET corrects_event_id=id(83) WHERE audit_event_id=id(81)
$test$);

SELECT lab.probe('A01 JSON array not object', '23514', $test$
UPDATE audit_event SET change_detail='[]'
$test$);

SELECT lab.probe('GAP A01 unrestricted history writer edits note or audit', 'REJECT', $test$
UPDATE audit_event SET action='rewritten' WHERE audit_event_id=id(81)
$test$);

SELECT lab.probe('N01 zero sources', '23514', $test$
UPDATE portal_notification SET requirement_id=NULL WHERE notification_id=id(91)
$test$);

SELECT lab.probe('N01 two sources', '23514', $test$
UPDATE portal_notification SET task_id=id(71) WHERE notification_id=id(91)
$test$);

SELECT lab.probe('N01 wrong kind', '23514', $test$
UPDATE portal_notification SET alert_kind='task' WHERE notification_id=id(91)
$test$);

SELECT lab.probe('N01 orphan review number', '23503', $test$
UPDATE portal_notification SET review_no=1 WHERE notification_id=id(91)
$test$);

SELECT lab.probe('N01 missing review half', '23503', $test$
UPDATE portal_notification SET requirement_id=NULL,submission_id=id(56),alert_kind='review_replacement' WHERE notification_id=id(91)
$test$);

SELECT lab.probe('N01 orphan revision number', '23503', $test$
UPDATE portal_notification SET revision_no=1 WHERE notification_id=id(91)
$test$);

SELECT lab.probe('N01 orphan appointment number', '23503', $test$
UPDATE portal_notification SET change_no=1 WHERE notification_id=id(91)
$test$);

SELECT lab.probe('GAP N01 wrong case requirement', '23514', $test$
UPDATE portal_notification SET case_id=id(32) WHERE notification_id=id(91)
$test$);

SELECT lab.probe('GAP N01 wrong case review', '23514', $test$
UPDATE portal_notification SET case_id=id(32) WHERE notification_id=id(92)
$test$);

SELECT lab.probe('GAP N01 wrong case progress', '23514', $test$
UPDATE portal_notification SET case_id=id(32) WHERE notification_id=id(93)
$test$);

SELECT lab.probe('GAP N01 wrong case task', '23514', $test$
UPDATE portal_notification SET case_id=id(32) WHERE notification_id=id(94)
$test$);

SELECT lab.probe('GAP N01 wrong case appointment', '23514', $test$
UPDATE portal_notification SET case_id=id(32) WHERE notification_id=id(95)
$test$);

SELECT lab.probe('GAP N01 wrong recipient', 'REJECT', $test$
UPDATE portal_notification SET recipient_account_id=id(4) WHERE notification_id=id(91)
$test$);

SELECT lab.probe('N01 uniqueness is scoped per recipient', 'ACCEPT', $test$
INSERT INTO portal_notification(notification_id,recipient_account_id,case_id,requirement_id,alert_kind,event_key,visible_from)
VALUES (id(96),id(4),id(31),id(52),'requirement','req:52',now())
$test$);

SELECT lab.probe('N03 two attempts same alert', 'ACCEPT', $test$
SELECT ensure((SELECT count(*)=2 AND count(DISTINCT notification_id)=1 FROM email_delivery_attempt))
$test$);

SELECT lab.probe('N03 finish before start', '23514', $test$
UPDATE email_delivery_attempt SET finished_at=started_at-interval '1 second' WHERE attempt_no=2
$test$);

SELECT lab.probe('N03 success with failure code', '23514', $test$
UPDATE email_delivery_attempt SET safe_failure_code='error' WHERE attempt_no=2
$test$);

SELECT lab.probe('N03 pending but finished', '23514', $test$
UPDATE email_delivery_attempt SET outcome='pending' WHERE attempt_no=2
$test$);

SELECT lab.probe('N03 retry before failure', '23514', $test$
UPDATE email_delivery_attempt SET retry_after=started_at-interval '1 minute' WHERE attempt_no=1
$test$);

SELECT lab.probe('X08 rollback P01 stage', '23505', $test$
UPDATE consultancy_case SET current_stage_id=id(23) WHERE case_id=id(31); INSERT INTO case_stage_change VALUES(id(31),1,NULL,id(23),id(1),now())
$test$);

SELECT lab.probe('X08 state after P01 stage', 'ACCEPT', $test$
SELECT ensure((SELECT current_stage_id=id(22) FROM consultancy_case WHERE case_id=id(31)))
$test$);

SELECT lab.probe('X08 rollback F02 fee', '23505', $test$
UPDATE case_fee SET total_received=51000 WHERE case_id=id(31); INSERT INTO fee_change SELECT * FROM fee_change
$test$);

SELECT lab.probe('X08 state after F02 fee', 'ACCEPT', $test$
SELECT ensure((SELECT total_received=50000 FROM case_fee WHERE case_id=id(31)))
$test$);

SELECT lab.probe('X08 rollback D02/N01 receipt and alert', '23505', $test$
INSERT INTO document_submission SELECT id(57),requirement_id,3,uploaded_by_account_id,now(),original_filename,'unique-third-key',size_bytes,content_type,NULL,NULL,NULL FROM document_submission WHERE submission_id=id(56); INSERT INTO portal_notification SELECT * FROM portal_notification LIMIT 1
$test$);

SELECT lab.probe('X08 state after D02/N01 receipt and alert', 'ACCEPT', $test$
SELECT ensure(NOT EXISTS(SELECT FROM document_submission WHERE version_no=3))
$test$);
