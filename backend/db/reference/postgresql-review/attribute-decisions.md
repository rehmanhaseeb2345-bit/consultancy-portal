# Attribute decisions

Each row corresponds to one physical column. Diagram sources and all candidate keys appear in [diagram reconciliation](diagram-reconciliation.md). The SQL below each table gives the complete row checks and uniqueness rules. The dictionary and [executable candidate](candidate.sql) use the same decisions.

NN means required. NULL permits absence subject to the listed checks. “—” means the writer supplies the value, or omission yields NULL for an optional field. Candidate codes are review spellings of working concepts, including illustrative spellings for unsettled fields. Open vocabulary fields remain nonblank text until approved. All internal references use UUID except the integer component of a history key.

## Decisions used for this candidate

| Area | Candidate decision and approval boundary |
|---|---|
| Identity | One configured issuer, exact nonblank subject, one local account per subject. The ERD supplies the owner/employee/client roles and activated/enabled distinction. SQL uses lower-case technical codes. Staff display name required and client display name absent in this trial. Creation, registration and revision recording can use transaction time. |
| Invitation | Issued strictly before expiry, redemption in the half-open validity period, revocation at or after issue, redeemed and revoked mutually exclusive. Activation is separate from enabling. Current validity, sibling invitations and identity verification require the workflow. Confirm whether post-redemption revocation should instead mean disabling access. |
| Cases and grants | Draft applicant name may be NULL in the candidate. Preserve sparse outcome/date records until completeness rules are agreed. Approved/refused/withdrawn come from v2.0 as working labels. Single live grant per applicant and grantee is a proposed uniqueness rule. A case has an additional candidate key with its main client for the applicant link. |
| Documents | Size ≥ 0 is a storage bound. The business draft suggests PDF/JPEG/PNG and 15 MB; content verification, empty files and the exact maximum require a policy decision. Candidate requires a nonblank invalidation reason iff invalidated. Storage key stays required until confirmed purge; purge need not follow invalidation. The review codes accepted/replacement_requested encode the two working decisions; awaiting review is derived from absence of review. |
| Progress | Display ranks start at 1 with ties allowed. Stage-category names are open. The trial revision codes publish/correct/withdraw require publish on revision 1 and a stage or message on effective publications. A withdrawn revision is hidden regardless of remaining payload. Re-publication and renamed stage labels need a decision. |
| Work | One terminal timestamp per task is a trial lifecycle. Staff work can be unassigned; client responsibility excludes a staff assignee. Client visibility defaults false even on a client task; confirm whether the creation workflow should reject or publish hidden client tasks. Completion-rule and booking-status sets are open. |
| Fees | Choice for testing: strict two-place monetary value, PKR ceiling 9,999,999,999.99. Current, previous and new pairs are each all-or-none. The trial codes agreement/receipt/revision/correction/entered_in_error distinguish a new agreement from revising an existing one. Only entered_in_error clears the new pair. The locked writer must classify the change and check transitions, e.g. a routine receipt must not silently decrease cumulative receipts. |
| Audit and delivery | Human requires an actor and system has none in this trial. Keep audit actions/targets in an approved registry; the candidate tests JSON object shape only. Six provisional alert kinds encode five source types, with booking/reminder sharing the appointment source. Trial email codes pending/succeeded/failed couple finish time to outcome; a safe code and retry time may occur only on failure. Decide timeout/reconciliation behavior before implementing the worker. |
| Text and time input | The candidate rejects empty and whitespace-only stored text under the server locale. Validate and canonicalise domain-specific input at the boundary; use bounded, generated keys for references, provider identifiers, object keys and event keys. A text UNIQUE index has a finite index-entry limit. Do not use arbitrary size limits on every personal name or note. Use finite date/time inputs for real events; PostgreSQL date/time types can also represent infinity. Pin the application time zone when interpreting input, pass explicit offsets for instants and retain an IANA zone where required. |
| PK/FK cardinality | Membership in a compound key is shown on each participating column. For example, the two pieces of a history-source FK refer to one parent tuple. All 59 FK names, column order, matching and referential actions are in candidate.sql. The live-grant partial unique index and named query indexes follow the FK declarations. |

## 01 · account

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `account_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `auth_subject` | TEXT / provider type · Confirm provider lifecycle; nullable only if pre-provider account allowed | text | NN | — | UQ auth_subject. Required by provider cardinality. Compare exactly, scoped to one configured issuer. Confirm before provider integration. |
| `display_name` | TEXT · Conditional; staff name required; client handling to confirm | text | NULL | — | Required for owner/employee only. Client identity comes from Client. |
| `role` | TEXT + CHECK (values TBD) · NN | text | NN | — | Retain meaningful text. |
| `access_state` | TEXT + CHECK (values TBD) · NN | text | NN | — | Candidate enabled/disabled independent of activation time. |
| `activated_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | First activation instant survives disabling; require provider verification in workflow. |
| `created_at` | TIMESTAMPTZ · NN | timestamptz | NN | CURRENT_TIMESTAMP | Record actual event instant. |

