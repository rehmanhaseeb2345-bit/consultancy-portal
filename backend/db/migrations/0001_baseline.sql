-- Consultancy portal baseline. Transaction managed by Knex.
CREATE SCHEMA portal;
SET LOCAL search_path = portal, pg_catalog;

CREATE TABLE account (
    account_id uuid NOT NULL DEFAULT gen_random_uuid(),
    auth_subject text NOT NULL,
    display_name text,
    role text NOT NULL,
    access_state text NOT NULL,
    activated_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_account PRIMARY KEY (account_id),
    CONSTRAINT uq_account_1 UNIQUE (auth_subject),
    CONSTRAINT ck_account_role_values CHECK (role IN ('owner', 'employee', 'client')),
    CONSTRAINT ck_account_access_state_values CHECK (access_state IN ('enabled', 'disabled')),
    CONSTRAINT ck_account_staff_name CHECK ((role IN ('owner','employee')) = (display_name IS NOT NULL)),
    CONSTRAINT ck_account_activation_time CHECK (activated_at >= created_at),
    CONSTRAINT ck_account_auth_subject_nonblank CHECK (auth_subject ~ '[^[:space:]]'),
    CONSTRAINT ck_account_display_name_nonblank CHECK (display_name ~ '[^[:space:]]'),
    CONSTRAINT ck_account_role_nonblank CHECK (role ~ '[^[:space:]]'),
    CONSTRAINT ck_account_access_state_nonblank CHECK (access_state ~ '[^[:space:]]')
);

CREATE TABLE client (
    client_id uuid NOT NULL DEFAULT gen_random_uuid(),
    client_reference text NOT NULL,
    account_id uuid,
    full_name text NOT NULL,
    contact_phone text NOT NULL,
    contact_email text,
    preferred_language text,
    registered_by_account_id uuid NOT NULL,
    registered_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_client PRIMARY KEY (client_id),
    CONSTRAINT uq_client_1 UNIQUE (client_reference),
    CONSTRAINT uq_client_2 UNIQUE (account_id),
    CONSTRAINT ck_client_client_reference_nonblank CHECK (client_reference ~ '[^[:space:]]'),
    CONSTRAINT ck_client_full_name_nonblank CHECK (full_name ~ '[^[:space:]]'),
    CONSTRAINT ck_client_contact_phone_nonblank CHECK (contact_phone ~ '[^[:space:]]'),
    CONSTRAINT ck_client_contact_email_nonblank CHECK (contact_email ~ '[^[:space:]]'),
    CONSTRAINT ck_client_preferred_language_nonblank CHECK (preferred_language ~ '[^[:space:]]')
);

CREATE TABLE account_invitation (
    invitation_id uuid NOT NULL DEFAULT gen_random_uuid(),
    invitee_account_id uuid NOT NULL,
    issued_by_account_id uuid NOT NULL,
    issued_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    redeemed_at timestamptz,
    revoked_at timestamptz,
    CONSTRAINT pk_account_invitation PRIMARY KEY (invitation_id),
    CONSTRAINT ck_account_invitation_expiry CHECK (expires_at > issued_at),
    CONSTRAINT ck_account_invitation_redemption CHECK (redeemed_at >= issued_at AND redeemed_at < expires_at),
    CONSTRAINT ck_account_invitation_revocation CHECK (revoked_at >= issued_at),
    CONSTRAINT ck_account_invitation_one_end CHECK (num_nonnulls(redeemed_at, revoked_at) <= 1)
);

CREATE TABLE destination_country (
    country_id uuid NOT NULL DEFAULT gen_random_uuid(),
    country_name text NOT NULL,
    retired_at timestamptz,
    CONSTRAINT pk_destination_country PRIMARY KEY (country_id),
    CONSTRAINT uq_destination_country_1 UNIQUE (country_name),
    CONSTRAINT ck_destination_country_country_name_nonblank CHECK (country_name ~ '[^[:space:]]')
);

CREATE TABLE visa_type (
    visa_type_id uuid NOT NULL DEFAULT gen_random_uuid(),
    visa_type_name text NOT NULL,
    retired_at timestamptz,
    CONSTRAINT pk_visa_type PRIMARY KEY (visa_type_id),
    CONSTRAINT uq_visa_type_1 UNIQUE (visa_type_name),
    CONSTRAINT ck_visa_type_visa_type_name_nonblank CHECK (visa_type_name ~ '[^[:space:]]')
);

CREATE TABLE consultancy_case (
    case_id uuid NOT NULL DEFAULT gen_random_uuid(),
    prior_case_id uuid,
    main_client_id uuid NOT NULL,
    country_id uuid NOT NULL,
    visa_type_id uuid NOT NULL,
    current_stage_id uuid NOT NULL,
    created_by_account_id uuid NOT NULL,
    opened_at timestamptz NOT NULL,
    case_reference text NOT NULL,
    CONSTRAINT pk_consultancy_case PRIMARY KEY (case_id),
    CONSTRAINT uq_consultancy_case_1 UNIQUE (case_id, main_client_id),
    CONSTRAINT uq_consultancy_case_2 UNIQUE (case_reference),
    CONSTRAINT ck_consultancy_case_prior_distinct CHECK (prior_case_id <> case_id),
    CONSTRAINT ck_consultancy_case_case_reference_nonblank CHECK (case_reference ~ '[^[:space:]]')
);

