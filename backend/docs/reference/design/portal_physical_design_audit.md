# Consultancy Portal — Physical PostgreSQL design & independent audit brief

**Status:** proposal for review • 3 December 2026 • no ERD edits authorised

## 1. Objective and source of truth

Complete the existing logical ERD by specifying how each attribute, relationship and rule will behave in PostgreSQL. Retain all 27 tables, seven modules and the external identity provider boundary. Do not simplify the business model or introduce new functionality. Review any actual defect before proposing a change; do not edit the original diagram.

Source: `schema.drawio`, eight pages (master plus seven modules), labelled “Logical database design — Business requirements v2.0 — Corrections and final corrections, 1 December 2026.” The master explicitly states that a candidate-key pair adds no physical column. Repeated reference boxes are not extra tables. Earlier requirements and prior Claude/Codex test evidence were not supplied for this review; this brief does not independently establish that those tests passed.

The original ERD is authoritative for existing business rules; the physical types, nullability interpretations, enforcement mechanisms and tests in this file are **proposals**, not approved decisions. Any conflict must be reported. Owner-review notes must remain open. This is a design and audit plan, not an executed test report or production migration.

## 2. Common standards to review

| Area | Proposed starting point / reviewer responsibility |
|---|---|
| Internal identifiers | UUID for internal entity IDs and matching FK types; consider DB-generated UUID for independent PKs, not FK-only or history keys. Compare bigint identity if genuinely preferable; avoid mixed types within a relationship. |
| External identity | TEXT or actual provider-compatible type; provider is not a local entity. Confirm subject scope, uniqueness, provider lifecycle and when it may be NULL. Do not invent a provider FK. |
| Text | TEXT for names, phone, email, references, notes, filenames, event keys, IANA zone names; retain leading zeros and Unicode. Do not add arbitrary VARCHAR limits. Validate meaningful non-blank values, reasonable lengths and canonicalisation where justified. |
| Dates and times | DATE for calendar deadlines/submission/decision dates; TIMESTAMPTZ for instants. Keep the separate named time zone where the ERD calls for it. Ordinary deadlines use Pakistan calendar dates. |
| Flags | BOOLEAN; consider fail-closed false for client visibility only if compatible with the business operation. |
| Numbers | INTEGER for order and parent-scoped sequences; positive sequence values, decide whether order starts at zero or one. BIGINT for file size, verify zero-byte policy and upload limit. |
| Money | NUMERIC(12,2) for exact PKR amounts, subject to agreed range and precision. Check negative, out-of-range, rounding and non-finite inputs. NULL is not zero. |
| Categories | TEXT + CHECK for confirmed finite sets; compare enum/reference table only if useful. Do not guess missing literals. |
| Audit details | JSONB candidate for a structured, small allowlisted payload; no sensitive document contents, secrets, credentials or raw errors. |
| Required values | Explicit NOT NULL on required columns; nullable on optional columns; conditional fields require explicit checks or transactional logic. A CHECK that evaluates to UNKNOWN does not reject a row: verify null-safe expressions. |
| Defaults | Consider generated UUID and current timestamp for creation/recording times only where meaningful. Do not default event times, lifecycle timestamps, money, status or privileges without justification. No automatic sequence default of 1 on every history row. |
| Keys | Retain all PK, FK, UQ and composite keys. Add explicitly documented parent-scoped UQs from master notes. Review nullable uniqueness and partial unique indexes for active-only rules. |
| FK behavior | Prefer explicit NO ACTION/RESTRICT where history must survive; evaluate SET NULL/CASCADE only against retention and business rules. Avoid blanket cascade. Review update actions, deferrability and optional composite matching individually. MATCH FULL is inappropriate when a shared case_id is required and the second column is optional. |
| Indexes | PK/UQ indexes are normally supplied by PostgreSQL; consider FK/join and query-specific indexes for latest history, open work, notifications. Do not duplicate indexes; defer speculative tuning. |
| Naming | snake_case for SQL identifiers, consistent constraint/index names; keep original logical names in diagram. |
| Enforcement | Row-local constraints for row validity; FK/UQ for relationships; transactions and locking for multi-row consistency; backend authorization for roles, case access and current authority. Triggers only if needed and justified. Frontend validation is not a security boundary. |

## 3. Column-by-column physical design candidates