```sql
CONSTRAINT pk_account PRIMARY KEY (account_id)
CONSTRAINT uq_account_1 UNIQUE (auth_subject)
CONSTRAINT ck_account_role_values CHECK (role IN ('owner', 'employee', 'client'))
CONSTRAINT ck_account_access_state_values CHECK (access_state IN ('enabled', 'disabled'))
CONSTRAINT ck_account_staff_name CHECK ((role IN ('owner','employee')) = (display_name IS NOT NULL))
CONSTRAINT ck_account_activation_time CHECK (activated_at >= created_at)
CONSTRAINT ck_account_auth_subject_nonblank CHECK (auth_subject ~ '[^[:space:]]')
CONSTRAINT ck_account_display_name_nonblank CHECK (display_name ~ '[^[:space:]]')
CONSTRAINT ck_account_role_nonblank CHECK (role ~ '[^[:space:]]')
CONSTRAINT ck_account_access_state_nonblank CHECK (access_state ~ '[^[:space:]]')
```

## 01 · client

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `client_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `client_reference` | TEXT · NN | text | NN | — | UQ client_reference. Generate once in registration; reserve/retry on unique collision. |
| `account_id` | UUID · NULL | uuid | NULL | — | UQ account_id. FK → account.account_id. FK preserves historical identity. |
| `full_name` | TEXT · NN | text | NN | — | Name as provided; preserve Unicode. |
| `contact_phone` | TEXT · NN | text | NN | — | Search normalised phone separately; shared and leading-zero values allowed. |
| `contact_email` | TEXT · NULL | text | NULL | — | Offline clients may lack email. Provider owns login-email uniqueness. |
| `preferred_language` | TEXT · NULL | text | NULL | — | Retain meaningful text. |
| `registered_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `registered_at` | TIMESTAMPTZ · NN | timestamptz | NN | CURRENT_TIMESTAMP | Record actual event instant. |

```sql
CONSTRAINT pk_client PRIMARY KEY (client_id)
CONSTRAINT uq_client_1 UNIQUE (client_reference)
CONSTRAINT uq_client_2 UNIQUE (account_id)
CONSTRAINT ck_client_client_reference_nonblank CHECK (client_reference ~ '[^[:space:]]')
CONSTRAINT ck_client_full_name_nonblank CHECK (full_name ~ '[^[:space:]]')
CONSTRAINT ck_client_contact_phone_nonblank CHECK (contact_phone ~ '[^[:space:]]')
CONSTRAINT ck_client_contact_email_nonblank CHECK (contact_email ~ '[^[:space:]]')
CONSTRAINT ck_client_preferred_language_nonblank CHECK (preferred_language ~ '[^[:space:]]')
```

## 01 · account_invitation

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `invitation_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `invitee_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `issued_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `issued_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `expires_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `redeemed_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |
| `revoked_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_account_invitation PRIMARY KEY (invitation_id)
CONSTRAINT ck_account_invitation_expiry CHECK (expires_at > issued_at)
CONSTRAINT ck_account_invitation_redemption CHECK (redeemed_at >= issued_at AND redeemed_at < expires_at)
CONSTRAINT ck_account_invitation_revocation CHECK (revoked_at >= issued_at)
CONSTRAINT ck_account_invitation_one_end CHECK (num_nonnulls(redeemed_at, revoked_at) <= 1)
```

## 02 · destination_country

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `country_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `country_name` | TEXT · NN | text | NN | — | UQ country_name. Retain meaningful text. |
| `retired_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_destination_country PRIMARY KEY (country_id)
CONSTRAINT uq_destination_country_1 UNIQUE (country_name)
CONSTRAINT ck_destination_country_country_name_nonblank CHECK (country_name ~ '[^[:space:]]')
```

## 02 · visa_type

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `visa_type_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `visa_type_name` | TEXT · NN | text | NN | — | UQ visa_type_name. Retain meaningful text. |
| `retired_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_visa_type PRIMARY KEY (visa_type_id)
CONSTRAINT uq_visa_type_1 UNIQUE (visa_type_name)
CONSTRAINT ck_visa_type_visa_type_name_nonblank CHECK (visa_type_name ~ '[^[:space:]]')
```