CREATE TABLE case_applicant (
    applicant_id uuid NOT NULL DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL,
    full_name text,
    main_client_id uuid,
    relationship_to_main_client text,
    submitted_on date,
    official_outcome text,
    decision_on date,
    removed_at timestamptz,
    CONSTRAINT pk_case_applicant PRIMARY KEY (applicant_id),
    CONSTRAINT uq_case_applicant_1 UNIQUE (case_id, applicant_id),
    CONSTRAINT uq_case_applicant_2 UNIQUE (case_id, main_client_id),
    CONSTRAINT ck_case_applicant_official_outcome_values CHECK (official_outcome IN ('approved', 'refused', 'withdrawn')),
    CONSTRAINT ck_case_applicant_active_link CHECK (removed_at IS NULL OR main_client_id IS NULL),
    CONSTRAINT ck_case_applicant_full_name_nonblank CHECK (full_name ~ '[^[:space:]]'),
    CONSTRAINT ck_case_applicant_relationship_to_main_client_nonblank CHECK (relationship_to_main_client ~ '[^[:space:]]'),
    CONSTRAINT ck_case_applicant_official_outcome_nonblank CHECK (official_outcome ~ '[^[:space:]]')
);

CREATE TABLE applicant_access_authorisation (
    authorisation_id uuid NOT NULL DEFAULT gen_random_uuid(),
    applicant_id uuid NOT NULL,
    grantee_client_id uuid NOT NULL,
    granted_at timestamptz NOT NULL,
    revoked_at timestamptz,
    CONSTRAINT pk_applicant_access_authorisation PRIMARY KEY (authorisation_id),
    CONSTRAINT ck_applicant_access_authorisation_grant_order CHECK (revoked_at >= granted_at)
);

CREATE TABLE assignment_change (
    case_id uuid NOT NULL,
    change_no integer NOT NULL,
    assignee_account_id uuid,
    changed_by_account_id uuid NOT NULL,
    changed_at timestamptz NOT NULL,
    CONSTRAINT pk_assignment_change PRIMARY KEY (case_id, change_no),
    CONSTRAINT ck_assignment_change_change_no_positive CHECK (change_no > 0)
);

CREATE TABLE checklist_template (
    template_id uuid NOT NULL DEFAULT gen_random_uuid(),
    template_name text NOT NULL,
    retired_at timestamptz,
    CONSTRAINT pk_checklist_template PRIMARY KEY (template_id),
    CONSTRAINT ck_checklist_template_template_name_nonblank CHECK (template_name ~ '[^[:space:]]')
);

CREATE TABLE checklist_template_item (
    template_item_id uuid NOT NULL DEFAULT gen_random_uuid(),
    template_id uuid NOT NULL,
    display_order integer NOT NULL,
    label text NOT NULL,
    instructions text,
    retired_at timestamptz,
    CONSTRAINT pk_checklist_template_item PRIMARY KEY (template_item_id),
    CONSTRAINT ck_checklist_template_item_display_order_positive CHECK (display_order > 0),
    CONSTRAINT ck_checklist_template_item_label_nonblank CHECK (label ~ '[^[:space:]]'),
    CONSTRAINT ck_checklist_template_item_instructions_nonblank CHECK (instructions ~ '[^[:space:]]')
);

CREATE TABLE evidence_requirement (
    requirement_id uuid NOT NULL DEFAULT gen_random_uuid(),
    source_template_item_id uuid,
    case_id uuid NOT NULL,
    applicant_id uuid,
    created_by_account_id uuid NOT NULL,
    label text NOT NULL,
    instructions text,
    client_visible boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    retired_at timestamptz,
    CONSTRAINT pk_evidence_requirement PRIMARY KEY (requirement_id),
    CONSTRAINT uq_evidence_requirement_1 UNIQUE (case_id, requirement_id),
    CONSTRAINT ck_evidence_requirement_label_nonblank CHECK (label ~ '[^[:space:]]'),
    CONSTRAINT ck_evidence_requirement_instructions_nonblank CHECK (instructions ~ '[^[:space:]]')
);

CREATE TABLE document_submission (
    submission_id uuid NOT NULL DEFAULT gen_random_uuid(),
    requirement_id uuid NOT NULL,
    version_no integer NOT NULL,
    uploaded_by_account_id uuid NOT NULL,
    received_at timestamptz NOT NULL,
    original_filename text NOT NULL,
    storage_key text,
    size_bytes bigint NOT NULL,
    content_type text NOT NULL,
    invalidated_at timestamptz,
    invalidation_reason text,
    purged_at timestamptz,
    CONSTRAINT pk_document_submission PRIMARY KEY (submission_id),
    CONSTRAINT uq_document_submission_1 UNIQUE (storage_key),
    CONSTRAINT uq_document_submission_2 UNIQUE (requirement_id, version_no),
    CONSTRAINT ck_document_submission_key_lifetime CHECK ((purged_at IS NULL) = (storage_key IS NOT NULL)),
    CONSTRAINT ck_document_submission_invalidation_reason_link CHECK ((invalidated_at IS NULL) = (invalidation_reason IS NULL)),
    CONSTRAINT ck_document_submission_invalidation_time CHECK (invalidated_at >= received_at),
    CONSTRAINT ck_document_submission_purge_time CHECK (purged_at >= received_at),
    CONSTRAINT ck_document_submission_size CHECK (size_bytes >= 0),
    CONSTRAINT ck_document_submission_version_no_positive CHECK (version_no > 0),
    CONSTRAINT ck_document_submission_original_filename_nonblank CHECK (original_filename ~ '[^[:space:]]'),
    CONSTRAINT ck_document_submission_storage_key_nonblank CHECK (storage_key ~ '[^[:space:]]'),
    CONSTRAINT ck_document_submission_content_type_nonblank CHECK (content_type ~ '[^[:space:]]'),
    CONSTRAINT ck_document_submission_invalidation_reason_nonblank CHECK (invalidation_reason ~ '[^[:space:]]')
);

