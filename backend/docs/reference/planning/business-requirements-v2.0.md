# **Consultancy Portal**

## Business requirements & design decisions \| Version 2.0 \| 30 November 2026

## **01 / The business and what it needs**

The consultancy is a small Pakistan-based visa consultancy with an owner and one employee. It helps people with study, work, visit and other visas, mainly for the UK and European countries. Most communication and work currently take place through WhatsApp. Clients repeatedly ask for progress updates, send documents and wait for instructions. The portal is intended to make that work easier to organise and reduce unnecessary enquiries.

We are building one responsive website for clients and staff. Clients mainly use Android phones; staff mainly use laptops. The client should be able to sign in, see their own cases, understand progress, find out which documents or actions are outstanding, upload evidence, receive feedback, see appointments and view their consultancy fee balance. Staff should be able to register clients, manage cases, organise evidence, review files, publish updates, manage work and record fees. The owner should be able to oversee the business and manage staff access.

A client contacts the consultancy and agrees the service outside the portal. Staff register or find the client, create a case and invite the main client to activate an individual account by email. A returning client uses the same account for new cases. An individual case involves one applicant; a family case involves several applicants under one main client account. Each case has its own reference, destination, visa type, progress, staff assignment and fee. Each applicant can have their own evidence and visa outcome. Shared evidence can belong to the whole case.

Staff create a checklist manually or copy a reusable template, and customise it for the case or applicant. Clients select, preview and confirm a file; staff review that specific upload, accept it or ask for a replacement with feedback. A new version must be reviewed again. Staff publish progress, keep private notes, track tasks and appointments, and record the outcome when the authority makes a decision. If work continues or a new visa application is needed, preserve the previous records rather than delete them.

The portal records the optional agreed consultancy fee and cumulative amount received outside the system. It calculates the outstanding balance and payment status. It does not take payments, provide accounting, submit applications to authorities or give automated visa advice. Portal and email alerts will help clients know when to check their account.

**This is the working product baseline for schema design. The student has agreed the direction; stakeholder validation and production approval remain outstanding. No real client data may be used in development or demonstrations.**

# **02 / Requirements at a glance**

## Complete functional scope before choosing any database tables

R \= required V1 product scope from v1.3 or the student's updated direction. D \= working design decision or recommended default for the draft; not a stakeholder-approved rule. O \= open or deferred. Reported business facts are not independently verified. IDs are stable references for design and testing.

## **Core V1 requirements**

R01 — One responsive website for clients and staff, Android-friendly for clients, laptop-friendly for staff; clear language and simple navigation.

R02 — Secure individual accounts, invitation/activation, sign-in, recovery, role-based access and disabling accounts; no public registration.

R03 — Register and find clients; reuse their identity and account for multiple cases; no application without a main client.

R04 — Manage individual and family cases; unique case references, main contact, applicant records, country, visa type, assigned staff, dates, progress and outcomes.

R05 — Owner oversight, staff account management and reassignment; clients may access only their own authorised cases; staff access must follow the agreed permission rules.

R06 — Record flexible internal stages, on-hold/cancelled work, official outcomes and dated change history. Preserve previous cases and outcomes.

R07 — Reusable checklists and editable case/applicant requirements; allow shared evidence, additional requests and one current file per requirement.

R08 — Private uploads with preview/confirmation, retry on failure, version history, specific submission reviews, replacement feedback and review reversal.

R09 — Publish progress and preserve its timeline; never expose staff notes or unpublished internal work to clients.

R10 — Case-related tasks, follow-ups, client-visible actions, deadlines and appointments; track responsibility, instructions, completion and visibility.

R11 — Optional consultancy fee per case; staff-only edits, cumulative external receipts, same calculated balance/status for staff and client, authorised corrections.

R12 — Role-appropriate dashboards, basic portal notifications and email alerts for relevant events; no external visa-status automation.

R13 — Record important actions, actors, affected records and times; preserve historical references on staff departure.

R14 — Validate input and file access, keep data private, test authorisation, and establish retention, recovery and backups before real-data use.

## **Outside V1**

Online payments, accounting, automated receipts/refunds, WhatsApp automation or chat import, live chat, native apps, AI immigration advice, automatic embassy updates/submission, recruitment/job listings/placement, pre-sale enquiry tracking, route-specific automation and SMS integration initially. Reusable checklists and basic family cases are now IN scope, superseding v1.3. Complex family account delegation, shared editing assignments and multi-currency accounting are not initial features.