## 02 · consultancy_case

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `case_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. UQ case_id+main_client_id. Stable internal identifier. |
| `prior_case_id` | UUID · NULL | uuid | NULL | — | FK → consultancy_case.case_id. FK preserves historical identity. |
| `main_client_id` | UUID · NN | uuid | NN | — | UQ case_id+main_client_id. FK → client.client_id. Case has one main contact; optional composite on applicant identifies own material. |
| `country_id` | UUID · NN | uuid | NN | — | FK → destination_country.country_id. FK preserves historical identity. |
| `visa_type_id` | UUID · NN | uuid | NN | — | FK → visa_type.visa_type_id. FK preserves historical identity. |
| `current_stage_id` | UUID · NN | uuid | NN | — | FK → case_stage.stage_id. FK preserves historical identity. |
| `created_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `opened_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `case_reference` | TEXT · NN | text | NN | — | UQ case_reference. Stable human-facing reference. Generate in case-open transaction. |

```sql
CONSTRAINT pk_consultancy_case PRIMARY KEY (case_id)
CONSTRAINT uq_consultancy_case_1 UNIQUE (case_id, main_client_id)
CONSTRAINT uq_consultancy_case_2 UNIQUE (case_reference)
CONSTRAINT ck_consultancy_case_prior_distinct CHECK (prior_case_id <> case_id)
CONSTRAINT ck_consultancy_case_case_reference_nonblank CHECK (case_reference ~ '[^[:space:]]')
```

## 02 · case_applicant

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `applicant_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. UQ case_id+applicant_id. Stable internal identifier. |
| `case_id` | UUID · NN | uuid | NN | — | UQ case_id+applicant_id. UQ case_id+main_client_id. FK → consultancy_case.case_id. FK → consultancy_case.case_id+main_client_id. FK preserves historical identity. |
| `full_name` | TEXT · Confirm draft rules; do not assume required | text | NULL | — | Draft nullable in trial; confirm whether even a draft requires a name. |
| `main_client_id` | UUID · NULL | uuid | NULL | — | UQ case_id+main_client_id. FK → consultancy_case.case_id+main_client_id. Case has one main contact; optional composite on applicant identifies own material. |
| `relationship_to_main_client` | TEXT · NULL | text | NULL | — | Retain meaningful text. |
| `submitted_on` | DATE · NULL | date | NULL | — | Calendar date; validate workflow separately. |
| `official_outcome` | TEXT + CHECK (values TBD) · NULL | text | NULL | — | Working v2 vocabulary; independent of stage and family aggregate. |
| `decision_on` | DATE · NULL | date | NULL | — | Calendar date; validate workflow separately. |
| `removed_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_case_applicant PRIMARY KEY (applicant_id)
CONSTRAINT uq_case_applicant_1 UNIQUE (case_id, applicant_id)
CONSTRAINT uq_case_applicant_2 UNIQUE (case_id, main_client_id)
CONSTRAINT ck_case_applicant_official_outcome_values CHECK (official_outcome IN ('approved', 'refused', 'withdrawn'))
CONSTRAINT ck_case_applicant_active_link CHECK (removed_at IS NULL OR main_client_id IS NULL)
CONSTRAINT ck_case_applicant_full_name_nonblank CHECK (full_name ~ '[^[:space:]]')
CONSTRAINT ck_case_applicant_relationship_to_main_client_nonblank CHECK (relationship_to_main_client ~ '[^[:space:]]')
CONSTRAINT ck_case_applicant_official_outcome_nonblank CHECK (official_outcome ~ '[^[:space:]]')
```

## 02 · applicant_access_authorisation

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `authorisation_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `applicant_id` | UUID · NN | uuid | NN | — | FK → case_applicant.applicant_id. FK preserves historical identity. |
| `grantee_client_id` | UUID · NN | uuid | NN | — | FK → client.client_id. FK preserves historical identity. |
| `granted_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `revoked_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_applicant_access_authorisation PRIMARY KEY (authorisation_id)
CONSTRAINT ck_applicant_access_authorisation_grant_order CHECK (revoked_at >= granted_at)
```

## 02 · assignment_change

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `case_id` | UUID · NN | uuid | NN | — | PK. FK → consultancy_case.case_id. FK preserves historical identity. |
| `change_no` | INTEGER · NN | integer | NN | — | PK. Parent-scoped sequence, assigned by locked writer. |
| `assignee_account_id` | UUID · NULL | uuid | NULL | — | FK → account.account_id. FK preserves historical identity. |
| `changed_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `changed_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |

```sql
CONSTRAINT pk_assignment_change PRIMARY KEY (case_id, change_no)
CONSTRAINT ck_assignment_change_change_no_positive CHECK (change_no > 0)
```

## 03 · checklist_template

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `template_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `template_name` | TEXT · NN | text | NN | — | Retain meaningful text. |
| `retired_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_checklist_template PRIMARY KEY (template_id)
CONSTRAINT ck_checklist_template_template_name_nonblank CHECK (template_name ~ '[^[:space:]]')
```

## 03 · checklist_template_item

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `template_item_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `template_id` | UUID · NN | uuid | NN | — | FK → checklist_template.template_id. FK preserves historical identity. |
| `display_order` | INTEGER · NN | integer | NN | — | Candidate one-based rank. Ties permitted; order by stable ID second. |
| `label` | TEXT · NN | text | NN | — | Retain meaningful text. |
| `instructions` | TEXT · NULL | text | NULL | — | Retain meaningful text. |
| `retired_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_checklist_template_item PRIMARY KEY (template_item_id)
CONSTRAINT ck_checklist_template_item_display_order_positive CHECK (display_order > 0)
CONSTRAINT ck_checklist_template_item_label_nonblank CHECK (label ~ '[^[:space:]]')
CONSTRAINT ck_checklist_template_item_instructions_nonblank CHECK (instructions ~ '[^[:space:]]')
```

## 03 · evidence_requirement

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `requirement_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. UQ case_id+requirement_id. Stable internal identifier. |
| `source_template_item_id` | UUID · NULL | uuid | NULL | — | FK → checklist_template_item.template_item_id. Optional provenance. Copy label/instructions, never project live template text. |
| `case_id` | UUID · NN | uuid | NN | — | UQ case_id+requirement_id. FK → consultancy_case.case_id. FK → case_applicant.case_id+applicant_id. FK preserves historical identity. |
| `applicant_id` | UUID · NULL | uuid | NULL | — | FK → case_applicant.case_id+applicant_id. FK preserves historical identity. |
| `created_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `label` | TEXT · NN | text | NN | — | Retain meaningful text. |
| `instructions` | TEXT · NULL | text | NULL | — | Retain meaningful text. |
| `client_visible` | BOOLEAN · NN | boolean | NN | false | Default private. Publication/visibility must be explicit. |
| `created_at` | TIMESTAMPTZ · NN | timestamptz | NN | CURRENT_TIMESTAMP | Record actual event instant. |
| `retired_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_evidence_requirement PRIMARY KEY (requirement_id)
CONSTRAINT uq_evidence_requirement_1 UNIQUE (case_id, requirement_id)
CONSTRAINT ck_evidence_requirement_label_nonblank CHECK (label ~ '[^[:space:]]')
CONSTRAINT ck_evidence_requirement_instructions_nonblank CHECK (instructions ~ '[^[:space:]]')
```