CREATE TABLE submission_review (
    submission_id uuid NOT NULL,
    review_no integer NOT NULL,
    reviewer_account_id uuid NOT NULL,
    reviewed_at timestamptz NOT NULL,
    decision text NOT NULL,
    feedback text,
    CONSTRAINT pk_submission_review PRIMARY KEY (submission_id, review_no),
    CONSTRAINT ck_submission_review_decision_values CHECK (decision IN ('accepted', 'replacement_requested')),
    CONSTRAINT ck_submission_review_replacement_feedback CHECK (decision <> 'replacement_requested' OR feedback IS NOT NULL),
    CONSTRAINT ck_submission_review_review_no_positive CHECK (review_no > 0),
    CONSTRAINT ck_submission_review_decision_nonblank CHECK (decision ~ '[^[:space:]]'),
    CONSTRAINT ck_submission_review_feedback_nonblank CHECK (feedback ~ '[^[:space:]]')
);

CREATE TABLE case_stage (
    stage_id uuid NOT NULL DEFAULT gen_random_uuid(),
    stage_name text NOT NULL,
    stage_category text NOT NULL,
    display_order integer NOT NULL,
    retired_at timestamptz,
    CONSTRAINT pk_case_stage PRIMARY KEY (stage_id),
    CONSTRAINT uq_case_stage_1 UNIQUE (stage_name),
    CONSTRAINT ck_case_stage_stage_name_nonblank CHECK (stage_name ~ '[^[:space:]]'),
    CONSTRAINT ck_case_stage_stage_category_nonblank CHECK (stage_category ~ '[^[:space:]]'),
    CONSTRAINT ck_case_stage_display_order_positive CHECK (display_order > 0)
);

CREATE TABLE case_stage_change (
    case_id uuid NOT NULL,
    change_no integer NOT NULL,
    previous_stage_id uuid,
    new_stage_id uuid NOT NULL,
    changed_by_account_id uuid NOT NULL,
    changed_at timestamptz NOT NULL,
    CONSTRAINT pk_case_stage_change PRIMARY KEY (case_id, change_no),
    CONSTRAINT ck_case_stage_change_opening CHECK ((change_no = 1) = (previous_stage_id IS NULL)),
    CONSTRAINT ck_case_stage_change_stage_move CHECK (previous_stage_id IS DISTINCT FROM new_stage_id),
    CONSTRAINT ck_case_stage_change_change_no_positive CHECK (change_no > 0)
);

CREATE TABLE private_case_note (
    note_id uuid NOT NULL DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL,
    author_account_id uuid NOT NULL,
    note_text text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_private_case_note PRIMARY KEY (note_id),
    CONSTRAINT ck_private_case_note_note_text_nonblank CHECK (note_text ~ '[^[:space:]]')
);

CREATE TABLE published_progress_update (
    update_id uuid NOT NULL DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL,
    publication_no integer NOT NULL,
    CONSTRAINT pk_published_progress_update PRIMARY KEY (update_id),
    CONSTRAINT uq_published_progress_update_1 UNIQUE (case_id, publication_no),
    CONSTRAINT ck_published_progress_update_publication_no_positive CHECK (publication_no > 0)
);

CREATE TABLE progress_update_revision (
    update_id uuid NOT NULL,
    revision_no integer NOT NULL,
    action text NOT NULL,
    published_stage_id uuid,
    client_message text,
    actor_account_id uuid NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_progress_update_revision PRIMARY KEY (update_id, revision_no),
    CONSTRAINT ck_progress_update_revision_action_values CHECK (action IN ('publish', 'correct', 'withdraw')),
    CONSTRAINT ck_progress_update_revision_opening CHECK ((revision_no = 1) = (action = 'publish')),
    CONSTRAINT ck_progress_update_revision_content CHECK (action = 'withdraw' OR num_nonnulls(published_stage_id,client_message) >= 1),
    CONSTRAINT ck_progress_update_revision_revision_no_positive CHECK (revision_no > 0),
    CONSTRAINT ck_progress_update_revision_action_nonblank CHECK (action ~ '[^[:space:]]'),
    CONSTRAINT ck_progress_update_revision_client_message_nonblank CHECK (client_message ~ '[^[:space:]]')
);