Legend: PK primary key; FK foreign key; UQ unique; NN proposed NOT NULL; NULL proposed nullable. Source labels in the third column are transcribed from the module pages. Unmarked fields are provisionally NN, not automatically confirmed. Composite rows are expanded into their actual constituent columns; candidate-key labels do not introduce extra columns. For every column the reviewer must confirm type, nullability, default/generation, keys and relevant constraints. Blank default is intentional pending review. Exact status literals and FK targets should be verified from the diagram and any supplied requirements.

**Source SHA-256:** `3287497af743fcfa67a0e7650057f17436d5218f4361ca6d4cbd9e157d22cdd3`


### 01 — Identity & Access


#### Account (7 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `account_id` | `UUID` | PK | NN |
| `auth_subject` | `TEXT / provider type` | UQ; Provider ID | Confirm provider lifecycle; nullable only if pre-provider account allowed |
| `display_name` | `TEXT` | Staff only | Conditional; staff name required; client handling to confirm |
| `role` | `TEXT + CHECK (values TBD)` | — | NN |
| `access_state` | `TEXT + CHECK (values TBD)` | — | NN |
| `activated_at` | `TIMESTAMPTZ` | Optional | NULL |
| `created_at` | `TIMESTAMPTZ` | — | NN |

#### Client (9 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `client_id` | `UUID` | PK | NN |
| `client_reference` | `TEXT` | UQ | NN |
| `account_id` | `UUID` | FK UQ; Optional | NULL |
| `full_name` | `TEXT` | — | NN |
| `contact_phone` | `TEXT` | — | NN |
| `contact_email` | `TEXT` | Optional | NULL |
| `preferred_language` | `TEXT` | Optional | NULL |
| `registered_by_account_id` | `UUID` | FK; Staff | NN |
| `registered_at` | `TIMESTAMPTZ` | — | NN |

#### Account invitation (7 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `invitation_id` | `UUID` | PK | NN |
| `invitee_account_id` | `UUID` | FK | NN |
| `issued_by_account_id` | `UUID` | FK; Staff | NN |
| `issued_at` | `TIMESTAMPTZ` | — | NN |
| `expires_at` | `TIMESTAMPTZ` | — | NN |
| `redeemed_at` | `TIMESTAMPTZ` | Optional | NULL |
| `revoked_at` | `TIMESTAMPTZ` | Optional | NULL |

### 02 — Cases & Applicants


#### Destination country (3 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `country_id` | `UUID` | PK | NN |
| `country_name` | `TEXT` | UQ | NN |
| `retired_at` | `TIMESTAMPTZ` | Optional | NULL |

#### Visa type (3 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `visa_type_id` | `UUID` | PK | NN |
| `visa_type_name` | `TEXT` | UQ | NN |
| `retired_at` | `TIMESTAMPTZ` | Optional | NULL |

#### Consultancy case (9 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `case_id` | `UUID` | PK | NN |
| `prior_case_id` | `UUID` | FK; Optional | NULL |
| `main_client_id` | `UUID` | FK | NN |
| `country_id` | `UUID` | FK | NN |
| `visa_type_id` | `UUID` | FK | NN |
| `current_stage_id` | `UUID` | FK | NN |
| `created_by_account_id` | `UUID` | FK; Staff | NN |
| `opened_at` | `TIMESTAMPTZ` | — | NN |
| `case_reference` | `TEXT` | UQ | NN |

Composite labels: `case_id + main_client_id` — UQ (Main client).

#### Case applicant (9 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `applicant_id` | `UUID` | PK | NN |
| `case_id` | `UUID` | FK | NN |
| `full_name` | `TEXT` | Draft | Confirm draft rules; do not assume required |
| `main_client_id` | `UUID` | FK UQ (composite); Optional | NULL |
| `relationship_to_main_client` | `TEXT` | Optional | NULL |
| `submitted_on` | `DATE` | Optional | NULL |
| `official_outcome` | `TEXT + CHECK (values TBD)` | Optional | NULL |
| `decision_on` | `DATE` | Optional | NULL |
| `removed_at` | `TIMESTAMPTZ` | Optional | NULL |

Composite labels: `case_id + applicant_id` — UQ (Same case); `case_id + main_client_id` — FK UQ (Optional).