## 03 · document_submission

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `submission_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `requirement_id` | UUID · NN | uuid | NN | — | UQ requirement_id+version_no. FK → evidence_requirement.requirement_id. FK preserves historical identity. |
| `version_no` | INTEGER · NN | integer | NN | — | UQ requirement_id+version_no. Number on confirmed receipt only; serialize on requirement. |
| `uploaded_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `received_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `original_filename` | TEXT · NN | text | NN | — | Retain meaningful text. |
| `storage_key` | TEXT · Conditional; purge lifecycle and uniqueness to confirm | text | NULL | — | UQ storage_key. Unique live key; NULL on confirmed byte purge. Generate nonreusable object names. |
| `size_bytes` | BIGINT · NN | bigint | NN | — | Nonnegative exact byte count. Zero and upload ceiling require owner decision. |
| `content_type` | TEXT · NN | text | NN | — | Verified file type from upload service; metadata alone cannot validate bytes. |
| `invalidated_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |
| `invalidation_reason` | TEXT · Conditional; confirm required on invalidation | text | NULL | — | Candidate requires a reason iff invalidated; confirm policy. |
| `purged_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_document_submission PRIMARY KEY (submission_id)
CONSTRAINT uq_document_submission_1 UNIQUE (storage_key)
CONSTRAINT uq_document_submission_2 UNIQUE (requirement_id, version_no)
CONSTRAINT ck_document_submission_key_lifetime CHECK ((purged_at IS NULL) = (storage_key IS NOT NULL))
CONSTRAINT ck_document_submission_invalidation_reason_link CHECK ((invalidated_at IS NULL) = (invalidation_reason IS NULL))
CONSTRAINT ck_document_submission_invalidation_time CHECK (invalidated_at >= received_at)
CONSTRAINT ck_document_submission_purge_time CHECK (purged_at >= received_at)
CONSTRAINT ck_document_submission_size CHECK (size_bytes >= 0)
CONSTRAINT ck_document_submission_version_no_positive CHECK (version_no > 0)
CONSTRAINT ck_document_submission_original_filename_nonblank CHECK (original_filename ~ '[^[:space:]]')
CONSTRAINT ck_document_submission_storage_key_nonblank CHECK (storage_key ~ '[^[:space:]]')
CONSTRAINT ck_document_submission_content_type_nonblank CHECK (content_type ~ '[^[:space:]]')
CONSTRAINT ck_document_submission_invalidation_reason_nonblank CHECK (invalidation_reason ~ '[^[:space:]]')
```

## 03 · submission_review

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `submission_id` | UUID · NN | uuid | NN | — | PK. FK → document_submission.submission_id. FK preserves historical identity. |
| `review_no` | INTEGER · NN | integer | NN | — | PK. Parent-scoped sequence, assigned by locked writer. |
| `reviewer_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `reviewed_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `decision` | TEXT + CHECK (values TBD) · NN | text | NN | — | Retain meaningful text. |
| `feedback` | TEXT · Conditional; replacement requires non-blank reason | text | NULL | — | Nonblank when supplied; replacement requires feedback. |

```sql
CONSTRAINT pk_submission_review PRIMARY KEY (submission_id, review_no)
CONSTRAINT ck_submission_review_decision_values CHECK (decision IN ('accepted', 'replacement_requested'))
CONSTRAINT ck_submission_review_replacement_feedback CHECK (decision <> 'replacement_requested' OR feedback IS NOT NULL)
CONSTRAINT ck_submission_review_review_no_positive CHECK (review_no > 0)
CONSTRAINT ck_submission_review_decision_nonblank CHECK (decision ~ '[^[:space:]]')
CONSTRAINT ck_submission_review_feedback_nonblank CHECK (feedback ~ '[^[:space:]]')
```