CREATE TABLE case_task (
    task_id uuid NOT NULL DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL,
    requirement_id uuid,
    applicant_id uuid,
    responsible_staff_account_id uuid,
    created_by_account_id uuid NOT NULL,
    responsible_party text NOT NULL,
    title text NOT NULL,
    instructions text,
    client_visible boolean NOT NULL DEFAULT false,
    due_on date,
    due_at timestamptz,
    due_time_zone text,
    completion_rule text NOT NULL,
    completed_at timestamptz,
    cancelled_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT pk_case_task PRIMARY KEY (task_id),
    CONSTRAINT ck_case_task_responsible_party_values CHECK (responsible_party IN ('staff', 'client')),
    CONSTRAINT ck_case_task_exclusive_scope CHECK (num_nonnulls(requirement_id,applicant_id) <= 1),
    CONSTRAINT ck_case_task_staff_assignment CHECK (responsible_party = 'staff' OR responsible_staff_account_id IS NULL),
    CONSTRAINT ck_case_task_deadline CHECK (num_nonnulls(due_on,due_at) <= 1),
    CONSTRAINT ck_case_task_deadline_zone CHECK ((due_at IS NULL) = (due_time_zone IS NULL)),
    CONSTRAINT ck_case_task_one_end CHECK (num_nonnulls(completed_at,cancelled_at) <= 1),
    CONSTRAINT ck_case_task_completion_time CHECK (completed_at >= created_at),
    CONSTRAINT ck_case_task_cancellation_time CHECK (cancelled_at >= created_at),
    CONSTRAINT ck_case_task_responsible_party_nonblank CHECK (responsible_party ~ '[^[:space:]]'),
    CONSTRAINT ck_case_task_title_nonblank CHECK (title ~ '[^[:space:]]'),
    CONSTRAINT ck_case_task_instructions_nonblank CHECK (instructions ~ '[^[:space:]]'),
    CONSTRAINT ck_case_task_due_time_zone_nonblank CHECK (due_time_zone ~ '[^[:space:]]'),
    CONSTRAINT ck_case_task_completion_rule_nonblank CHECK (completion_rule ~ '[^[:space:]]')
);

CREATE TABLE appointment (
    appointment_id uuid NOT NULL DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL,
    applicant_id uuid,
    CONSTRAINT pk_appointment PRIMARY KEY (appointment_id)
);

CREATE TABLE appointment_change (
    appointment_id uuid NOT NULL,
    change_no integer NOT NULL,
    title text NOT NULL,
    instructions text,
    scheduled_for timestamptz NOT NULL,
    time_zone text NOT NULL,
    status text NOT NULL,
    client_visible boolean NOT NULL DEFAULT false,
    changed_by_account_id uuid NOT NULL,
    changed_at timestamptz NOT NULL,
    CONSTRAINT pk_appointment_change PRIMARY KEY (appointment_id, change_no),
    CONSTRAINT ck_appointment_change_change_no_positive CHECK (change_no > 0),
    CONSTRAINT ck_appointment_change_title_nonblank CHECK (title ~ '[^[:space:]]'),
    CONSTRAINT ck_appointment_change_instructions_nonblank CHECK (instructions ~ '[^[:space:]]'),
    CONSTRAINT ck_appointment_change_time_zone_nonblank CHECK (time_zone ~ '[^[:space:]]'),
    CONSTRAINT ck_appointment_change_status_nonblank CHECK (status ~ '[^[:space:]]')
);

CREATE TABLE case_fee (
    case_id uuid NOT NULL,
    agreed_amount numeric,
    total_received numeric,
    CONSTRAINT pk_case_fee PRIMARY KEY (case_id),
    CONSTRAINT ck_case_fee_pair CHECK ((agreed_amount IS NULL) = (total_received IS NULL) AND total_received BETWEEN 0 AND agreed_amount AND agreed_amount <= 9999999999.99 AND agreed_amount = trunc(agreed_amount,2) AND total_received = trunc(total_received,2))
);

CREATE TABLE fee_change (
    case_id uuid NOT NULL,
    change_no integer NOT NULL,
    change_kind text NOT NULL,
    previous_agreed_amount numeric,
    previous_total_received numeric,
    new_agreed_amount numeric,
    new_total_received numeric,
    changed_by_account_id uuid NOT NULL,
    changed_at timestamptz NOT NULL,
    reason text,
    CONSTRAINT pk_fee_change PRIMARY KEY (case_id, change_no),
    CONSTRAINT ck_fee_change_previous_pair CHECK ((previous_agreed_amount IS NULL) = (previous_total_received IS NULL) AND previous_total_received BETWEEN 0 AND previous_agreed_amount AND previous_agreed_amount <= 9999999999.99 AND previous_agreed_amount = trunc(previous_agreed_amount,2) AND previous_total_received = trunc(previous_total_received,2)),
    CONSTRAINT ck_fee_change_new_pair CHECK ((new_agreed_amount IS NULL) = (new_total_received IS NULL) AND new_total_received BETWEEN 0 AND new_agreed_amount AND new_agreed_amount <= 9999999999.99 AND new_agreed_amount = trunc(new_agreed_amount,2) AND new_total_received = trunc(new_total_received,2)),
    CONSTRAINT ck_fee_change_change_kind_values CHECK (change_kind IN ('agreement', 'receipt', 'revision', 'correction', 'entered_in_error')),
    CONSTRAINT ck_fee_change_reason_required CHECK (change_kind NOT IN ('revision','correction','entered_in_error') OR reason IS NOT NULL),
    CONSTRAINT ck_fee_change_clear_fee CHECK ((change_kind = 'entered_in_error') = (new_agreed_amount IS NULL)),
    CONSTRAINT ck_fee_change_prior_fee CHECK ((change_kind = 'agreement') = (previous_agreed_amount IS NULL)),
    CONSTRAINT ck_fee_change_change_no_positive CHECK (change_no > 0),
    CONSTRAINT ck_fee_change_change_kind_nonblank CHECK (change_kind ~ '[^[:space:]]'),
    CONSTRAINT ck_fee_change_reason_nonblank CHECK (reason ~ '[^[:space:]]')
);