# **03 / Business context and workflow**

## Reported facts, product objectives and the normal journey

Reported: one owner and one employee; company registration reported by the owner; owner delegates design to the student, knows the portfolio purpose and accepts USD 50–80 per month in principle. The delivery target is end of February 2027 with mid-March contingency. Actual visa-route mix, volumes, workload and savings are unknown. Registration type, relevant licences, hosting costs and publication rights are not verified.

## **Normal business journey**

**Enquiry & agreement → Client registration → Case setup → Evidence collection**

**Preparation → External submission → Awaiting decision → Decision & closure**

1\. Enquiry: client contacts the consultancy, commonly via WhatsApp. Service and fee agreement occur outside the portal. No pre-sale enquiry tracking in V1.

2\. Onboarding: staff search for an existing client or register a new one, create a case, add applicants, assign responsibility, optionally record the fee and invite the client if needed. Staff can prepare a case before the client activates their account.

3\. Document collection: staff create evidence requirements from scratch or copy a checklist; client or authorised staff upload confirmed files; staff review and request replacements until satisfied.

4\. Preparation: staff prepare the application externally, manage tasks, deadlines, appointments and extra evidence.

5\. Submission: staff record the relevant submission date and progress, then publish a client-facing update when appropriate. The portal does not submit to immigration authorities.

6\. Awaiting decision: staff record updates, interviews, further evidence requests and relevant dates. Additional evidence can be requested after submission.

7\. Decision and closure: record applicant outcome(s), send final instructions, settle remaining work and close the consultancy case. A refusal does not automatically close the case. On-hold, cancellation, administrative reopening and fresh applications are supported as described below.

## **Measure success**

Expected benefits are hypotheses: fewer repetitive update calls, fewer missing or unclear documents, shorter review delays and lower staff effort. Pilot fictional study, work, visit and family cases first; measure update calls per case, document completion/review time and staff effort during an approved limited pilot.

# **04 / Accounts and clients**

## R02–R03 \| Identity, contact information and account lifecycle

## **Account and client responsibilities**

An account identifies someone who signs in; a client is the main customer/contact for one or more cases. Keep these concepts separate in the logical design even if implementation choices differ. Use one individual account per owner, employee or portal client and one role per account for V1. Never allow users to choose their role at login or share credentials.

D01 — Client registration captures full name, contact phone, email for account invitation, unique system-generated client reference and optional preferred language. Phone numbers may be shared and must not be treated as a unique person identifier. Normalise contact details for searching; staff check name, phone, email and reference before registering a new client. Do not automatically merge records merely because a phone matches.

D02 — Email login and recovery. Each login email must be unique using the chosen authentication provider's normalisation rules; verify ownership. Staff register the client and open a case before or during invitation. The case can exist while the account is not yet activated. Record invitation/activation state, support resending and secure expiring invitations, and reset access through verified email. Phone is a contact method; SMS login/recovery is deferred. If a client lacks a usable email, staff can manage the case offline until an approved alternative is agreed; do not share another person's login.

D03 — Owner creates or disables staff accounts. Disabling removes access and revokes sessions; retain the account identity for historical references. Never store plaintext passwords; use a trusted authentication solution. Account access state and invitation state are different concepts.

## **Information the design must represent**

Account identity, email/login identity, role, invitation/activation, access state; client name, contact details, internal reference, preferred language if used, account association; actor references for creation and important changes. Exact authentication provider, invitation fields and minimum applicant identity fields are not yet chosen.

## **Acceptance examples**

A returning client can open another case using the same account. Staff can create a checklist while a new client has not activated their account. Two different clients may share a phone. Duplicate login emails cannot create two independent accounts. An unauthenticated or disabled account cannot access protected records.

**Open: owner to confirm email availability, duplicate handling, required contact fields and any genuinely needed alternative activation method. Do not collect passport numbers or bank details as ordinary profile fields without a justified need.**

# **05 / Cases, applicants and staff access**

## R04–R05 \| One case can include several people

## **Case structure**

A case is a unit of consultancy work, not necessarily one official visa application. An applicant is a person whose visa is being handled. The main client is the customer/contact and may also be an applicant; the payer does not automatically need to be an applicant. Every case must belong to a main client. A client may exist before a case and may return for several cases.