## 04 · case_stage

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `stage_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `stage_name` | TEXT · NN | text | NN | — | UQ stage_name. Unique stored spelling; confirm normalisation and historical label presentation. |
| `stage_category` | TEXT + CHECK (values TBD) · NN | text | NN | — | Controlled by the service until open/closed/cancelled category map is agreed. Do not infer category from name. |
| `display_order` | INTEGER · NN | integer | NN | — | Candidate one-based rank. Ties permitted; order by stable ID second. |
| `retired_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_case_stage PRIMARY KEY (stage_id)
CONSTRAINT uq_case_stage_1 UNIQUE (stage_name)
CONSTRAINT ck_case_stage_stage_name_nonblank CHECK (stage_name ~ '[^[:space:]]')
CONSTRAINT ck_case_stage_stage_category_nonblank CHECK (stage_category ~ '[^[:space:]]')
CONSTRAINT ck_case_stage_display_order_positive CHECK (display_order > 0)
```

## 04 · case_stage_change

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `case_id` | UUID · NN | uuid | NN | — | PK. FK → consultancy_case.case_id. FK preserves historical identity. |
| `change_no` | INTEGER · NN | integer | NN | — | PK. Parent-scoped sequence, assigned by locked writer. |
| `previous_stage_id` | UUID · NULL | uuid | NULL | — | FK → case_stage.stage_id. NULL only on opening entry; later value must equal locked current stage. |
| `new_stage_id` | UUID · NN | uuid | NN | — | FK → case_stage.stage_id. FK preserves historical identity. |
| `changed_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `changed_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |

```sql
CONSTRAINT pk_case_stage_change PRIMARY KEY (case_id, change_no)
CONSTRAINT ck_case_stage_change_opening CHECK ((change_no = 1) = (previous_stage_id IS NULL))
CONSTRAINT ck_case_stage_change_stage_move CHECK (previous_stage_id IS DISTINCT FROM new_stage_id)
CONSTRAINT ck_case_stage_change_change_no_positive CHECK (change_no > 0)
```

## 04 · private_case_note

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `note_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `case_id` | UUID · NN | uuid | NN | — | FK → consultancy_case.case_id. FK preserves historical identity. |
| `author_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `note_text` | TEXT · NN | text | NN | — | Retain meaningful text. |
| `created_at` | TIMESTAMPTZ · NN | timestamptz | NN | CURRENT_TIMESTAMP | Record actual event instant. |

```sql
CONSTRAINT pk_private_case_note PRIMARY KEY (note_id)
CONSTRAINT ck_private_case_note_note_text_nonblank CHECK (note_text ~ '[^[:space:]]')
```

## 04 · published_progress_update

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `update_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `case_id` | UUID · NN | uuid | NN | — | UQ case_id+publication_no. FK → consultancy_case.case_id. FK preserves historical identity. |
| `publication_no` | INTEGER · NN | integer | NN | — | UQ case_id+publication_no. Parent-scoped sequence, assigned by locked writer. |

```sql
CONSTRAINT pk_published_progress_update PRIMARY KEY (update_id)
CONSTRAINT uq_published_progress_update_1 UNIQUE (case_id, publication_no)
CONSTRAINT ck_published_progress_update_publication_no_positive CHECK (publication_no > 0)
```

## 04 · progress_update_revision

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `update_id` | UUID · NN | uuid | NN | — | PK. FK → published_progress_update.update_id. FK preserves historical identity. |
| `revision_no` | INTEGER · NN | integer | NN | — | PK. Parent-scoped sequence, assigned by locked writer. |
| `action` | TEXT + CHECK (values TBD) · NN | text | NN | — | Controlled event/revision operation; audit registry open, revision spellings provisional. |
| `published_stage_id` | UUID · NULL | uuid | NULL | — | FK → case_stage.stage_id. FK preserves historical identity. |
| `client_message` | TEXT · NULL | text | NULL | — | Retain meaningful text. |
| `actor_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `recorded_at` | TIMESTAMPTZ · NN | timestamptz | NN | CURRENT_TIMESTAMP | Record actual event instant. |

```sql
CONSTRAINT pk_progress_update_revision PRIMARY KEY (update_id, revision_no)
CONSTRAINT ck_progress_update_revision_action_values CHECK (action IN ('publish', 'correct', 'withdraw'))
CONSTRAINT ck_progress_update_revision_opening CHECK ((revision_no = 1) = (action = 'publish'))
CONSTRAINT ck_progress_update_revision_content CHECK (action = 'withdraw' OR num_nonnulls(published_stage_id,client_message) >= 1)
CONSTRAINT ck_progress_update_revision_revision_no_positive CHECK (revision_no > 0)
CONSTRAINT ck_progress_update_revision_action_nonblank CHECK (action ~ '[^[:space:]]')
CONSTRAINT ck_progress_update_revision_client_message_nonblank CHECK (client_message ~ '[^[:space:]]')
```

## 05 · case_task

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `task_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `case_id` | UUID · NN | uuid | NN | — | FK → consultancy_case.case_id. FK → case_applicant.case_id+applicant_id. FK → evidence_requirement.case_id+requirement_id. FK preserves historical identity. |
| `requirement_id` | UUID · NULL | uuid | NULL | — | FK → evidence_requirement.case_id+requirement_id. FK preserves historical identity. |
| `applicant_id` | UUID · NULL | uuid | NULL | — | FK → case_applicant.case_id+applicant_id. FK preserves historical identity. |
| `responsible_staff_account_id` | UUID · NULL | uuid | NULL | — | FK → account.account_id. FK preserves historical identity. |
| `created_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `responsible_party` | TEXT + CHECK (values TBD) · NN | text | NN | — | Retain meaningful text. |
| `title` | TEXT · NN | text | NN | — | Retain meaningful text. |
| `instructions` | TEXT · NULL | text | NULL | — | Retain meaningful text. |
| `client_visible` | BOOLEAN · NN | boolean | NN | false | Default private. Publication/visibility must be explicit. |
| `due_on` | DATE · NULL | date | NULL | — | Calendar deadline through the end of its Asia/Karachi day. |
| `due_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |
| `due_time_zone` | TEXT · Conditional; present iff due_at present | text | NULL | — | Required exactly with due_at; same named-zone validation as booking. |
| `completion_rule` | TEXT + CHECK (values TBD) · NN | text | NN | — | Open set; confirm manual/upload/accepted semantics and allowed scope before constraining. |
| `completed_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |
| `cancelled_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |
| `created_at` | TIMESTAMPTZ · NN | timestamptz | NN | CURRENT_TIMESTAMP | Record actual event instant. |

