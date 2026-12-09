# Diagram reconciliation

Read the eight XML graph models from the supplied master. Resolved outlined references using their referenceKey metadata. At the three composite history endpoints on master page 00 the connector meets the first half of the compound primary key. Page 07 names both fields explicitly.

| Page | Canonical tables | Physical attributes | Drawn relationships¹ | Standalone module matches² |
|---|---:|---:|---:|---|
| 00 — Master ERD | 27 | 197 | 60 | Master |
| 01 — Identity & Access | 3 | 23 | 6 | True |
| 02 — Cases & Applicants | 6 | 34 | 13 | True |
| 03 — Documents & Reviews | 5 | 37 | 10 | True |
| 04 — Progress & History | 5 | 26 | 11 | True |
| 05 — Work Management | 3 | 30 | 9 | True |
| 06 — Consultancy Fees | 2 | 13 | 3 | True |
| 07 — Audit & Notifications | 3 | 34 | 11 | True |

¹ Includes re-drawn references and the external provider link where shown. ² Labels, endpoints and cardinality marks compared independently of layout.

## Field and key parity

- account · 00 ↔ 01 · 7 attributes · same fields and key marks.
- client · 00 ↔ 01 · 9 attributes · same fields and key marks.
- account_invitation · 00 ↔ 01 · 7 attributes · same fields and key marks. Master / module annotation differences: issued_by_account_id: Issuer · staff / Staff.
- destination_country · 00 ↔ 02 · 3 attributes · same fields and key marks.
- visa_type · 00 ↔ 02 · 3 attributes · same fields and key marks.
- consultancy_case · 00 ↔ 02 · 9 attributes · same fields and key marks. Master / module annotation differences: case_id + main_client_id: Main-client key / Main client.
- case_applicant · 00 ↔ 02 · 9 attributes · same fields and key marks. Master / module annotation differences: case_id + applicant_id: Same-case key / Same case.
- applicant_access_authorisation · 00 ↔ 02 · 5 attributes · same fields and key marks.
- assignment_change · 00 ↔ 02 · 5 attributes · same fields and key marks.
- checklist_template · 00 ↔ 03 · 3 attributes · same fields and key marks.
- checklist_template_item · 00 ↔ 03 · 6 attributes · same fields and key marks.
- evidence_requirement · 00 ↔ 03 · 10 attributes · same fields and key marks. Master / module annotation differences: case_id + requirement_id: Same-case key / Same case.
- document_submission · 00 ↔ 03 · 12 attributes · same fields and key marks. Master / module annotation differences: invalidation_reason: Conditional / See rule.
- submission_review · 00 ↔ 03 · 6 attributes · same fields and key marks. Master / module annotation differences: feedback: Conditional / See rule.
- case_stage · 00 ↔ 04 · 5 attributes · same fields and key marks.
- case_stage_change · 00 ↔ 04 · 6 attributes · same fields and key marks. Master / module annotation differences: previous_stage_id: Prior · optional / Optional; new_stage_id: New stage / .
- private_case_note · 00 ↔ 04 · 5 attributes · same fields and key marks.
- published_progress_update · 00 ↔ 04 · 3 attributes · same fields and key marks.
- progress_update_revision · 00 ↔ 04 · 7 attributes · same fields and key marks.
- case_task · 00 ↔ 05 · 17 attributes · same fields and key marks.
- appointment · 00 ↔ 05 · 3 attributes · same fields and key marks.
- appointment_change · 00 ↔ 05 · 10 attributes · same fields and key marks.
- case_fee · 00 ↔ 06 · 3 attributes · same fields and key marks.
- fee_change · 00 ↔ 06 · 10 attributes · same fields and key marks.
- audit_event · 00 ↔ 07 · 10 attributes · same fields and key marks.
- portal_notification · 00 ↔ 07 · 17 attributes · same fields and key marks.
- email_delivery_attempt · 00 ↔ 07 · 7 attributes · same fields and key marks.

## Connector reconciliation

Each distinct master connector appears on at least one detail page with the same relationship and endpoints’ optionality. The provider link is conceptual. The SQL candidate retains the remaining relationships.