D04 — Individual case: one applicant. Family case: multiple applicants under one main client account, such as a parent and two children. Add case-specific applicant details, relationship to the main contact where needed, individual checklist/evidence and individual outcome. Shared requirements may belong to the case rather than one applicant. One overall case stage, current assignment and optional fee are sufficient initially. Do not require dependants to have accounts.

The main contact may see only family information they are authorised to access. Do not assume payment or family relationship alone grants authority to see another adult's documents. Confirm consent/authority and rules for minors before live use. For the draft, only explicitly authorised applicant material is client-visible; otherwise keep it restricted. Exact identity fields and mixed family outcomes need validation.

D05 — No application without a client; keep enquiries outside the system. New cases normally default to the creator as current assignee (owner or employee), but may be temporarily unassigned. Owner alone can reassign or assign an unassigned case. An employee may see unassigned summaries and create a new case; editing an existing unassigned case requires assignment or owner action.

D06 — One current responsible staff member per case, with owner oversight. Employee may see all case summaries (minimal operational information, not private files or notes); full management and sensitive details restricted to assigned cases. No many-to-many shared editing assignment in V1. Record assignment changes with actor and time.

## **Information the design must represent**

Unique case reference, main client, individual/family indicator or equivalent rule, destination, visa type, current stage, responsible staff, relevant dates, applicant identity and outcome, and possible prior-case link for fresh applications. Country and visa type are independent categories, not a separate system per route. Treat individual/family cardinality and shared versus applicant-specific evidence as business rules, not merely UI labels.

**Open: owner to validate real family workflow, consent/access, case-level versus applicant-level submissions/dates and outcome aggregation. The draft will not invent an official visa procedure.**

# **06 / Permissions and security boundary**

## R05, R14 \| Working policy for V1; confirm before production

A role says what kind of user someone is. Assignment or client ownership says which specific records they can access. Every protected operation must check both role and record-level authorisation, including downloads and direct URLs.

`ACTION                         OWNER          EMPLOYEE          CLIENT`

`Register/invite clients        Yes            Yes               No`

`Create case                    Yes            Yes               No`

`View case summaries            All            All (limited)     Own`

`View/edit full case details    All authorised Assigned          Own, view only`

`Assign/reassign                Yes            No                No`

`Set requirements/templates     Yes            Assigned*         No`

`Upload files                   Yes            Assigned          Own authorised`

`Review/replace/invalidate      Yes            Assigned          No`

`View fee summary               All authorised Assigned          Own`

`Edit/correct fee               Yes            Assigned          No`

`Private notes/staff tasks      Yes            Assigned          No`

`Publish progress/appointments  Yes            Assigned          Own, view only`

`Manage staff accounts          Yes            No                No`

`Business-wide reporting        Yes            No                No`

\*Assigned applies to case-specific requirements. Proposed shared checklist templates may be created/edited by authorised staff; the owner can oversee and retire them. Client-facing actions and appointments are view-only, apart from uploading requested evidence. Clients cannot change case status, edit fees, review files or manually complete tasks. The owner's access is still subject to lawful/authorised processing.

## **Departure and reassignment**

Disable the staff account, revoke active sessions and reassign current work. Keep historical creator, reviewer, uploader, author and audit references unchanged. Do not cascade-delete cases or history. Existing unassigned cases may require owner action before employee management.

## **Security tests**

Client A cannot see Client B's case, files, feedback, fees or timeline by changing a URL or ID. An employee can see an unassigned summary but not retrieve its private documents. A disabled staff account cannot access a file via a previous session. Client visibility must be enforced by the server/database, not just hidden UI controls.

**D07 — This matrix resolves the student's request for broad staff visibility using least privilege. Exact summary fields, employee fee authority, family access and exceptional access must be validated by the business.**

# **07 / Case stages, outcomes and history**

## R06 \| Separate consultancy progress from authority decisions

## **Internal progress**

**Opened → Document collection → Preparation → Submitted**

**Awaiting decision → Decision received → Closed**

On hold and cancelled must be supported. These are candidate stages, not an official visa process. D08 — Staff may skip stages or move backwards if needed; record each meaningful change with previous/new stage, actor and time. A closed case may be reopened for administrative work or correction. Do not treat the illustrated sequence as mandatory.

## **Official outcomes**