#### Applicant access authorisation (5 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `authorisation_id` | `UUID` | PK | NN |
| `applicant_id` | `UUID` | FK | NN |
| `grantee_client_id` | `UUID` | FK | NN |
| `granted_at` | `TIMESTAMPTZ` | — | NN |
| `revoked_at` | `TIMESTAMPTZ` | Optional | NULL |

#### Assignment change (5 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `case_id` | `UUID` | PK FK | NN |
| `change_no` | `INTEGER` | PK | NN |
| `assignee_account_id` | `UUID` | FK; Optional | NULL |
| `changed_by_account_id` | `UUID` | FK; Staff | NN |
| `changed_at` | `TIMESTAMPTZ` | — | NN |

### 03 — Documents & Reviews


#### Checklist template (3 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `template_id` | `UUID` | PK | NN |
| `template_name` | `TEXT` | — | NN |
| `retired_at` | `TIMESTAMPTZ` | Optional | NULL |

#### Checklist template item (6 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `template_item_id` | `UUID` | PK | NN |
| `template_id` | `UUID` | FK | NN |
| `display_order` | `INTEGER` | — | NN |
| `label` | `TEXT` | — | NN |
| `instructions` | `TEXT` | Optional | NULL |
| `retired_at` | `TIMESTAMPTZ` | Optional | NULL |

#### Evidence requirement (10 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `requirement_id` | `UUID` | PK | NN |
| `source_template_item_id` | `UUID` | FK; Optional | NULL |
| `case_id` | `UUID` | FK | NN |
| `applicant_id` | `UUID` | FK (composite); Optional | NULL |
| `created_by_account_id` | `UUID` | FK; Staff | NN |
| `label` | `TEXT` | — | NN |
| `instructions` | `TEXT` | Optional | NULL |
| `client_visible` | `BOOLEAN` | Yes / No | NN |
| `created_at` | `TIMESTAMPTZ` | — | NN |
| `retired_at` | `TIMESTAMPTZ` | Optional | NULL |

Composite labels: `case_id + requirement_id` — UQ (Same case); `case_id + applicant_id` — FK (Optional).

#### Document submission (12 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `submission_id` | `UUID` | PK | NN |
| `requirement_id` | `UUID` | FK | NN |
| `version_no` | `INTEGER` | Per request | NN |
| `uploaded_by_account_id` | `UUID` | FK | NN |
| `received_at` | `TIMESTAMPTZ` | — | NN |
| `original_filename` | `TEXT` | — | NN |
| `storage_key` | `TEXT` | UQ; Until purge | Conditional; purge lifecycle and uniqueness to confirm |
| `size_bytes` | `BIGINT` | — | NN |
| `content_type` | `TEXT` | — | NN |
| `invalidated_at` | `TIMESTAMPTZ` | Optional | NULL |
| `invalidation_reason` | `TEXT` | See rule | Conditional; confirm required on invalidation |
| `purged_at` | `TIMESTAMPTZ` | Optional | NULL |

#### Submission review (6 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `submission_id` | `UUID` | PK FK | NN |
| `review_no` | `INTEGER` | PK | NN |
| `reviewer_account_id` | `UUID` | FK; Staff | NN |
| `reviewed_at` | `TIMESTAMPTZ` | — | NN |
| `decision` | `TEXT + CHECK (values TBD)` | — | NN |
| `feedback` | `TEXT` | See rule | Conditional; replacement requires non-blank reason |

### 04 — Progress & History


#### Case stage (5 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `stage_id` | `UUID` | PK | NN |
| `stage_name` | `TEXT` | UQ | NN |
| `stage_category` | `TEXT + CHECK (values TBD)` | — | NN |
| `display_order` | `INTEGER` | — | NN |
| `retired_at` | `TIMESTAMPTZ` | Optional | NULL |

#### Case stage change (6 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `case_id` | `UUID` | PK FK | NN |
| `change_no` | `INTEGER` | PK | NN |
| `previous_stage_id` | `UUID` | FK; Optional | NULL |
| `new_stage_id` | `UUID` | FK | NN |
| `changed_by_account_id` | `UUID` | FK; Staff | NN |
| `changed_at` | `TIMESTAMPTZ` | — | NN |

