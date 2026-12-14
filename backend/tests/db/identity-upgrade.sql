-- Loaded at the 0001 checkpoint, after the original regression suite.
INSERT INTO portal.account (account_id,auth_subject,display_name,role,access_state,activated_at,created_at) VALUES
    (lab.id(1),'owner-one','Owner','owner','enabled','2026-01-02','2026-01-01'),
    (lab.id(2),'registrar-one','Registrar One','employee','enabled','2026-01-02','2026-01-01'),
    (lab.id(3),'registrar-two','Registrar Two','employee','enabled','2026-01-02','2026-01-01'),
    (lab.id(4),'legacy-client',NULL,'client','enabled',NULL,'2026-01-01'),
    (lab.id(5),'active-client',NULL,'client','enabled','2026-01-02','2026-01-01');

INSERT INTO portal.client (client_id,client_reference,account_id,full_name,contact_phone,registered_by_account_id)
VALUES (lab.id(11),'fixture-11',lab.id(4),'Pending Client','+100',lab.id(2)),
       (lab.id(12),'fixture-12',NULL,'Offline Client','+100',lab.id(2)),
       (lab.id(13),'fixture-13',lab.id(5),'Active Client','+101',lab.id(3)),
       (lab.id(14),'fixture-14',NULL,'Other Offline Client','+101',lab.id(3));

INSERT INTO portal.account_invitation
    (invitation_id,invitee_account_id,issued_by_account_id,issued_at,expires_at,redeemed_at,revoked_at)
VALUES (lab.id(21),lab.id(4),lab.id(2),'2026-01-01','2026-01-03',NULL,NULL),
       (lab.id(22),lab.id(4),lab.id(2),'2026-01-02','2026-01-04',NULL,NULL),
       (lab.id(23),lab.id(5),lab.id(3),'2026-01-01','2026-01-03','2026-01-02',NULL),
       (lab.id(24),lab.id(4),lab.id(2),'2026-01-01','2026-01-03',NULL,'2026-01-02');

INSERT INTO portal.audit_event
    (audit_event_id,actor_account_id,actor_kind,action,target_kind,target_key,occurred_at)
VALUES (lab.id(31),lab.id(2),'human','fixture.recorded','client','fixture-11','2026-01-01');