Record approved, refused or withdrawn as applicant-level outcomes (unset while no decision). Keep internal cancellation separate from an official withdrawal; confirm how the business uses those words. For a family case, different applicants may have different results; the overall stage is not an automatic claim that every applicant has been approved. Do not invent a single family outcome where results differ.

A new official application following refusal should normally receive a new case/reference, optionally linked to the previous one, so old evidence, fees and outcome survive. Reopen the existing case only for continued work on that same case or correction. A unique primary key does not prevent the same client from having another case. Never delete old cases simply to create new ones.

## **Dates and history**

Capture case opened/created time, relevant submission and decision dates, closure/reopening and stage-change timestamps; exact route-specific dates remain open. Use timestamps for actions and date-only values where no exact time is needed. Retain actor and change history. If storing both current stage and history, update them consistently; use transactions during implementation.

## **Progress publication**

D13 — Staff manage internal stages and manually publish client-facing status and messages. Client sees the latest published stage and full published timeline, not unpublished internal changes. Keep author, case, publication time and relevant stage/message. Staff may correct or withdraw published updates; retain important edit/withdrawal history internally. Private notes have case, author, text and time and are never returned to clients.

**Open: exact stage and outcome vocabulary, date requirements, reopening rules, whether specific family-member progress needs its own status, and permitted correction/withdrawal details. Acceptance of evidence is not a visa decision.**

# **08 / Checklists and evidence requirements**

## R07 \| Reusable templates without losing case-specific control

## **Reusable checklist templates**

D09 — V1 includes reusable checklists. Staff may create a named template with a set of evidence items, then copy selected items into a new case or applicant checklist. No complex country/visa-route-specific automation is required. Maintain a small set of country and visa-type choices independently, with authorised changes as needed. Template items are starting points, not official visa guidance.

**Template → Copy items into case or applicant → Customise checklist**

Once copied, each requirement belongs to that particular case or applicant. Editing or retiring a template must not silently modify existing case checklists. Staff may add, edit or retire requirements as work evolves, even after external submission. Preserve history when an item has submissions or reviews; do not remove evidence records merely because a template changed.

## **Case-specific evidence**

A requirement represents what staff are asking for, such as a passport, academic certificate, bank statement or employment evidence. Actual evidence requirements vary by route and must be determined by the consultancy. A requirement belongs to a case and may be scoped to one applicant in that case; shared evidence can be case-level. Never allow a requirement to point to an applicant from a different case.

D10 — One current file per requirement. When several documents are needed (e.g. three statements or original and translation), staff create separate labelled requirements. Each requirement can have successive submissions. A requirement with no current received file is not uploaded. A file that has been confirmed and received but not reviewed is awaiting review.

## **Example (fictional)**

`Family case F001`

  `Shared checklist: shared financial evidence`

  `Applicant A: passport, academic certificate`

  `Applicant B: passport, birth certificate`

  `Applicant C: passport`

Template and copied checklist are separate business concepts; template versions, exact ordering and naming are implementation decisions. The ERD must represent the copied requirement's ownership and the link to successive submissions, whether or not a source template reference is retained.

**Open: confirm template management authority, which requirements can be shared, originals/translations handling and rules for retiring a requirement with existing files.**

# **09 / Uploads, reviews and file history**

## R08 \| The central two-way document workflow

**Select / preview file → Confirm upload → Awaiting review**

**Accept OR request replacement with reason → New submission → Review again**

D11 — Clients select and preview a file before confirming. A cancelled preview is not a received submission. After a successful confirmed upload, staff see it awaiting review. If upload fails or is interrupted, allow retry without recording successful receipt. Authorised staff can upload on behalf of a client; record the actual uploader.

A review records the exact submission/version, reviewer, decision, timestamp and feedback. Accept means suitable for consultancy review, not approval by an immigration authority. Replacement requires a clear, non-blank reason. Clients cannot overwrite a confirmed or accepted file unilaterally; staff request replacement or invalidate the incorrect upload. A replacement always creates a new submission ID and returns to review.

Staff can review a submission again or reverse acceptance. Record a new decision/event rather than overwrite prior review history. Keep an unambiguous current submission and current review result; older results remain traceable. Prevent an old or invalidated review from accidentally accepting a newer file.

## **File information and access**

