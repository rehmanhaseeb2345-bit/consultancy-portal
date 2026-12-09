# Database gap review

8 December 2026 · Phase 00 · PostgreSQL 16.16 · Repository starting point `9d7bbc4`

**Keep the candidate as a reference while the team decides which rules to enforce.** The 24 failed tests show writes that succeeded using privileged SQL. Several test the same rule on different tables. The most urgent risk for future features is exposing one family's information to another. For our first read-only feature, the immediate rule is to show active countries only.

[Project inventory](../README.md) · [Physical ERD](reference/design/physical-erd/schema.drawio) · [Business requirements v2.0](reference/planning/business-requirements-v2.0.md) · [Original results](../db/reference/postgresql-review/sql-results.csv)

## How to read the results

I ran the copied bundle in an isolated PostgreSQL instance with the original fictional data. All 686 SQL outcomes matched the saved results, including 662 passes and 24 failures. All 12 concurrency outcomes matched and passed. Separate diagnostic queries ran in a disposable instance and rolled back. Docker removed both containers.

The original scenario codes repeat. The numbers 01–24 below identify individual tests in CSV order. Each link goes to the exact SQL. The module number follows the ERD, and the small numbers in the examples refer to [fictional fixture IDs](../db/reference/postgresql-review/fixtures.sql).

- **Backend** means a check on the authenticated request or a database transaction controlled by the service. A transaction commits all its changes together or rolls them back together.
- **PostgreSQL** means database permissions or a database rule that applies across writers.
- **Decision** marks a policy the owner or developer should settle before implementation. The recommendation describes a proposed default.

## Account and family permissions