CREATE TABLE audit_event (
    audit_event_id uuid NOT NULL DEFAULT gen_random_uuid(),
    actor_account_id uuid,
    case_id uuid,
    corrects_event_id uuid,
    actor_kind text NOT NULL,
    action text NOT NULL,
    target_kind text NOT NULL,
    target_key text NOT NULL,
    occurred_at timestamptz NOT NULL,
    change_detail jsonb,
    CONSTRAINT pk_audit_event PRIMARY KEY (audit_event_id),
    CONSTRAINT ck_audit_event_actor_kind_values CHECK (actor_kind IN ('human', 'system')),
    CONSTRAINT ck_audit_event_human_actor CHECK ((actor_kind = 'human') = (actor_account_id IS NOT NULL)),
    CONSTRAINT ck_audit_event_different_event CHECK (corrects_event_id <> audit_event_id),
    CONSTRAINT ck_audit_event_object_detail CHECK (jsonb_typeof(change_detail) = 'object'),
    CONSTRAINT ck_audit_event_actor_kind_nonblank CHECK (actor_kind ~ '[^[:space:]]'),
    CONSTRAINT ck_audit_event_action_nonblank CHECK (action ~ '[^[:space:]]'),
    CONSTRAINT ck_audit_event_target_kind_nonblank CHECK (target_kind ~ '[^[:space:]]'),
    CONSTRAINT ck_audit_event_target_key_nonblank CHECK (target_key ~ '[^[:space:]]')
);

CREATE TABLE portal_notification (
    notification_id uuid NOT NULL DEFAULT gen_random_uuid(),
    recipient_account_id uuid NOT NULL,
    case_id uuid NOT NULL,
    requirement_id uuid,
    submission_id uuid,
    review_no integer,
    update_id uuid,
    revision_no integer,
    task_id uuid,
    appointment_id uuid,
    change_no integer,
    alert_kind text NOT NULL,
    event_key text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    visible_from timestamptz NOT NULL,
    read_at timestamptz,
    suppressed_at timestamptz,
    CONSTRAINT pk_portal_notification PRIMARY KEY (notification_id),
    CONSTRAINT uq_portal_notification_1 UNIQUE (recipient_account_id, event_key),
    CONSTRAINT ck_portal_notification_alert_kind_values CHECK (alert_kind IN ('requirement', 'review_replacement', 'progress', 'task', 'appointment', 'appointment_reminder')),
    CONSTRAINT ck_portal_notification_one_source CHECK (num_nonnulls(requirement_id,submission_id,update_id,task_id,appointment_id) = 1),
    CONSTRAINT ck_portal_notification_kind_source CHECK (CASE alert_kind
        WHEN 'requirement' THEN requirement_id IS NOT NULL
        WHEN 'review_replacement' THEN submission_id IS NOT NULL
        WHEN 'progress' THEN update_id IS NOT NULL
        WHEN 'task' THEN task_id IS NOT NULL
        ELSE appointment_id IS NOT NULL END),
    CONSTRAINT ck_portal_notification_read_time CHECK (read_at >= visible_from AND read_at >= created_at),
    CONSTRAINT ck_portal_notification_suppress_time CHECK (suppressed_at >= created_at),
    CONSTRAINT ck_portal_notification_review_no_positive CHECK (review_no > 0),
    CONSTRAINT ck_portal_notification_revision_no_positive CHECK (revision_no > 0),
    CONSTRAINT ck_portal_notification_change_no_positive CHECK (change_no > 0),
    CONSTRAINT ck_portal_notification_alert_kind_nonblank CHECK (alert_kind ~ '[^[:space:]]'),
    CONSTRAINT ck_portal_notification_event_key_nonblank CHECK (event_key ~ '[^[:space:]]')
);