D12 — Keep file contents in private storage and store metadata/reference in the database: original file name, storage key, size, content type, uploader, upload time and requirement association, with appropriate validation/state. Initial proposed formats PDF/JPG/JPEG/PNG; maximum 15 MB per file. Verify these limits with real business needs before production. Validate content, size and upload safety; apply malware controls. Never use a public link as authorisation.

Staff may invalidate/remove an incorrect upload from current use; preserve submission and review traceability. Clients see the current authorised file and relevant feedback by default; staff may access historical versions only when authorised and retained. Physical deletion follows approved retention and privacy rules; do not promise indefinite storage. The draft can distinguish invalidated or purged content from historical metadata without falsely implying a file still exists.

## **Acceptance examples**

A blurry passport version 1 receives replacement feedback. Version 2 is a different submission, awaiting review even if version 1 was accepted. Reviewing version 2 does not change the history of version 1\. A failed upload never satisfies a requirement. New evidence can be requested after submission. A user cannot access another applicant's file without authority.

**Open: file retention periods, accepted file limits, exact deletion/invalidation policy, how to handle simultaneous review/replacement, and whether review feedback remains visible after a file is removed.**

# **10 / Work management and communication**

## R09–R10, R12 \| Progress, tasks, appointments and notifications

## **Tasks, follow-ups and appointments**

D14 — Staff create case-linked tasks, follow-ups, deadlines and appointments. Capture title, responsible person, due date or scheduled time, instructions, completion/cancellation and visibility. Tasks may be assigned to staff or represent client actions. Clients can see relevant appointments and outstanding actions but cannot mark them complete manually; staff record completion, and document actions can be satisfied via upload/review. Distinguish an internal staff task from a client-facing instruction.

Appointments are a distinct business concept with scheduled time, status and instructions. Staff can reschedule or cancel, and important changes must be traceable. Keep time-zone handling clear for Pakistan and destination-country appointments. Overdue is normally calculated from due time and completion state. Exact reminders, rescheduling history and whether tasks/appointments share a table remain design decisions.

## **Notifications**

D15 — Use basic in-portal alerts with read/unread state, plus email alerts for meaningful events: new client-visible requirements, replacement requests, published progress and relevant appointments or changes. Recipient must be authorised for the affected case. Email should contain only a generic prompt to sign in, not private visa details, documents or sensitive feedback. Record delivery failures appropriately; a failed email must not undo a valid portal action. SMS and WhatsApp automation deferred.

## **Dashboard information**

Owner: business-wide cases and activity, case counts by visa type, recorded fee totals (not accounting), staff oversight. Employee: assigned active cases, pending reviews, missing documents, upcoming appointments, overdue work, plus limited case summaries. Client: own authorised cases, published status/timeline, outstanding actions, accepted requirements, relevant appointments and fee balance.

Dashboards are mainly queries over existing business information; do not create separate source-of-truth records merely to display a dashboard. Notification triggers and exact delivery retry policy can be refined while building.

**WhatsApp remains for enquiries and support. No automatic embassy updates, live chat or chat imports. Client-facing messages and private staff notes must stay separated by enforced visibility.**

# **11 / Consultancy fees and audit**

## R11, R13 \| Simple amounts and reliable history

## **Fee rules**

D16 — Optional per-case consultancy fee, including family cases as one overall agreed fee initially. PKR only for V1 (record currency if useful for future clarity). Staff record the agreed amount and cumulative amount actually received outside the portal; only authorised staff (owner and assigned employee) can enter or correct amounts. A client has read-only access to the same summary.

Use exact decimal amounts, non-negative values and a proposed no-overpayment rule. Zero fee is allowed; a zero fee is not the same as an unset fee. Fee revisions and authorised corrections must be recorded with actor/time and previous/new values. Refund processing and third-party accounting are outside V1; handling of refunds, overpayment exceptions, third-party charges and revised fees below amounts already received must be confirmed before live use.

`Agreed fee: PKR 150,000    Received: PKR 50,000`

`Outstanding: PKR 100,000   Status: partially paid`

Balance \= agreed minus received. If no fee recorded, balance/status are unset. For a recorded positive fee, received \= 0 means unpaid, 0 \< received \< agreed means partially paid, and received \= agreed means paid. For a recorded zero fee, proposed display is 'paid / no fee due' with zero balance; confirm wording. Avoid independently editable balance/status that can contradict the amounts.