| ID / scenario | ERD module and table | What the test attempted | Why PostgreSQL accepted it | Who should handle it and why |
| --- | --- | --- | --- | --- |
| [01 · I01](../db/reference/postgresql-review/checks.sql#L139) | 01 Identity · `client`, `account` | Link client 12 to employee account 2. | The account exists and is available. The foreign key checks its ID only. | **Backend + PostgreSQL.** Check the client role when linking and when changing roles. Restrict direct edits so a later role change cannot invalidate the link. |
| [02 · I03](../db/reference/postgresql-review/checks.sql#L169) | 04 Progress · `private_case_note`, 02 Cases · `assignment_change` | Add a note on case 31 as employee 2 while owner 1 is assigned. | Both IDs are valid. The note has no check against the latest assignment. | **Backend.** Derive the author from the session. Require an active owner or current assignee and coordinate the write with reassignment. Old authors keep their attribution. |
| [03 · I03](../db/reference/postgresql-review/checks.sql#L173) | 03 Documents · `submission_review` | Rewrite existing reviewer IDs to client account 3. | The client has a valid account and the test role can edit history. | **Backend + PostgreSQL.** Require an authorised staff reviewer for new decisions and restrict existing reviews to append-only use. Test new reviews and edits separately. |
| [05 · C03](../db/reference/postgresql-review/checks.sql#L245) | 02 Cases · `applicant_access_authorisation` | Grant client 12 access to applicant 42 on client 11’s case. | The applicant and client exist. The unique grant rule only checks duplicate pairs. | **Decision + backend.** Under the current family model, verify main-client identity, documented authority and active applicant status. Decide who records consent and how revocation works. |
| [06 · C03](../db/reference/postgresql-review/checks.sql#L257) | 02 Cases · `case_applicant`, 03 Documents · `evidence_requirement` | Mark applicant 42 removed, then move existing request 54 onto them. | The applicant still belongs to the same case. Removal keeps the row for history. | **Backend.** Lock and check the applicant before assigning new work or changing scope. Recheck indirect links through requirements and retain historical evidence. |

## Case links, documents and deadlines

| ID / scenario | ERD module and table | What the test attempted | Why PostgreSQL accepted it | Who should handle it and why |
| --- | --- | --- | --- | --- |
| [04 · C02](../db/reference/postgresql-review/checks.sql#L237) | 02 Cases · `consultancy_case` | Link case 31 back to case 33, which already points to 31. | The self-link check catches a case pointing directly to itself. Both IDs here differ. | **Decision + backend.** Prefer choosing an existing authorised predecessor at opening and freezing that link. Editable links need a coordinated ancestry check to prevent concurrent cycles. |
| [24 · C02](../db/reference/postgresql-review/catalog-checks.sql#L58) | 02 Cases · `destination_country`, `consultancy_case` | Retire the country and create a new case using its ID. | The country still exists for old cases. | **Backend.** Filter the lookup by `retired_at IS NULL`. Check again under a lock at case creation because retirement can happen after the list loads. Apply equivalent eligibility checks to other retired choices. |
| [07 · D03](../db/reference/postgresql-review/checks.sql#L301) | 03 Documents · `document_submission`, `submission_review` | Append a second acceptance to version 1 after version 2 exists. | The old submission exists and review number 2 is available. | **Decision + backend.** D11 permits re-review. Decide whether staff may correct old versions. For routine review, check the latest usable version under a requirement lock. Keep historical corrections from changing the current result. |
| [09 · W02](../db/reference/postgresql-review/checks.sql#L409) | 05 Work · `case_task` | Set a deadline with zone `Unknown/Example`. | The instant and zone are paired and the text is nonblank. | **Backend.** Validate named zones against an agreed list when saving tasks and appointments. Resolve ambiguous local times before storing an instant. |

## Required first records and consistent history

A child row must point to an existing parent. The reverse rule needs a separate operation. For example, opening a case requires both an applicant and a first stage change. Use a single transaction for each group below and restrict direct writes. If several independent systems later write these tables, consider a controlled PostgreSQL routine.

| ID / scenario | ERD module and table | What the test attempted | Why PostgreSQL accepted it | Who should handle it and why |
| --- | --- | --- | --- | --- |
| [19 · C01](../db/reference/postgresql-review/catalog-checks.sql#L43) | 02 Cases · `consultancy_case`, `case_applicant`, 04 Progress · `case_stage_change` | Open case 34 with neither applicant nor initial history. | The case itself has all required references. | **Backend.** Save case, applicant and opening stage 1 together. Test each missing child separately. Decide whether removing the last active applicant is allowed later. |
| [20 · P02](../db/reference/postgresql-review/catalog-checks.sql#L46) | 04 Progress · `published_progress_update`, `progress_update_revision` | Create publication 64 with no first revision. | The revision checks run only when a revision is written. | **Backend.** Save the publication and revision 1 together so a client-visible entry has content. |
| [21 · W03](../db/reference/postgresql-review/catalog-checks.sql#L49) | 05 Work · `appointment`, `appointment_change` | Create appointment 74 without a schedule record. | The appointment header only identifies the case and optional applicant. | **Backend.** Save change 1 with the booking so every appointment has an initial time and status. |
| [22 · F02](../db/reference/postgresql-review/catalog-checks.sql#L52) | 06 Fees · `case_fee`, `fee_change` | Store a fee of 100 with zero received and no opening history. | Both amounts are valid. The history table has no row to validate. | **Backend.** Lock the case and save the agreement with history entry 1. This also protects two simultaneous first entries. |
| [08 · P01](../db/reference/postgresql-review/checks.sql#L329) | 04 Progress · `case_stage_change`, 02 Cases · `consultancy_case` | Append a move from stage 23 to 22 while the current stage is already 22. | Both stages exist and differ. The previous stage is never compared with the case. | **Backend.** Lock the case, derive the previous stage, reject a stale request and write history plus the current stage together. The original test proves a false predecessor. See the separate drift check below. |
| [10 · F02](../db/reference/postgresql-review/checks.sql#L508) | 06 Fees · `case_fee`, `fee_change` | Claim the prior amount received was zero when it was 50,000, then record 50,001. | Each pair passes the amount limits independently. | **Backend.** Lock the fee, read previous amounts from it, append the change and update the total together. Reject conflicting edits so a receipt cannot silently overwrite another. |

## Audit protection

| ID / scenario | ERD module and table | What the test attempted | Why PostgreSQL accepted it | Who should handle it and why |
| --- | --- | --- | --- | --- |
| [11 · A01](../db/reference/postgresql-review/checks.sql#L520) | 07 Audit · `audit_event` | Make event 81 correct the later event 83, which already corrects 81. | Both IDs exist and differ. The self-link check allows longer cycles. | **PostgreSQL + backend.** Restrict edits and append corrections only to an earlier existing event for the same target. Choose a stable ordering for tied timestamps. |
| [12 · A01](../db/reference/postgresql-review/checks.sql#L528) | 07 Audit · `audit_event` | Rewrite event 81’s action as an unrestricted writer. | The test user has update privileges. | **PostgreSQL.** Give the runtime only required privileges. The sample restricted role already denies audit edits, deletion and truncation. Test the actual runtime role and private notes separately. |

## Notifications and delivery

The five case-mismatch tests change only the case on alerts 91–95 from 31 to 32. Separate foreign keys validate each reference independently. Use one controlled write path that derives the case from the source, rejects a conflicting route case and prevents later changes to source ownership. Recheck eligibility whenever an alert is displayed or sent.

| ID / scenario | ERD module and table | What the test attempted | Why PostgreSQL accepted it | Who should handle it and why |
| --- | --- | --- | --- | --- |
| [13 · N01](../db/reference/postgresql-review/checks.sql#L560) | 07 `portal_notification` · 03 `evidence_requirement` | Attach request 52’s alert to case 32. | Request 52 exists on case 31. | **Backend + PostgreSQL.** Derive the case from the request. Restrict direct case/source edits for all five alert types. |
| [14 · N01](../db/reference/postgresql-review/checks.sql#L564) | 07 `portal_notification` · 03 `submission_review` | Move the replacement alert for submission 56, review 1. | The review pair is valid independently of the case. | **Backend.** Follow review → submission → requirement to identify the case and applicant. Verify the decision still asks for replacement. |
| [15 · N01](../db/reference/postgresql-review/checks.sql#L568) | 07 `portal_notification` · 04 `progress_update_revision` | Move the alert for update 61, revision 1. | The revision identifies an existing publication. | **Backend.** Resolve the case through the publication and check withdrawal before display. |
| [16 · N01](../db/reference/postgresql-review/checks.sql#L572) | 07 `portal_notification` · 05 `case_task` | Move task 71’s alert. | The task ID is valid. | **Backend.** Read the task’s case and visibility, then resolve any applicant scope through its requirement or direct link. |
| [17 · N01](../db/reference/postgresql-review/checks.sql#L576) | 07 `portal_notification` · 05 `appointment_change` | Move the alert for booking 72, change 1. | The booking and change number match each other. | **Backend.** Resolve the case through the booking. Check the latest schedule and cancellation state before sending a reminder. |
| [18 · N01](../db/reference/postgresql-review/checks.sql#L580) | 07 `portal_notification` · 01 `account`, `client` | Redirect alert 91 to unrelated, unactivated account 4. | The recipient account exists. | **Backend.** Verify activation, case ownership, applicant authority and visibility at enqueue, read and send. Test an unrelated active account separately to isolate ownership. |
| [23 · N03](../db/reference/postgresql-review/catalog-checks.sql#L55) | 07 `email_delivery_attempt` | Give alert 91 pending attempts 3 and 4 together after attempt 2 succeeded. | The two attempt numbers differ. Only individual attempt states are checked. | **Decision + PostgreSQL + backend.** Prefer one pending attempt per alert. If approved, enforce it with a partial unique index. Claim eligible work atomically, stop after success and define recovery after an uncertain send. |

## Independent checks and corrections

These observations explain how to interpret the original totals. They sit outside the 24-row count.

| Finding | Evidence and consequence | Recommended follow-up |
| --- | --- | --- |
| The helper can report a false failure | [checks.sql](../db/reference/postgresql-review/checks.sql#L8) compares the expected text directly with `ACCEPT` or a five-character SQLSTATE. I tried a blank country name. PostgreSQL rejected it with `23514`, yet the helper marked `REJECT` versus `23514` as FAIL. All 24 original rows actually returned `ACCEPT`. | In future tests, expect the exact error code and relevant constraint, or check the service result and resulting rows. A successful statement can affect zero rows. Verify row counts. |
| Opening tests stop before commit | The helper forces a rollback after the statement. A rule checked at commit could escape these tests. Case 34 in the retired-country probe also lacks opening children. | Test a complete transaction with one invalid condition at a time. Verify a fresh connection sees no partial writes after failure. |
| The stage test title overstates its evidence | For gap 08, the new stage 22 matches case 31’s current stage. In a separate check I added stage 22 → 23 to case 32 while its current value stayed 22. PostgreSQL accepted that mismatch. | Keep separate tests for a false predecessor and a current value that differs from the latest history. |
| Numbering and delivery have different outcomes | The [concurrent email test](../db/reference/postgresql-review/concurrency.py#L139) passed because attempts had distinct numbers. I counted two pending rows for alert 91 after the race. Its [fixture](../db/reference/postgresql-review/fixtures.sql#L60) already records success. | Test two workers claiming an eligible unsent alert and a separate retry after success. Verify that only one worker can dispatch. |
| The source lookup misses reminders | The candidate permits six alert kinds. The [review view](../db/reference/postgresql-review/workflow-checks.sql#L4) recognises five. After the race, one `appointment_reminder` existed and zero matched the view by kind, ID and change number. | Include both appointment kinds when resolving the booking. Test correct and conflicting cases for the reminder kind as well. |
| Task and appointment validation overlap | PostgreSQL accepted `Unknown/Example` on appointment 72. It also accepted task 71 assigned to the client while hidden from them. Visibility is a provisional policy. | Reuse zone validation for appointments. Decide whether hidden client tasks represent drafts or should be rejected. |
| Some tests combine concerns | Gap 03 edits all reviewers. Gap 06 changes an existing request. Gap 12 only updates an audit action. Gap 18 mixes lack of activation with wrong ownership. The [sample role checks](../db/reference/postgresql-review/workflow-checks.sql#L119) demonstrate limited privileges. | Add separate create, edit and access tests for each future feature. Include positive examples for authorised users so an overly restrictive implementation cannot pass by denying everyone. |

## Decisions before implementation

1. **Phase 00** — Keep the original test bundle intact. Use explicit, verifiable expectations in the active tests. Check active, retired and empty country lists. The API account needs read access to countries and the minimum schema-version information.
2. **Before the first migration** — Decide whether to enforce one pending attempt in PostgreSQL. Review provisional ERD rules such as live grants, allowed codes, file limits and fee precision. Record each accepted change and its effect on the test suite.
3. **Before each write feature** — Agree who can grant family access, whether prior links can change, whether historical reviews can be corrected, and how to recover interrupted email delivery. Test the actual runtime permissions and transactions for that feature.

[Original scenario interpretations](../db/reference/postgresql-review/scenario-review.md) · [Guarded notification examples](../db/reference/postgresql-review/transaction-checks.sql#L24) · [First replay](00.2.1-postgresql-replay.md)