| Child and fields | Parent and key | Parent per child | Children per parent | Pages in addition to 00 |
|---|---|---|---|---|
| account (auth_subject) | external_identity (subject) | 1 | 0..1 | 01 |
| account_invitation (invitee_account_id) | account (account_id) | 1 | 0..* | 01 |
| account_invitation (issued_by_account_id) | account (account_id) | 1 | 0..* | 01 |
| applicant_access_authorisation (applicant_id) | case_applicant (applicant_id) | 1 | 0..* | 02 |
| applicant_access_authorisation (grantee_client_id) | client (client_id) | 1 | 0..* | 02 |
| appointment (case_id) | consultancy_case (case_id) | 1 | 0..* | 05 |
| appointment (case_id, applicant_id) | case_applicant (case_id, applicant_id) | 0..1 | 0..* | 05 |
| appointment_change (appointment_id) | appointment (appointment_id) | 1 | 1..* | 05 |
| appointment_change (changed_by_account_id) | account (account_id) | 1 | 0..* | 05 |
| assignment_change (assignee_account_id) | account (account_id) | 0..1 | 0..* | 02 |
| assignment_change (case_id) | consultancy_case (case_id) | 1 | 0..* | 02 |
| assignment_change (changed_by_account_id) | account (account_id) | 1 | 0..* | 02 |
| audit_event (actor_account_id) | account (account_id) | 0..1 | 0..* | 07 |
| audit_event (case_id) | consultancy_case (case_id) | 0..1 | 0..* | 07 |
| audit_event (corrects_event_id) | audit_event (audit_event_id) | 0..1 | 0..* | 07 |
| case_applicant (case_id) | consultancy_case (case_id) | 1 | 1..* | 02, 03 |
| case_applicant (case_id, main_client_id) | consultancy_case (case_id, main_client_id) | 0..1 | 0..1 | 02 |
| case_fee (case_id) | consultancy_case (case_id) | 1 | 0..1 | 06 |
| case_stage_change (case_id) | consultancy_case (case_id) | 1 | 1..* | 04 |
| case_stage_change (changed_by_account_id) | account (account_id) | 1 | 0..* | 04 |
| case_stage_change (new_stage_id) | case_stage (stage_id) | 1 | 0..* | 04 |
| case_stage_change (previous_stage_id) | case_stage (stage_id) | 0..1 | 0..* | 04 |
| case_task (case_id) | consultancy_case (case_id) | 1 | 0..* | 05 |
| case_task (case_id, applicant_id) | case_applicant (case_id, applicant_id) | 0..1 | 0..* | 05 |
| case_task (case_id, requirement_id) | evidence_requirement (case_id, requirement_id) | 0..1 | 0..* | 05 |
| case_task (created_by_account_id) | account (account_id) | 1 | 0..* | 05 |
| case_task (responsible_staff_account_id) | account (account_id) | 0..1 | 0..* | 05 |
| checklist_template_item (template_id) | checklist_template (template_id) | 1 | 0..* | 03 |
| client (account_id) | account (account_id) | 0..1 | 0..1 | 01 |
| client (registered_by_account_id) | account (account_id) | 1 | 0..* | 01 |
| consultancy_case (country_id) | destination_country (country_id) | 1 | 0..* | 02 |
| consultancy_case (created_by_account_id) | account (account_id) | 1 | 0..* | 02 |
| consultancy_case (current_stage_id) | case_stage (stage_id) | 1 | 0..* | 02, 04 |
| consultancy_case (main_client_id) | client (client_id) | 1 | 0..* | 01, 02 |
| consultancy_case (prior_case_id) | consultancy_case (case_id) | 0..1 | 0..* | 02 |
| consultancy_case (visa_type_id) | visa_type (visa_type_id) | 1 | 0..* | 02 |
| document_submission (requirement_id) | evidence_requirement (requirement_id) | 1 | 0..* | 03 |
| document_submission (uploaded_by_account_id) | account (account_id) | 1 | 0..* | 03 |
| email_delivery_attempt (notification_id) | portal_notification (notification_id) | 1 | 0..* | 07 |
| evidence_requirement (case_id) | consultancy_case (case_id) | 1 | 0..* | 03 |
| evidence_requirement (case_id, applicant_id) | case_applicant (case_id, applicant_id) | 0..1 | 0..* | 03 |
| evidence_requirement (created_by_account_id) | account (account_id) | 1 | 0..* | 03 |
| evidence_requirement (source_template_item_id) | checklist_template_item (template_item_id) | 0..1 | 0..* | 03 |
| fee_change (case_id) | case_fee (case_id) | 1 | 1..* | 06 |
| fee_change (changed_by_account_id) | account (account_id) | 1 | 0..* | 06 |
| portal_notification (appointment_id, change_no) | appointment_change (appointment_id, change_no) | 0..1 | 0..* | 07 |
| portal_notification (case_id) | consultancy_case (case_id) | 1 | 0..* | 07 |
| portal_notification (recipient_account_id) | account (account_id) | 1 | 0..* | 07 |
| portal_notification (requirement_id) | evidence_requirement (requirement_id) | 0..1 | 0..* | 07 |
| portal_notification (submission_id, review_no) | submission_review (submission_id, review_no) | 0..1 | 0..* | 07 |
| portal_notification (task_id) | case_task (task_id) | 0..1 | 0..* | 07 |
| portal_notification (update_id, revision_no) | progress_update_revision (update_id, revision_no) | 0..1 | 0..* | 07 |
| private_case_note (author_account_id) | account (account_id) | 1 | 0..* | 04 |
| private_case_note (case_id) | consultancy_case (case_id) | 1 | 0..* | 04 |
| progress_update_revision (actor_account_id) | account (account_id) | 1 | 0..* | 04 |
| progress_update_revision (published_stage_id) | case_stage (stage_id) | 0..1 | 0..* | 04 |
| progress_update_revision (update_id) | published_progress_update (update_id) | 1 | 1..* | 04 |
| published_progress_update (case_id) | consultancy_case (case_id) | 1 | 0..* | 04 |
| submission_review (reviewer_account_id) | account (account_id) | 1 | 0..* | 03 |
| submission_review (submission_id) | document_submission (submission_id) | 1 | 0..* | 03 |