## **Audit and traceability**

D17 — Record important actions with actor, affected record, action and timestamp. Preserve stage changes, reviews/reversals, file invalidation, staff reassignments, fee changes, account/access changes and sensitive file access. Use purpose-specific histories where required; avoid logging the same event redundantly without reason. Audit should be protected from ordinary client access or unauthorised edits.

Do not store passwords, file contents, access tokens or unnecessary personal data in logs. Preserve historical actor references when staff leave. Confirm retention, access-audit scope and correction policy before real use.

**The fee tracker is not a payment gateway or financial ledger. No automated receipts, refunds, invoice accounting or external payment integration.**

# **12 / Exceptions and acceptance checks**

## Scenario-based requirements for reviewing the eventual schema

T01 — Returning client: one existing account, new case with its own reference, evidence and fees; no mixing of cases.

T02 — Client not activated: staff can create and prepare a case; client access begins only after secure activation.

T03 — Family case: main client, multiple applicants, applicant-specific and shared evidence, potentially different outcomes, authorised visibility only.

T04 — Unassigned case: owner can assign it; employee can see limited summary, not sensitive data until authorised.

T05 — Reassignment: current assignee changes; previous reviews, messages and audit actors remain unchanged; departing employee's access and sessions revoked.

T06 — Reusable checklist: copying into two cases creates independent requirements; later template edits do not change either case.

T07 — Missing/blurry file: requirement remains missing until received; replacement request requires feedback; confirmed new version returns to review.

T08 — Interrupted upload: retry succeeds without falsely marking receipt or creating an accepted file.

T09 — Review reversal: prior decision retained, new decision recorded against the exact file, current state reflects valid latest review.

T10 — Client changes URL/ID: access denied for another case, applicant or file; private notes and unpublished stages never appear.

T11 — Refusal and retry: outcome stays distinct from closure; fresh application has a new case/reference without deleting old history.

T12 — On hold/cancelled/reopened: preserve stage and change history; additional evidence may still be requested when appropriate.

T13 — Fee error: authorised staff correct amount with history; client and staff see identical derived balance/status; no negative or invalid amounts.

T14 — Forgotten password: secure recovery without disclosing case data; disabled accounts cannot regain access through reset alone.

T15 — Appointment changed: staff update/reschedule, client sees authorised current appointment, notification reflects change; internal tasks remain private.

T16 — File removal: invalidated file is no longer current; history remains traceable, content deletion obeys approved retention.

**These checks define expected behaviour, not SQL test scripts. Use them to review the logical model and later implement automated integration/access tests.**

# **13 / Decision log and remaining questions**

## Traceability to the completed pre-schema questionnaire

The following D decisions are accepted as working draft directions through the student's answers and approval to consolidate the plan. They are not evidence of stakeholder validation. Q numbers refer to the 18-question completed questionnaire.

Q01 → D01: email login, shared phone allowed, minimal profile and duplicate search. Recommended details.

Q02 → D02: email invitation/reset agreed; case before activation recommended; phone fallback deferred.

Q03 → D03: individual roles, invitation-only registration and staff offboarding agreed.

Q04 → D04: family case under one main account agreed; applicant model, shared evidence and per-applicant outcome recommended.

Q05 → D05: no case without client, no pre-sale enquiries agreed.

Q06 → D06: creator default, optional assignment, owner reassignment and broad summary visibility; full access restricted as recommended.

Q07 → D07: client view/upload only agreed; revised access matrix recommended.

Q08 → D08: flexible stages agreed; retain old history and new case for fresh official application recommended instead of deletion.

Q09 → D09: reusable checklists agreed, no route-specific automation; copy and customise.

Q10 → D10: one current file per item agreed.

Q11 → D11: re-review/reversal and preview-confirm flow; confirmed file replacement controlled by staff.

Q12 → D12: staff remove incorrect uploads agreed; initial types/15 MB and visibility/retention recommendations.

Q13 → D13: manually published progress, full published history and private notes recommended.

Q14 → D14: case-related tasks and appointments agreed; staff-controlled completion and rescheduling recommended.

Q15 → D15: alerts agreed; portal and email first, defer SMS.

Q16 → D16: one currency, zero/revised fee and authorised staff corrections; PKR and no overpayment recommended, refunds open.

Q17 → D17: important action histories agreed; sensitive file access audit recommended.