#### Private case note (5 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `note_id` | `UUID` | PK | NN |
| `case_id` | `UUID` | FK | NN |
| `author_account_id` | `UUID` | FK; Staff | NN |
| `note_text` | `TEXT` | — | NN |
| `created_at` | `TIMESTAMPTZ` | — | NN |

#### Published progress update (3 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `update_id` | `UUID` | PK | NN |
| `case_id` | `UUID` | FK | NN |
| `publication_no` | `INTEGER` | Per case | NN |

#### Progress update revision (7 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `update_id` | `UUID` | PK FK | NN |
| `revision_no` | `INTEGER` | PK | NN |
| `action` | `TEXT + CHECK (values TBD)` | — | NN |
| `published_stage_id` | `UUID` | FK; Optional | NULL |
| `client_message` | `TEXT` | Optional | NULL |
| `actor_account_id` | `UUID` | FK; Staff | NN |
| `recorded_at` | `TIMESTAMPTZ` | — | NN |

### 05 — Work Management


#### Case task (17 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `task_id` | `UUID` | PK | NN |
| `case_id` | `UUID` | FK | NN |
| `requirement_id` | `UUID` | FK (composite); Optional | NULL |
| `applicant_id` | `UUID` | FK (composite); Optional | NULL |
| `responsible_staff_account_id` | `UUID` | FK; Optional | NULL |
| `created_by_account_id` | `UUID` | FK; Staff | NN |
| `responsible_party` | `TEXT + CHECK (values TBD)` | Staff / client | NN |
| `title` | `TEXT` | — | NN |
| `instructions` | `TEXT` | Optional | NULL |
| `client_visible` | `BOOLEAN` | Yes / No | NN |
| `due_on` | `DATE` | Optional | NULL |
| `due_at` | `TIMESTAMPTZ` | Optional | NULL |
| `due_time_zone` | `TEXT` | With due_at | Conditional; present iff due_at present |
| `completion_rule` | `TEXT + CHECK (values TBD)` | — | NN |
| `completed_at` | `TIMESTAMPTZ` | Optional | NULL |
| `cancelled_at` | `TIMESTAMPTZ` | Optional | NULL |
| `created_at` | `TIMESTAMPTZ` | — | NN |

Composite labels: `case_id + requirement_id` — FK (Optional); `case_id + applicant_id` — FK (Optional).

#### Appointment (3 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `appointment_id` | `UUID` | PK | NN |
| `case_id` | `UUID` | FK | NN |
| `applicant_id` | `UUID` | FK (composite); Optional | NULL |

Composite labels: `case_id + applicant_id` — FK (Optional).

#### Appointment change (10 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `appointment_id` | `UUID` | PK FK | NN |
| `change_no` | `INTEGER` | PK | NN |
| `title` | `TEXT` | — | NN |
| `instructions` | `TEXT` | Optional | NULL |
| `scheduled_for` | `TIMESTAMPTZ` | Instant | NN |
| `time_zone` | `TEXT` | Named zone | NN |
| `status` | `TEXT + CHECK (values TBD)` | — | NN |
| `client_visible` | `BOOLEAN` | Yes / No | NN |
| `changed_by_account_id` | `UUID` | FK; Staff | NN |
| `changed_at` | `TIMESTAMPTZ` | — | NN |

### 06 — Consultancy Fees


#### Case fee (3 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `case_id` | `UUID` | PK FK | NN |
| `agreed_amount` | `NUMERIC(12,2)` | Optional | NULL |
| `total_received` | `NUMERIC(12,2)` | Optional | NULL |

#### Fee change (10 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `case_id` | `UUID` | PK FK | NN |
| `change_no` | `INTEGER` | PK | NN |
| `change_kind` | `TEXT + CHECK (values TBD)` | — | NN |
| `previous_agreed_amount` | `NUMERIC(12,2)` | Optional | NULL |
| `previous_total_received` | `NUMERIC(12,2)` | Optional | NULL |
| `new_agreed_amount` | `NUMERIC(12,2)` | Optional | NULL |
| `new_total_received` | `NUMERIC(12,2)` | Optional | NULL |
| `changed_by_account_id` | `UUID` | FK; Staff | NN |
| `changed_at` | `TIMESTAMPTZ` | — | NN |
| `reason` | `TEXT` | Conditional | Conditional; required for revisions/corrections |

### 07 — Audit & Notifications