```sql
CONSTRAINT pk_case_task PRIMARY KEY (task_id)
CONSTRAINT ck_case_task_responsible_party_values CHECK (responsible_party IN ('staff', 'client'))
CONSTRAINT ck_case_task_exclusive_scope CHECK (num_nonnulls(requirement_id,applicant_id) <= 1)
CONSTRAINT ck_case_task_staff_assignment CHECK (responsible_party = 'staff' OR responsible_staff_account_id IS NULL)
CONSTRAINT ck_case_task_deadline CHECK (num_nonnulls(due_on,due_at) <= 1)
CONSTRAINT ck_case_task_deadline_zone CHECK ((due_at IS NULL) = (due_time_zone IS NULL))
CONSTRAINT ck_case_task_one_end CHECK (num_nonnulls(completed_at,cancelled_at) <= 1)
CONSTRAINT ck_case_task_completion_time CHECK (completed_at >= created_at)
CONSTRAINT ck_case_task_cancellation_time CHECK (cancelled_at >= created_at)
CONSTRAINT ck_case_task_responsible_party_nonblank CHECK (responsible_party ~ '[^[:space:]]')
CONSTRAINT ck_case_task_title_nonblank CHECK (title ~ '[^[:space:]]')
CONSTRAINT ck_case_task_instructions_nonblank CHECK (instructions ~ '[^[:space:]]')
CONSTRAINT ck_case_task_due_time_zone_nonblank CHECK (due_time_zone ~ '[^[:space:]]')
CONSTRAINT ck_case_task_completion_rule_nonblank CHECK (completion_rule ~ '[^[:space:]]')
```

## 05 · appointment

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `appointment_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `case_id` | UUID · NN | uuid | NN | — | FK → consultancy_case.case_id. FK → case_applicant.case_id+applicant_id. FK preserves historical identity. |
| `applicant_id` | UUID · NULL | uuid | NULL | — | FK → case_applicant.case_id+applicant_id. FK preserves historical identity. |

```sql
CONSTRAINT pk_appointment PRIMARY KEY (appointment_id)
```

## 05 · appointment_change

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `appointment_id` | UUID · NN | uuid | NN | — | PK. FK → appointment.appointment_id. FK preserves historical identity. |
| `change_no` | INTEGER · NN | integer | NN | — | PK. Parent-scoped sequence, assigned by locked writer. |
| `title` | TEXT · NN | text | NN | — | Retain meaningful text. |
| `instructions` | TEXT · NULL | text | NULL | — | Retain meaningful text. |
| `scheduled_for` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `time_zone` | TEXT · NN | text | NN | — | Persist validated named zone alongside instant; verify via trusted zone list. |
| `status` | TEXT + CHECK (values TBD) · NN | text | NN | — | Appointment vocabulary open; service must reject unknown states once agreed. |
| `client_visible` | BOOLEAN · NN | boolean | NN | false | Default private. Publication/visibility must be explicit. |
| `changed_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `changed_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |

```sql
CONSTRAINT pk_appointment_change PRIMARY KEY (appointment_id, change_no)
CONSTRAINT ck_appointment_change_change_no_positive CHECK (change_no > 0)
CONSTRAINT ck_appointment_change_title_nonblank CHECK (title ~ '[^[:space:]]')
CONSTRAINT ck_appointment_change_instructions_nonblank CHECK (instructions ~ '[^[:space:]]')
CONSTRAINT ck_appointment_change_time_zone_nonblank CHECK (time_zone ~ '[^[:space:]]')
CONSTRAINT ck_appointment_change_status_nonblank CHECK (status ~ '[^[:space:]]')
```

## 06 · case_fee

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `case_id` | UUID · NN | uuid | NN | — | PK. FK → consultancy_case.case_id. FK preserves historical identity. |
| `agreed_amount` | NUMERIC(12,2) · NULL | numeric | NULL | — | Exact PKR; paired amount and precision checks. |
| `total_received` | NUMERIC(12,2) · NULL | numeric | NULL | — | Exact PKR; paired amount and precision checks. |

```sql
CONSTRAINT pk_case_fee PRIMARY KEY (case_id)
CONSTRAINT ck_case_fee_pair CHECK ((agreed_amount IS NULL) = (total_received IS NULL) AND total_received BETWEEN 0 AND agreed_amount AND agreed_amount <= 9999999999.99 AND agreed_amount = trunc(agreed_amount,2) AND total_received = trunc(total_received,2))
```

## 06 · fee_change

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `case_id` | UUID · NN | uuid | NN | — | PK. FK → case_fee.case_id. FK preserves historical identity. |
| `change_no` | INTEGER · NN | integer | NN | — | PK. Parent-scoped sequence, assigned by locked writer. |
| `change_kind` | TEXT + CHECK (values TBD) · NN | text | NN | — | Trial fee-operation codes; distinguish routine cumulative receipt from agreement revision. |
| `previous_agreed_amount` | NUMERIC(12,2) · NULL | numeric | NULL | — | Exact PKR; paired amount and precision checks. |
| `previous_total_received` | NUMERIC(12,2) · NULL | numeric | NULL | — | Exact PKR; paired amount and precision checks. |
| `new_agreed_amount` | NUMERIC(12,2) · NULL | numeric | NULL | — | Exact PKR; paired amount and precision checks. |
| `new_total_received` | NUMERIC(12,2) · NULL | numeric | NULL | — | Exact PKR; paired amount and precision checks. |
| `changed_by_account_id` | UUID · NN | uuid | NN | — | FK → account.account_id. FK preserves historical identity. |
| `changed_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `reason` | TEXT · Conditional; required for revisions/corrections | text | NULL | — | Mandatory on revisions, corrections and entered-in-error; confirm receipt classification. |