CREATE TABLE email_delivery_attempt (
    notification_id uuid NOT NULL,
    attempt_no integer NOT NULL,
    started_at timestamptz NOT NULL,
    finished_at timestamptz,
    outcome text NOT NULL,
    safe_failure_code text,
    retry_after timestamptz,
    CONSTRAINT pk_email_delivery_attempt PRIMARY KEY (notification_id, attempt_no),
    CONSTRAINT ck_email_delivery_attempt_outcome_values CHECK (outcome IN ('pending', 'succeeded', 'failed')),
    CONSTRAINT ck_email_delivery_attempt_finish_order CHECK (finished_at >= started_at),
    CONSTRAINT ck_email_delivery_attempt_finish_state CHECK ((outcome = 'pending') = (finished_at IS NULL)),
    CONSTRAINT ck_email_delivery_attempt_failure_only CHECK (outcome = 'failed' OR num_nonnulls(safe_failure_code,retry_after) = 0),
    CONSTRAINT ck_email_delivery_attempt_retry_order CHECK (retry_after >= finished_at),
    CONSTRAINT ck_email_delivery_attempt_attempt_no_positive CHECK (attempt_no > 0),
    CONSTRAINT ck_email_delivery_attempt_outcome_nonblank CHECK (outcome ~ '[^[:space:]]'),
    CONSTRAINT ck_email_delivery_attempt_safe_failure_code_nonblank CHECK (safe_failure_code ~ '[^[:space:]]')
);