#### Audit event (10 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `audit_event_id` | `UUID` | PK | NN |
| `actor_account_id` | `UUID` | FK; Optional | NULL |
| `case_id` | `UUID` | FK; Optional | NULL |
| `corrects_event_id` | `UUID` | FK; Optional | NULL |
| `actor_kind` | `TEXT + CHECK (values TBD)` | — | NN |
| `action` | `TEXT + CHECK (values TBD)` | — | NN |
| `target_kind` | `TEXT + CHECK (values TBD)` | — | NN |
| `target_key` | `TEXT` | — | NN |
| `occurred_at` | `TIMESTAMPTZ` | — | NN |
| `change_detail` | `JSONB (candidate)` | Optional | NULL |

#### Portal notification (17 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `notification_id` | `UUID` | PK | NN |
| `recipient_account_id` | `UUID` | FK | NN |
| `case_id` | `UUID` | FK; Source case | NN |
| `requirement_id` | `UUID` | FK; Optional | NULL |
| `submission_id` | `UUID` | FK (composite); Optional | NULL |
| `review_no` | `INTEGER` | FK (composite); Optional | NULL |
| `update_id` | `UUID` | FK (composite); Optional | NULL |
| `revision_no` | `INTEGER` | FK (composite); Optional | NULL |
| `task_id` | `UUID` | FK; Optional | NULL |
| `appointment_id` | `UUID` | FK (composite); Optional | NULL |
| `change_no` | `INTEGER` | FK (composite); Optional | NULL |
| `alert_kind` | `TEXT + CHECK (values TBD)` | — | NN |
| `event_key` | `TEXT` | Per recipient | NN |
| `created_at` | `TIMESTAMPTZ` | — | NN |
| `visible_from` | `TIMESTAMPTZ` | — | NN |
| `read_at` | `TIMESTAMPTZ` | Optional | NULL |
| `suppressed_at` | `TIMESTAMPTZ` | Optional | NULL |

Composite labels: `submission_id + review_no` — FK (Optional); `update_id + revision_no` — FK (Optional); `appointment_id + change_no` — FK (Optional).

#### Email delivery attempt (7 columns)

| Column | Proposed type | ERD key / note | Proposed nullability |
|---|---|---|---|
| `notification_id` | `UUID` | PK FK | NN |
| `attempt_no` | `INTEGER` | PK | NN |
| `started_at` | `TIMESTAMPTZ` | — | NN |
| `finished_at` | `TIMESTAMPTZ` | Optional | NULL |
| `outcome` | `TEXT + CHECK (values TBD)` | — | NN |
| `safe_failure_code` | `TEXT` | Optional | NULL |
| `retry_after` | `TIMESTAMPTZ` | Optional | NULL |

**Inventory from module pages:** 01: 23, 02: 34, 03: 37, 04: 26, 05: 30, 06: 13, 07: 34 = **197 physical columns**, excluding the external provider and repeated boxes.

### External login identity (not a portal table)

ERD shows `subject` (provider ID), `login_email` (UQ) and optional `email_verified_at`. Confirm the selected provider's subject type and uniqueness scope, email verification and identity lifecycle; do not create a local copy of the provider table or store passwords in these tables.

## 4. Module-specific constraint and test plan

The scenario outcomes below are derived from the diagram where specified; additional boundary cases are tests of proposed physical choices. “Reject” may mean database constraint failure or rejection by the transactional/backend operation, as appropriate. Codex must identify which layer actually enforces each rule. Do not report an application-only test as a database constraint pass.

### 01 — Identity & Access

- Preserve unique account auth subject, client reference and optional unique client account link. Confirm invitation ordering (issued < expires; redeemed/revoked lifecycle), activation state and staff-only display name; do not enforce time-relative expiry with a static CHECK. Staff FK alone does not establish staff role. Validate active, enabled account and verified provider email; disabling revokes sessions and password reset cannot re-enable access. Each resend creates a new invitation.
- I01: register a client without an account and open a case — accept. Link a valid account later — accept. Link same account to two clients — reject. Link staff account as client — check role policy.
- I02: valid live invitation and verified email activate account — accept; expired, revoked, unverified or repeated redemption — reject per lifecycle. Resend creates a separate history row. Try two simultaneous redemptions.
- I03: disabled/unactivated account cannot sign in; disabled sessions revoked, password reset does not restore access. Client cannot perform staff actions. Employee cannot manage staff or unauthorised case operations. Owner/employee/client role literals to confirm.