```sql
CONSTRAINT pk_fee_change PRIMARY KEY (case_id, change_no)
CONSTRAINT ck_fee_change_previous_pair CHECK ((previous_agreed_amount IS NULL) = (previous_total_received IS NULL) AND previous_total_received BETWEEN 0 AND previous_agreed_amount AND previous_agreed_amount <= 9999999999.99 AND previous_agreed_amount = trunc(previous_agreed_amount,2) AND previous_total_received = trunc(previous_total_received,2))
CONSTRAINT ck_fee_change_new_pair CHECK ((new_agreed_amount IS NULL) = (new_total_received IS NULL) AND new_total_received BETWEEN 0 AND new_agreed_amount AND new_agreed_amount <= 9999999999.99 AND new_agreed_amount = trunc(new_agreed_amount,2) AND new_total_received = trunc(new_total_received,2))
CONSTRAINT ck_fee_change_change_kind_values CHECK (change_kind IN ('agreement', 'receipt', 'revision', 'correction', 'entered_in_error'))
CONSTRAINT ck_fee_change_reason_required CHECK (change_kind NOT IN ('revision','correction','entered_in_error') OR reason IS NOT NULL)
CONSTRAINT ck_fee_change_clear_fee CHECK ((change_kind = 'entered_in_error') = (new_agreed_amount IS NULL))
CONSTRAINT ck_fee_change_prior_fee CHECK ((change_kind = 'agreement') = (previous_agreed_amount IS NULL))
CONSTRAINT ck_fee_change_change_no_positive CHECK (change_no > 0)
CONSTRAINT ck_fee_change_change_kind_nonblank CHECK (change_kind ~ '[^[:space:]]')
CONSTRAINT ck_fee_change_reason_nonblank CHECK (reason ~ '[^[:space:]]')
```

## 07 · audit_event

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `audit_event_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `actor_account_id` | UUID · NULL | uuid | NULL | — | FK → account.account_id. FK preserves historical identity. |
| `case_id` | UUID · NULL | uuid | NULL | — | FK → consultancy_case.case_id. FK preserves historical identity. |
| `corrects_event_id` | UUID · NULL | uuid | NULL | — | FK → audit_event.audit_event_id. FK preserves historical identity. |
| `actor_kind` | TEXT + CHECK (values TBD) · NN | text | NN | — | Retain meaningful text. |
| `action` | TEXT + CHECK (values TBD) · NN | text | NN | — | Controlled event/revision operation; audit registry open, revision spellings provisional. |
| `target_kind` | TEXT + CHECK (values TBD) · NN | text | NN | — | Application registry; target is polymorphic. Retain historical target identifier. |
| `target_key` | TEXT · NN | text | NN | — | Stable, canonical target key; compound keys require unambiguous tuple encoding. |
| `occurred_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `change_detail` | JSONB (candidate) · NULL | jsonb | NULL | — | Optional JSON object; per-event allowlist and size cap at trusted writer. |

```sql
CONSTRAINT pk_audit_event PRIMARY KEY (audit_event_id)
CONSTRAINT ck_audit_event_actor_kind_values CHECK (actor_kind IN ('human', 'system'))
CONSTRAINT ck_audit_event_human_actor CHECK ((actor_kind = 'human') = (actor_account_id IS NOT NULL))
CONSTRAINT ck_audit_event_different_event CHECK (corrects_event_id <> audit_event_id)
CONSTRAINT ck_audit_event_object_detail CHECK (jsonb_typeof(change_detail) = 'object')
CONSTRAINT ck_audit_event_actor_kind_nonblank CHECK (actor_kind ~ '[^[:space:]]')
CONSTRAINT ck_audit_event_action_nonblank CHECK (action ~ '[^[:space:]]')
CONSTRAINT ck_audit_event_target_kind_nonblank CHECK (target_kind ~ '[^[:space:]]')
CONSTRAINT ck_audit_event_target_key_nonblank CHECK (target_key ~ '[^[:space:]]')
```