Q18 → D18: safeguards and production gates below; delegated engineering recommendations, not legal or owner approval.

**Do not interpret an unanswered question or a recommended default as a verified business fact.**

# **14 / Open items and production gate**

## D18 \| What still needs validation and who owns it

## **Before finalising affected schema areas**

Owner \+ student: validate real family cases, main contact authority and consent, minimum applicant identity, case/applicant submission dates and mixed outcomes; exact assignment and summary visibility; identity fields, email availability and duplicate-client handling; stages, reopening and closure rules; accepted-file replacement, file formats/sizes, originals/translations and older version handling; template authority; fee timing, currency/zero fee, refunds, overpayments, third-party charges and revisions; task/reminder and notification needs. Draft using D decisions, but flag changes rather than hard-code unknowns.

## **Before any real data is used**

Owner \+ student, with qualified advice where appropriate: confirm applicable privacy/legal duties, consent, access to adult/minor applicant information, retention/deletion, company registration and applicable licences, hosting region/data transfers, incident response, data/code ownership, domain and billing, support responsibilities and portfolio publication permission. The reported company registration does not establish licensing or compliance.

Student: implement secure authentication and recovery, session revocation, record-level authorisation, private file storage, upload validation and malware controls, secure secret handling, minimal logging, backup/restore and tested recovery. Establish retention and deletion procedures, security tests and access review. Use fictional data only until the business approves the pilot and safeguards are established.

Budget is USD 50–80/month in principle, not a guaranteed provider quote. Hosting and exact technology stack are not committed. Start with a small approved pilot only after safeguards and owner sign-off; assess actual costs and outcomes.

## **Explicit exclusions from development and portfolio**

Never upload real passports, bank statements, private WhatsApp chats, credentials or client records to AI tools or demonstrations. Use synthetic cases, sample files and invented names. Obtain explicit business publication permission and avoid exposing private operational details.

**Production readiness is a separate milestone. A correct ERD or working demo does not establish legal compliance or permission to use real personal data.**

# **15 / Database design handover**

## One canonical data model, several Draw.io views

This document defines business needs and the current design direction, not prescribed SQL tables. Start with conceptual entities and responsibilities, then logical attributes, keys, relationships and cardinalities. Review normalisation, access boundaries and scenarios T01–T16 before choosing PostgreSQL types, constraints, indexes and migrations. PostgreSQL is the proposed relational database; hosting/auth/storage providers remain undecided.

## **Draw.io organisation**

00 — Master ERD: all logical entities, keys and relationships, grouped by business area.

01 — Identity & access: accounts, clients, roles and relevant case references.

02 — Case management: main clients, cases, applicants, country/type, assignments and outcomes.

03 — Documents: templates, copied requirements, case/applicant scope, submissions, reviews and actor references.

04 — Progress: current stage, history, published updates and private notes.

05 — Work management: tasks, deadlines, appointments and responsible people.

06 — Fees: optional fee information, calculations and change history.

07 — System activity: audit, notifications and relevant cross-area references.

Use one schema.drawio file with multiple pages. Each detail view is a projection of the same canonical logical model, not a separate database or independent design. Show external entities as reference boxes where useful. Keep names, identifiers, attributes, cardinalities and optionality consistent across pages. Use a legend for PK/FK/unique, proposed/open rules and cross-area references. Check every master relationship against its detailed view.

## **Working files and sequence**

`docs/business-requirements.md   canonical V2 baseline`

`docs/design-decisions.md        incremental decisions / owner validation`

`database/conceptual-design.md   entity responsibilities and rules`

`database/logical-design.md      attributes, relationships and constraints`

`database/schema.drawio         master ERD + detailed pages`

`database/schema.sql            after review; migration strategy later`

Maintain the Markdown requirements in Git as the working source of truth. Update the readable Google Doc when publishing a new baseline. Do not create SQL or commit to exact tables before reviewing the conceptual and logical model. Use fictional records to test edge cases; document changes and unresolved items.

## **Source baseline**

Business Requirements & Decision Baseline v1.3, 27 November 2026 (pp. 1–10); completed Pre-Schema Decision Questionnaire Q01–Q18; agreed consolidation plan, 30 November 2026\. This version supersedes v1.3 for draft design where decisions differ; retain older sources for traceability. No independent stakeholder or legal verification has been performed.