### 02 — Cases & Applicants

- Preserve `UNIQUE(case_id, main_client_id)` on Consultancy case; `UNIQUE(case_id, applicant_id)` and the optional composite FK/UQ `(case_id, main_client_id)` on Case applicant. Shared case_id stays required. No main-client link on removed applicant; no more than one linked applicant per case. Prior case FK is optional; review self-reference/cycles without assuming an unconfirmed policy. Country and visa retirement must preserve history. Assignment change PK `(case_id, change_no)`; latest change determines assignee; empty assignee means unassigned. The creator normally takes the case; only owner may reassign later. Grant target must be that case's main client; live grant shares visible material; main-client-linked applicant needs no grant. Consider active-only UQ for grants if policy confirms duplicate active grants are disallowed.
- C01: open case for registered client; one active applicant gives individual, two family. Valid main-client link succeeds; wrong-case main client, second link or link on removed applicant fails. Nullable link for another applicant works. Confirm whether zero active applicants/draft names are allowed.
- C02: reopen same case for continued work, create new reference for fresh application with prior-case link; reject nonexistent prior ID; assess self/cyclic links and date/outcome combinations rather than invent requirements. No decision yet permits NULL outcome. Retired lookup remains valid in old records; review new-use policy.
- C03: grant/revoke authority; unrelated grantee rejected; own applicant does not need grant; revoked grant no longer authorises access; removed applicant cannot get new requests/tasks/appointments/grants. Exercise duplicate live grant and concurrent grant/revoke; clarify grant scope/minors/removed history with owner.
- C04: initial assignment, owner reassignment, unassignment, employee denied reassignment; latest history correct; two concurrent change writers cannot duplicate numbers or lose history. Employee limited summaries versus assigned-case management. Confirm applicant identity fields, dates, mixed outcomes, consent scope, minors and summary fields with owner.

### 03 — Documents & Reviews

- Preserve template copy lineage and optional case-wide requirement. `UNIQUE(case_id, requirement_id)`; composite FK `(case_id, applicant_id)` ensures same-case applicant. `UNIQUE(requirement_id, version_no)` per master. Review storage_key uniqueness until purge, purged metadata and nullability; confirmed receipts alone get version numbers. Do not turn template retirement into deletion of copied requirements. Submission review PK `(submission_id, review_no)`; replacement needs non-blank feedback/reason; invalidation reason policy to verify. Only current usable version can be reviewed; latest review controls display, purge retains outcome. Private bytes separate from metadata.
- D01: template-derived and custom requests accepted; case-wide NULL applicant accepted; other-case applicant rejected; copied label/instructions stay independent of later template edits.
- D02: missing → confirmed upload → awaiting review → accepted/replacement requested. Re-review appends; replacement file starts its own review. Duplicate version/review numbers rejected; concurrent receipt/review numbering tested. Unconfirmed upload gets no version. Wrong account cannot download private file.
- D03: invalidate latest file → missing (not fallback to earlier accepted file). Reject review of noncurrent/unusable version. Retention purge removes bytes, retains metadata/history/result; test uniqueness and NULL storage_key behavior. Reject replacement feedback blank/whitespace. Check no new evidence for removed applicant.

### 04 — Progress & History

- Preserve unique stage name, stage category and retirement; category controls closure/reopening, not label. Stage change PK `(case_id, change_no)`; first change has no previous stage, later changes record both; update current stage and history atomically. Private notes staff only. `UNIQUE(case_id, publication_no)`; revisions PK `(update_id, revision_no)`; original publication fixes position; highest revision determines visibility. Define permitted action and required stage/message combinations from requirements; do not invent literal names or deletion policy.
- P01: opening change 1 with NULL previous stage; reject invalid later previous-stage history or stale concurrent update. Simulate rollback after writing only one of current stage/history; no inconsistent state persists. Rename stage without changing closure semantics.
- P02: publish, correct and (where supported) withdraw update; timeline position unchanged, latest revision visible. Latest visible update with stage supplies client status; if none show “No progress update published yet.” Private internal stage/history/note never leaked to client. Duplicate publication/revision numbers rejected; concurrent edit tested.

### 05 — Work Management

