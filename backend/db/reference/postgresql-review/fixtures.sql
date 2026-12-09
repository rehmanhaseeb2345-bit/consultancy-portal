-- Synthetic shared fixtures for the review suite, after candidate.sql.
BEGIN;
CREATE SCHEMA lab;
CREATE FUNCTION lab.id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE STRICT
AS $$ SELECT lpad(to_hex(n),32,'0')::uuid $$;
SET LOCAL search_path = portal_review, lab, pg_catalog;
SET LOCAL TIME ZONE 'UTC';
INSERT INTO account(account_id,auth_subject,display_name,role,access_state,activated_at,created_at) VALUES
(id(1),'issuer-owner','Owner One','owner','enabled','2026-01-01','2026-01-01'),
(id(2),'issuer-worker','Worker Two','employee','enabled','2026-01-01','2026-01-01'),
(id(3),'issuer-client',NULL,'client','enabled','2026-01-01','2026-01-01'),
(id(4),'issuer-invitee',NULL,'client','enabled',NULL,'2026-01-01');
INSERT INTO client(client_id,client_reference,account_id,full_name,contact_phone,registered_by_account_id) VALUES
(id(11),'0001',id(3),'نمونہ','03000000000',id(1)),(id(12),'0002',NULL,'Example B','03000000000',id(2));
INSERT INTO account_invitation VALUES (id(5),id(4),id(1),'2026-01-01','2026-01-05',NULL,NULL);
INSERT INTO destination_country VALUES (id(20),'Example destination',NULL);
INSERT INTO visa_type VALUES (id(21),'Example route',NULL);
INSERT INTO case_stage VALUES (id(22),'Intake','active',1,NULL),(id(23),'Done','closed',2,NULL);
INSERT INTO consultancy_case VALUES
(id(31),NULL,id(11),id(20),id(21),id(22),id(1),'2026-01-01','CASE-001'),
(id(32),NULL,id(12),id(20),id(21),id(22),id(2),'2026-01-01','CASE-002'),
(id(33),id(31),id(11),id(20),id(21),id(22),id(1),'2026-01-02','CASE-003');
INSERT INTO case_applicant(applicant_id,case_id,full_name,main_client_id) VALUES
(id(41),id(31),'Main A',id(11)),(id(42),id(31),'Family A',NULL),
(id(43),id(32),'Main B',id(12)),(id(44),id(33),NULL,NULL);
INSERT INTO applicant_access_authorisation VALUES (id(45),id(42),id(11),'2026-01-01',NULL);
INSERT INTO assignment_change VALUES (id(31),1,id(1),id(1),'2026-01-01'),(id(32),1,id(2),id(2),'2026-01-01');
INSERT INTO checklist_template VALUES (id(50),'Sample checklist',NULL);
INSERT INTO checklist_template_item VALUES (id(51),id(50),1,'Sample request','Sample instruction',NULL);
INSERT INTO evidence_requirement(requirement_id,source_template_item_id,case_id,applicant_id,created_by_account_id,label,instructions,client_visible)
SELECT id(52),template_item_id,id(31),id(42),id(1),label,instructions,true FROM checklist_template_item;
INSERT INTO evidence_requirement(requirement_id,case_id,created_by_account_id,label,client_visible) VALUES
(id(53),id(32),id(2),'Case B request',true),(id(54),id(31),id(1),'Case-wide request',false);
INSERT INTO document_submission(submission_id,requirement_id,version_no,uploaded_by_account_id,received_at,original_filename,storage_key,size_bytes,content_type) VALUES
(id(55),id(52),1,id(3),'2026-01-01','example.pdf','synthetic/key1',42,'application/pdf'),
(id(56),id(52),2,id(1),'2026-01-02','example-v2.pdf','synthetic/key2',52,'application/pdf');
INSERT INTO submission_review VALUES (id(55),1,id(1),'2026-01-01','accepted',NULL),
(id(56),1,id(1),'2026-01-02','replacement_requested','Please upload a clearer sample');
INSERT INTO case_stage_change VALUES (id(31),1,NULL,id(22),id(1),'2026-01-01'),(id(32),1,NULL,id(22),id(2),'2026-01-01'),(id(33),1,NULL,id(22),id(1),'2026-01-02');
INSERT INTO private_case_note(note_id,case_id,author_account_id,note_text) VALUES (id(60),id(31),id(1),'Internal synthetic note');
INSERT INTO published_progress_update VALUES (id(61),id(31),1);
INSERT INTO progress_update_revision VALUES (id(61),1,'publish',id(22),'Public sample',id(1),'2026-01-01');
INSERT INTO case_task(task_id,case_id,responsible_staff_account_id,created_by_account_id,responsible_party,title,client_visible,completion_rule) VALUES
(id(71),id(31),id(1),id(1),'staff','Verify sample',true,'manual');
INSERT INTO appointment VALUES (id(72),id(31),id(42)),(id(73),id(32),NULL);
INSERT INTO appointment_change VALUES (id(72),1,'Meeting',NULL,'2026-02-01 12:00+05','Asia/Karachi','scheduled',true,id(1),'2026-01-01'),
(id(73),1,'Case B meeting',NULL,'2026-02-01 12:00+05','Asia/Karachi','scheduled',false,id(2),'2026-01-01');
INSERT INTO case_fee VALUES (id(31),150000,50000);
INSERT INTO fee_change VALUES (id(31),1,'agreement',NULL,NULL,150000,50000,id(1),'2026-01-01',NULL);
INSERT INTO audit_event VALUES (id(81),id(1),id(31),NULL,'human','recorded','case','CASE-001','2026-01-01','{"field":"status"}'),
(id(82),NULL,NULL,NULL,'system','job_completed','job','synthetic-run','2026-01-02',NULL),
(id(83),id(1),id(31),id(81),'human','corrected','case','CASE-001','2026-01-03',NULL);
INSERT INTO portal_notification(notification_id,recipient_account_id,case_id,requirement_id,submission_id,review_no,update_id,revision_no,task_id,appointment_id,change_no,alert_kind,event_key,created_at,visible_from) VALUES
(id(91),id(3),id(31),id(52),NULL,NULL,NULL,NULL,NULL,NULL,NULL,'requirement','req:52','2026-01-01','2026-01-01'),
(id(92),id(3),id(31),NULL,id(56),1,NULL,NULL,NULL,NULL,NULL,'review_replacement','rev:56:1','2026-01-02','2026-01-02'),
(id(93),id(3),id(31),NULL,NULL,NULL,id(61),1,NULL,NULL,NULL,'progress','pub:61:1','2026-01-01','2026-01-01'),
(id(94),id(3),id(31),NULL,NULL,NULL,NULL,NULL,id(71),NULL,NULL,'task','task:71','2026-01-01','2026-01-01'),
(id(95),id(3),id(31),NULL,NULL,NULL,NULL,NULL,NULL,id(72),1,'appointment','appt:72:1','2026-01-01','2026-01-01');
INSERT INTO email_delivery_attempt VALUES (id(91),1,'2026-01-01','2026-01-01','failed','temporary_failure','2026-01-02'),
(id(91),2,'2026-01-02','2026-01-02','succeeded',NULL,NULL);
COMMIT;