ALTER TABLE account_invitation ADD CONSTRAINT fk_account_invitation_1
    FOREIGN KEY (invitee_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE account_invitation ADD CONSTRAINT fk_account_invitation_2
    FOREIGN KEY (issued_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE applicant_access_authorisation ADD CONSTRAINT fk_applicant_access_authorisation_1
    FOREIGN KEY (applicant_id) REFERENCES case_applicant (applicant_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE applicant_access_authorisation ADD CONSTRAINT fk_applicant_access_authorisation_2
    FOREIGN KEY (grantee_client_id) REFERENCES client (client_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE appointment ADD CONSTRAINT fk_appointment_1
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE appointment ADD CONSTRAINT fk_appointment_2
    FOREIGN KEY (case_id, applicant_id) REFERENCES case_applicant (case_id, applicant_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE appointment_change ADD CONSTRAINT fk_appointment_change_1
    FOREIGN KEY (appointment_id) REFERENCES appointment (appointment_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE appointment_change ADD CONSTRAINT fk_appointment_change_2
    FOREIGN KEY (changed_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE assignment_change ADD CONSTRAINT fk_assignment_change_1
    FOREIGN KEY (assignee_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE assignment_change ADD CONSTRAINT fk_assignment_change_2
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE assignment_change ADD CONSTRAINT fk_assignment_change_3
    FOREIGN KEY (changed_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE audit_event ADD CONSTRAINT fk_audit_event_1
    FOREIGN KEY (actor_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE audit_event ADD CONSTRAINT fk_audit_event_2
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE audit_event ADD CONSTRAINT fk_audit_event_3
    FOREIGN KEY (corrects_event_id) REFERENCES audit_event (audit_event_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_applicant ADD CONSTRAINT fk_case_applicant_1
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_applicant ADD CONSTRAINT fk_case_applicant_2
    FOREIGN KEY (case_id, main_client_id) REFERENCES consultancy_case (case_id, main_client_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_fee ADD CONSTRAINT fk_case_fee_1
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_stage_change ADD CONSTRAINT fk_case_stage_change_1
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_stage_change ADD CONSTRAINT fk_case_stage_change_2
    FOREIGN KEY (changed_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_stage_change ADD CONSTRAINT fk_case_stage_change_3
    FOREIGN KEY (new_stage_id) REFERENCES case_stage (stage_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_stage_change ADD CONSTRAINT fk_case_stage_change_4
    FOREIGN KEY (previous_stage_id) REFERENCES case_stage (stage_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_task ADD CONSTRAINT fk_case_task_1
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_task ADD CONSTRAINT fk_case_task_2
    FOREIGN KEY (case_id, applicant_id) REFERENCES case_applicant (case_id, applicant_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_task ADD CONSTRAINT fk_case_task_3
    FOREIGN KEY (case_id, requirement_id) REFERENCES evidence_requirement (case_id, requirement_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_task ADD CONSTRAINT fk_case_task_4
    FOREIGN KEY (created_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE case_task ADD CONSTRAINT fk_case_task_5
    FOREIGN KEY (responsible_staff_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE checklist_template_item ADD CONSTRAINT fk_checklist_template_item_1
    FOREIGN KEY (template_id) REFERENCES checklist_template (template_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE client ADD CONSTRAINT fk_client_1
    FOREIGN KEY (account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE client ADD CONSTRAINT fk_client_2
    FOREIGN KEY (registered_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE consultancy_case ADD CONSTRAINT fk_consultancy_case_1
    FOREIGN KEY (country_id) REFERENCES destination_country (country_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE consultancy_case ADD CONSTRAINT fk_consultancy_case_2
    FOREIGN KEY (created_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE consultancy_case ADD CONSTRAINT fk_consultancy_case_3
    FOREIGN KEY (current_stage_id) REFERENCES case_stage (stage_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE consultancy_case ADD CONSTRAINT fk_consultancy_case_4
    FOREIGN KEY (main_client_id) REFERENCES client (client_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE consultancy_case ADD CONSTRAINT fk_consultancy_case_5
    FOREIGN KEY (prior_case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE consultancy_case ADD CONSTRAINT fk_consultancy_case_6
    FOREIGN KEY (visa_type_id) REFERENCES visa_type (visa_type_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE document_submission ADD CONSTRAINT fk_document_submission_1
    FOREIGN KEY (requirement_id) REFERENCES evidence_requirement (requirement_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE document_submission ADD CONSTRAINT fk_document_submission_2
    FOREIGN KEY (uploaded_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE email_delivery_attempt ADD CONSTRAINT fk_email_delivery_attempt_1
    FOREIGN KEY (notification_id) REFERENCES portal_notification (notification_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE evidence_requirement ADD CONSTRAINT fk_evidence_requirement_1
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE evidence_requirement ADD CONSTRAINT fk_evidence_requirement_2
    FOREIGN KEY (case_id, applicant_id) REFERENCES case_applicant (case_id, applicant_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE evidence_requirement ADD CONSTRAINT fk_evidence_requirement_3
    FOREIGN KEY (created_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE evidence_requirement ADD CONSTRAINT fk_evidence_requirement_4
    FOREIGN KEY (source_template_item_id) REFERENCES checklist_template_item (template_item_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE fee_change ADD CONSTRAINT fk_fee_change_1
    FOREIGN KEY (case_id) REFERENCES case_fee (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE fee_change ADD CONSTRAINT fk_fee_change_2
    FOREIGN KEY (changed_by_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE portal_notification ADD CONSTRAINT fk_portal_notification_1
    FOREIGN KEY (appointment_id, change_no) REFERENCES appointment_change (appointment_id, change_no)
    MATCH FULL ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE portal_notification ADD CONSTRAINT fk_portal_notification_2
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE portal_notification ADD CONSTRAINT fk_portal_notification_3
    FOREIGN KEY (recipient_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE portal_notification ADD CONSTRAINT fk_portal_notification_4
    FOREIGN KEY (requirement_id) REFERENCES evidence_requirement (requirement_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE portal_notification ADD CONSTRAINT fk_portal_notification_5
    FOREIGN KEY (submission_id, review_no) REFERENCES submission_review (submission_id, review_no)
    MATCH FULL ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE portal_notification ADD CONSTRAINT fk_portal_notification_6
    FOREIGN KEY (task_id) REFERENCES case_task (task_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE portal_notification ADD CONSTRAINT fk_portal_notification_7
    FOREIGN KEY (update_id, revision_no) REFERENCES progress_update_revision (update_id, revision_no)
    MATCH FULL ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE private_case_note ADD CONSTRAINT fk_private_case_note_1
    FOREIGN KEY (author_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE private_case_note ADD CONSTRAINT fk_private_case_note_2
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE progress_update_revision ADD CONSTRAINT fk_progress_update_revision_1
    FOREIGN KEY (actor_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE progress_update_revision ADD CONSTRAINT fk_progress_update_revision_2
    FOREIGN KEY (published_stage_id) REFERENCES case_stage (stage_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE progress_update_revision ADD CONSTRAINT fk_progress_update_revision_3
    FOREIGN KEY (update_id) REFERENCES published_progress_update (update_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE published_progress_update ADD CONSTRAINT fk_published_progress_update_1
    FOREIGN KEY (case_id) REFERENCES consultancy_case (case_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE submission_review ADD CONSTRAINT fk_submission_review_1
    FOREIGN KEY (reviewer_account_id) REFERENCES account (account_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;
ALTER TABLE submission_review ADD CONSTRAINT fk_submission_review_2
    FOREIGN KEY (submission_id) REFERENCES document_submission (submission_id)
    MATCH SIMPLE ON UPDATE RESTRICT ON DELETE RESTRICT;

-- Single live grant per applicant/grantee; retain revoked rows.
CREATE UNIQUE INDEX uq_current_applicant_grant ON applicant_access_authorisation (applicant_id, grantee_client_id) WHERE revoked_at IS NULL;
CREATE INDEX ix_client_cases ON consultancy_case (main_client_id);
CREATE INDEX ix_case_tasks_open ON case_task (case_id) WHERE completed_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX ix_recipient_inbox ON portal_notification (recipient_account_id, visible_from DESC) WHERE suppressed_at IS NULL;

-- A failed attempt can be retried. Concurrent claims for the same alert conflict.
CREATE UNIQUE INDEX uq_pending_email_attempt
    ON email_delivery_attempt (notification_id) WHERE outcome = 'pending';

-- Time zone definitions change with tzdata. Validate on writes rather than
-- declaring a catalog lookup immutable in a CHECK expression.
CREATE FUNCTION check_named_zone() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    zone_name text := to_jsonb(NEW) ->> TG_ARGV[0];
BEGIN
    IF zone_name IS NOT NULL AND NOT EXISTS (
        SELECT FROM pg_timezone_names WHERE name = zone_name
    ) THEN
        RAISE EXCEPTION 'Unknown time zone' USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER check_task_zone BEFORE INSERT OR UPDATE OF due_time_zone ON case_task
    FOR EACH ROW EXECUTE FUNCTION check_named_zone('due_time_zone');
CREATE TRIGGER check_appointment_zone BEFORE INSERT OR UPDATE OF time_zone ON appointment_change
    FOR EACH ROW EXECUTE FUNCTION check_named_zone('time_zone');

-- Share-lock the account so a concurrent role change and link cannot both win.
CREATE FUNCTION check_client_account() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF (SELECT role FROM portal.account WHERE account_id = NEW.account_id FOR SHARE) <> 'client' THEN
        RAISE EXCEPTION 'Only client accounts can be linked'
            USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER check_client_account AFTER INSERT OR UPDATE OF account_id ON client
    FOR EACH ROW WHEN (NEW.account_id IS NOT NULL) EXECUTE FUNCTION check_client_account();

CREATE FUNCTION check_linked_role() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF EXISTS (SELECT FROM portal.client WHERE account_id = NEW.account_id) THEN
        RAISE EXCEPTION 'Linked account must retain client role'
            USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER check_linked_role AFTER UPDATE OF role ON account
    FOR EACH ROW WHEN (NEW.role <> 'client') EXECUTE FUNCTION check_linked_role();

-- The history-pair foreign keys validate the revision, review or booking change.
-- Lock its owning rows while resolving the case, including appointment reminders.
CREATE FUNCTION check_notification_case() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    source_case uuid;
BEGIN
    IF NEW.requirement_id IS NOT NULL THEN
        SELECT case_id INTO source_case FROM portal.evidence_requirement
        WHERE requirement_id = NEW.requirement_id FOR SHARE;
    ELSIF NEW.submission_id IS NOT NULL THEN
        SELECT e.case_id INTO source_case FROM portal.document_submission s
        JOIN portal.evidence_requirement e USING (requirement_id)
        WHERE s.submission_id = NEW.submission_id FOR SHARE;
    ELSIF NEW.update_id IS NOT NULL THEN
        SELECT case_id INTO source_case FROM portal.published_progress_update
        WHERE update_id = NEW.update_id FOR SHARE;
    ELSIF NEW.task_id IS NOT NULL THEN
        SELECT case_id INTO source_case FROM portal.case_task
        WHERE task_id = NEW.task_id FOR SHARE;
    ELSE
        SELECT case_id INTO source_case FROM portal.appointment
        WHERE appointment_id = NEW.appointment_id FOR SHARE;
    END IF;
    IF source_case IS DISTINCT FROM NEW.case_id THEN
        RAISE EXCEPTION 'Notification source belongs to another case'
            USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER check_notification_case
    AFTER INSERT OR UPDATE OF case_id, requirement_id, submission_id, update_id, task_id, appointment_id
    ON portal_notification FOR EACH ROW EXECUTE FUNCTION check_notification_case();

-- An alert's source can also move indirectly, without writing the alert.
-- The source UPDATE conflicts with the row locks taken by check_notification_case.
CREATE FUNCTION protect_notification_source() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    linked boolean;
BEGIN
    CASE TG_TABLE_NAME
        WHEN 'evidence_requirement' THEN
            SELECT EXISTS (
                SELECT FROM portal.portal_notification n
                LEFT JOIN portal.document_submission s USING (submission_id)
                WHERE n.requirement_id = OLD.requirement_id OR s.requirement_id = OLD.requirement_id
            ) INTO linked;
        WHEN 'document_submission' THEN
            SELECT EXISTS (SELECT FROM portal.portal_notification
                           WHERE submission_id = OLD.submission_id) INTO linked;
        WHEN 'published_progress_update' THEN
            SELECT EXISTS (SELECT FROM portal.portal_notification
                           WHERE update_id = OLD.update_id) INTO linked;
        WHEN 'case_task' THEN
            SELECT EXISTS (SELECT FROM portal.portal_notification
                           WHERE task_id = OLD.task_id) INTO linked;
        WHEN 'appointment' THEN
            SELECT EXISTS (SELECT FROM portal.portal_notification
                           WHERE appointment_id = OLD.appointment_id) INTO linked;
    END CASE;
    IF linked THEN
        RAISE EXCEPTION 'Cannot move a source already referenced by a notification'
            USING ERRCODE = '23514', CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER protect_requirement_case AFTER UPDATE OF case_id ON evidence_requirement
    FOR EACH ROW WHEN (OLD.case_id <> NEW.case_id) EXECUTE FUNCTION protect_notification_source();
CREATE TRIGGER protect_submission_requirement AFTER UPDATE OF requirement_id ON document_submission
    FOR EACH ROW WHEN (OLD.requirement_id <> NEW.requirement_id) EXECUTE FUNCTION protect_notification_source();
CREATE TRIGGER protect_publication_case AFTER UPDATE OF case_id ON published_progress_update
    FOR EACH ROW WHEN (OLD.case_id <> NEW.case_id) EXECUTE FUNCTION protect_notification_source();
CREATE TRIGGER protect_task_case AFTER UPDATE OF case_id ON case_task
    FOR EACH ROW WHEN (OLD.case_id <> NEW.case_id) EXECUTE FUNCTION protect_notification_source();
CREATE TRIGGER protect_booking_case AFTER UPDATE OF case_id ON appointment
    FOR EACH ROW WHEN (OLD.case_id <> NEW.case_id) EXECUTE FUNCTION protect_notification_source();

-- Phase 00 uses a pre-provisioned, restricted group. Cluster role management
-- belongs to provisioning, outside this database-local migration.
REVOKE ALL ON SCHEMA portal FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA portal FROM PUBLIC, portal_runtime;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA portal FROM PUBLIC;
GRANT USAGE ON SCHEMA portal TO portal_runtime;
GRANT SELECT ON portal.destination_country TO portal_runtime;
GRANT SELECT (name) ON public.knex_migrations TO portal_runtime;