- Task scope uses either requirement or direct applicant, not both; same-case composite FKs. Both NULL means case-wide task. Requirement-scoped task derives applicant from its requirement. Staff/client responsibility must be compatible with optional staff assignee; unassigned staff tasks allowed on owner review list. Deadline at most one of `due_on` or `due_at`; named zone present iff exact cutoff. Confirm allowed completion rules and completion/cancellation states. Only outstanding tasks become overdue. Reassignment prompts owner to review each open staff task separately. Appointment has optional same-case applicant; latest change is current; named zone and exact instant; client visibility and authority checked before dispatch.
- W01: create case-wide, requirement-scoped and applicant-scoped tasks; reject both scopes and foreign-case scope. Client task must not have staff ownership if policy requires; unassigned staff task accepted. Removed applicant cannot receive new work.
- W02: no deadline, DATE deadline and exact instant+zone accepted; both deadlines, missing zone with exact time or orphan zone rejected. Check Pakistan midnight and time-zone conversions, invalid zone name, completion/cancellation and overdue filtering. Confirm lifecycle combinations not specified.
- W03: create/reschedule/cancel appointment; latest change wins. Whole-case booking and valid applicant accepted; other-case applicant rejected. No duplicate change numbers. Authorised visible booking triggers alert; short-notice booking immediate alert only; 24-hour reminder once per recipient/appointment/instant, with current booking/access recheck. Test change or revocation before dispatch.

### 06 — Consultancy Fees

- Case fee PK/FK case_id; one optional agreement row per case. Current pair both NULL or both present, with `0 <= total_received <= agreed_amount` in PKR. History previous/new pairs require the same pair validity; `change_no` parent-scoped PK, reason required for revisions/corrections and entered-in-error. Clear both current amounts when entered in error, retain previous amounts and actor/time/reason in history; later agreement continues history. Do not count missing agreements in totals. Current/history update transaction.
- F01: (NULL,NULL), (0,0), (150000,0), (150000,50000), (150000,150000) accepted; negative, overpayment, and one-sided NULL rejected. Test numeric bounds, excess decimal precision, NaN and infinity where supported; reject unsafe inputs rather than silently misreporting.
- F02: revise fee, correct error with reason, preserve history, clear both current values, exclude from totals, later agreement uses next change_no. Reject missing/blank reason when required, duplicate change number and inconsistent previous/new amounts. Concurrent receipts or correction cannot lose updates; force rollback halfway.

### 07 — Audit & Notifications

- Audit human actor retains account reference; system actor handling to confirm. Correction points to earlier event; no self/cycles or overwrite of audit history if required by that rule. Stable target kind/key; JSONB payload only safe fields; general audit owner-only; don't duplicate events covered by business histories. Portal notification has exactly one source among requirement, submission review pair, progress revision pair, task or appointment change pair; paired components present together. Source belongs to owning case and alert kind matches source. `UNIQUE(recipient_account_id,event_key)`; current authority checked. Email attempts PK `(notification_id,attempt_no)`; retries append same alert; outcome, finish, safe failure code and retry timing combinations to confirm. Email is generic sign-in prompt, not case detail.
- A01: valid human/system audit events according to actor rules; missing human actor fails, correction of earlier event accepted, self/future/cyclic correction rejected or reported as policy gap; owner-only general audit, no sensitive payload.
- N01: one valid source of each of five kinds accepted; zero/multiple sources, half-present composite pair, nonexistent source, wrong-case source, mismatched kind and unauthorised recipient rejected at appropriate layer. Duplicate recipient/event_key rejected; same event_key for a different authorised recipient may succeed. Simultaneous writers cannot duplicate alert.
- N02: visible alert read only by recipient; suppressed/future-visible items handled correctly; grant revoked before dispatch prevents disclosure. Reschedule/cancel before reminder, prevent stale duplicate reminders. Email generic only.
- N03: failed delivery then retry on same notification; separate attempt history, no new alert; duplicate attempt_no rejected. Check invalid finish before start, failed/succeeded/pending field combinations, retry timing, unsafe error contents; concurrent workers and retry idempotency. Exact outcome literals pending confirmation.

## 5. Cross-module integrity and implementation audit