## 07 · portal_notification

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `notification_id` | UUID · NN | uuid | NN | gen_random_uuid() | PK. Stable internal identifier. |
| `recipient_account_id` | UUID · NN | uuid | NN | — | UQ recipient_account_id+event_key. FK → account.account_id. FK preserves historical identity. |
| `case_id` | UUID · NN | uuid | NN | — | FK → consultancy_case.case_id. FK preserves historical identity. |
| `requirement_id` | UUID · NULL | uuid | NULL | — | FK → evidence_requirement.requirement_id. FK preserves historical identity. |
| `submission_id` | UUID · NULL | uuid | NULL | — | FK → submission_review.submission_id+review_no. FK preserves historical identity. |
| `review_no` | INTEGER · NULL | integer | NULL | — | FK → submission_review.submission_id+review_no. FK preserves historical identity. |
| `update_id` | UUID · NULL | uuid | NULL | — | FK → progress_update_revision.update_id+revision_no. FK preserves historical identity. |
| `revision_no` | INTEGER · NULL | integer | NULL | — | FK → progress_update_revision.update_id+revision_no. FK preserves historical identity. |
| `task_id` | UUID · NULL | uuid | NULL | — | FK → case_task.task_id. FK preserves historical identity. |
| `appointment_id` | UUID · NULL | uuid | NULL | — | FK → appointment_change.appointment_id+change_no. FK preserves historical identity. |
| `change_no` | INTEGER · NULL | integer | NULL | — | FK → appointment_change.appointment_id+change_no. FK preserves historical identity. |
| `alert_kind` | TEXT + CHECK (values TBD) · NN | text | NN | — | Retain meaningful text. |
| `event_key` | TEXT · NN | text | NN | — | UQ recipient_account_id+event_key. Stable semantic event identity per recipient; derive reminder key from appointment and UTC scheduled instant. |
| `created_at` | TIMESTAMPTZ · NN | timestamptz | NN | CURRENT_TIMESTAMP | Record actual event instant. |
| `visible_from` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `read_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |
| `suppressed_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_portal_notification PRIMARY KEY (notification_id)
CONSTRAINT uq_portal_notification_1 UNIQUE (recipient_account_id, event_key)
CONSTRAINT ck_portal_notification_alert_kind_values CHECK (alert_kind IN ('requirement', 'review_replacement', 'progress', 'task', 'appointment', 'appointment_reminder'))
CONSTRAINT ck_portal_notification_one_source CHECK (num_nonnulls(requirement_id,submission_id,update_id,task_id,appointment_id) = 1)
CONSTRAINT ck_portal_notification_kind_source CHECK (CASE alert_kind
        WHEN 'requirement' THEN requirement_id IS NOT NULL
        WHEN 'review_replacement' THEN submission_id IS NOT NULL
        WHEN 'progress' THEN update_id IS NOT NULL
        WHEN 'task' THEN task_id IS NOT NULL
        ELSE appointment_id IS NOT NULL END)
CONSTRAINT ck_portal_notification_read_time CHECK (read_at >= visible_from AND read_at >= created_at)
CONSTRAINT ck_portal_notification_suppress_time CHECK (suppressed_at >= created_at)
CONSTRAINT ck_portal_notification_review_no_positive CHECK (review_no > 0)
CONSTRAINT ck_portal_notification_revision_no_positive CHECK (revision_no > 0)
CONSTRAINT ck_portal_notification_change_no_positive CHECK (change_no > 0)
CONSTRAINT ck_portal_notification_alert_kind_nonblank CHECK (alert_kind ~ '[^[:space:]]')
CONSTRAINT ck_portal_notification_event_key_nonblank CHECK (event_key ~ '[^[:space:]]')
```

## 07 · email_delivery_attempt

| Column | Audit type · nullability | Candidate type | Null | Default | Keys and decision |
|---|---|---|---|---|---|
| `notification_id` | UUID · NN | uuid | NN | — | PK. FK → portal_notification.notification_id. FK preserves historical identity. |
| `attempt_no` | INTEGER · NN | integer | NN | — | PK. Parent-scoped sequence, assigned by locked writer. |
| `started_at` | TIMESTAMPTZ · NN | timestamptz | NN | — | Record actual event instant. |
| `finished_at` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |
| `outcome` | TEXT + CHECK (values TBD) · NN | text | NN | — | Retain meaningful text. |
| `safe_failure_code` | TEXT · NULL | text | NULL | — | Use a short allowlisted code from the delivery worker; no raw exception text. |
| `retry_after` | TIMESTAMPTZ · NULL | timestamptz | NULL | — | Record actual event instant. |

```sql
CONSTRAINT pk_email_delivery_attempt PRIMARY KEY (notification_id, attempt_no)
CONSTRAINT ck_email_delivery_attempt_outcome_values CHECK (outcome IN ('pending', 'succeeded', 'failed'))
CONSTRAINT ck_email_delivery_attempt_finish_order CHECK (finished_at >= started_at)
CONSTRAINT ck_email_delivery_attempt_finish_state CHECK ((outcome = 'pending') = (finished_at IS NULL))
CONSTRAINT ck_email_delivery_attempt_failure_only CHECK (outcome = 'failed' OR num_nonnulls(safe_failure_code,retry_after) = 0)
CONSTRAINT ck_email_delivery_attempt_retry_order CHECK (retry_after >= finished_at)
CONSTRAINT ck_email_delivery_attempt_attempt_no_positive CHECK (attempt_no > 0)
CONSTRAINT ck_email_delivery_attempt_outcome_nonblank CHECK (outcome ~ '[^[:space:]]')
CONSTRAINT ck_email_delivery_attempt_safe_failure_code_nonblank CHECK (safe_failure_code ~ '[^[:space:]]')
```
