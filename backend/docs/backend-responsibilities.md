# Database rules by backend phase

The IDs match the [original gap review](database-gap-review.md). PostgreSQL rejects the eight entries marked **Database** in the active suite. The 16 other original probes are still run and reported as **Deferred**. Two additional probes track current stage drift and hidden client tasks. Replace the corresponding deferral with a service test when its workflow is implemented.

| Phase | Gap IDs | Enforcement and acceptance test |
| --- | --- | --- |
| 00 · Country lookup | 24 | Return active countries only. Test both active fixtures, the retired fixture and an empty result. Phase 02 rechecks eligibility at case opening. |
| 01 · Identity | 01 | **Database.** Linking an employee account or changing a linked client account to an employee is rejected. The race suite tests a concurrent link and role change. |
| 02 · Cases and applicants | 02 | Derive author from the session. Deny an unassigned employee and verify the owner and current assignee can write. Preserve historical authorship across reassignment. |
| 02 · Cases and applicants | 04 | Resolve permitted predecessors at case opening. Test a cycle and an unrelated case. If edits are supported, serialize ancestry checks. |
| 02 · Cases and applicants | 05 | Verify documented authority before a family grant. Test unrelated clients, valid grants and revocation. |
| 02–03 · Applicant and evidence scope | 06 | Check active applicant status on direct and requirement-scoped work under the same lock used for removal. Keep previous evidence readable for authorised users. |
| 02 · Case stages | 08 | Change current stage and append history in one transaction. Reject stale predecessor and test that the stored stage matches the latest entry after a race. |
| 02 · Case opening | 19, 24 | Create case, first applicant and first stage together. Exercise each missing child independently and reject a newly retired country while preserving historical references. |
| 03 · Documents and reviews | 03, 07 | Check reviewer role and assignment. Append new review decisions to the exact usable version. Reject stale routine reviews and prevent a historical correction from accepting the current file. |
| 03 · Published progress | 20 | Save a publication and its first revision atomically. Verify a failed first revision leaves no header. |
| 04 · Work management | 09 | **Database.** Named zone checks apply to deadline and appointment writes. Resolve ambiguous local times in the backend. Confirm hidden-client task policy before testing visibility. |
| 04 · Appointments | 21 | Save the booking and first scheduled change atomically. Test rollback and concurrent rescheduling. |
| 04 · Fees | 10, 22 | Save the fee and initial history together. Derive previous totals inside the transaction. Test concurrent receipts and rollback. |
| 05 · Audit | 11, 12 | Append corrections to earlier events for the same target. Test a future target, cycle and edits under the actual writer role. Phase 00 runtime already lacks write and truncate access. The privileged-counterexample tests remain deferred. |
| 05 · Notifications | 13–17 | **Database.** Resolve each alert source to its case, including reminders, and protect source ownership once referenced. Backend rechecks scope and visibility at enqueue, read and dispatch. |
| 05 · Notifications | 18 | Check activation and current case and applicant authority. Test an unrelated activated recipient, revoked access and an authorised recipient. |
| 05 · Delivery | 23 | **Database.** Allow at most one pending attempt per alert. Worker tests must still cover claiming, retries after success, interrupted dispatch and provider idempotency. |

The reviewed candidate’s provisional data rules stay as the starting point. Confirm any feature-specific policy that changes permissions or behaviour before using it in that workflow.