| Check ID | Test / review requirement |
|---|---|
| X01 | Compare master and all module pages: count tables and actual columns, check all PK/FK/UQ, cardinalities and notes. No dropped business rule, accidental duplicate column or invented local provider table. |
| X02 | Build candidate DDL in dependency order or add FK constraints later. Every FK references compatible columns and a valid candidate key; composite column order matches. Confirm optional composite keys use the intended NULL behavior. |
| X03 | Attempt NULL for every required field; insert optional NULLs; verify conditional fields including SQL three-valued logic. Check blank text, non-ASCII names and leading-zero references. |
| X04 | Attempt orphan FK inserts and parent deletion/update for each relationship; verify chosen referential action preserves history and prevents unauthorised or accidental loss. Check lookup retirement and retention purge. |
| X05 | Test positive, negative, zero, overflow and precision boundaries for sequences, file size and money. Defaults and UUID generation do not cause duplicate or invalid records. |
| X06 | Test duplicate PKs/UQs, NULL uniqueness and conditional UQ; two sessions attempt same history number, grant, notification or invitation redemption. Use locking/transaction design; no unsafe MAX()+1 without serialization. |
| X07 | Build fixture with at least two unrelated cases, two applicants in one family, owner, employee, client with login, client without login; test cross-case and cross-role access on direct and derived sources, including downloads. |
| X08 | Force multi-step transaction failures (case stage, fees, histories, receipt/notification when relevant). Verify rollback leaves no partial state. Test repeated/retried operations. |
| X09 | Check indexes support expected queries (latest stage/review/change, assigned/open work, recipient inbox, retry queue), avoid redundant indexes, separate recommendations from correctness blockers. |
| X10 | Verify no real personal records, credentials, file contents or sensitive audit/email details are used; permissions, external storage, sessions and retention are separate implementation readiness items. |

## 6. Required Codex deliverables and review gate

1. Source inventory and master/module consistency check with exact diagram page/table/attribute references.
2. A complete column decision matrix: actual field, original proposal, recommended type/nullability/default/generation and reason; explicitly flag conditional and unresolved fields. Include named PK/FK/UQ/CHECK/index proposals and FK actions, plus enforcement layer for every business rule. Use exact confirmed literals only.
3. Findings table: ID, severity (blocker/high/medium/low), exact location, rule, reproducing scenario, expected vs observed behavior, smallest recommended change and justification. Distinguish logical ERD defects from physical implementation gaps and preferences.
4. Disposable PostgreSQL candidate DDL and synthetic test script if environment permits, without editing the ERD or project production code. Record PostgreSQL version, commands, fixtures, test results, expected SQLSTATE or result, actual result and pass/fail/not run. Capture reproducible evidence. If PostgreSQL is unavailable, mark static checks separately and provide runnable scripts; never claim executed tests. Application-only rules need their own tests or explicit deferred status, not fabricated DB enforcement.
5. Short summary: keep/change/clarify/defer, unresolved owner questions, blockers and final verdict (ready for physical ERD update only after review, or not ready). No automatic change application.

## 7. Working sequence after audit

Agree common types and notation (PK/FK/UQ/NN/NULL/CK/DF); review seven modules one by one; check global consistency and indexes; compare Codex evidence with ChatGPT/Claude; approve only justified changes; update all eight diagram pages consistently while keeping complex table checks in readable rule panels. Keep a detailed data dictionary. Verify no original attributes or relationships disappeared. Actual production migrations, backend authorization, secure storage and deployment follow later. No local database setup is required for the student now; disposable PostgreSQL testing by the reviewer is separate.

## 8. Open decisions (do not guess)

Authentication provider and identifier lifecycle; exact permitted category/action/status literals; draft applicant requirements and consent for minors, date and mixed-outcome policy, removed-applicant history and employee summary fields (owner-review notes); case reference generation; optional/conditional text and storage lifecycle; default values; fee range/decimal policy; retention/deletion and historical immutability; actual task/appointment lifecycle and email retry rules where not specified. Ask for missing requirements evidence rather than silently changing the business model.

**PostgreSQL reference for verifier:** https://www.postgresql.org/docs/current/ddl-constraints.html ; https://www.postgresql.org/docs/current/datatype.html ; https://www.postgresql.org/docs/current/indexes-partial.html ; https://www.postgresql.org/docs/current/transaction-iso.html . Confirm against the actual target PostgreSQL version. These are reference pointers, not evidence that the proposed schema was executed.

