# Physical ERD verification

| Result | Check | Detail |
|---|---|---|
| PASS | Eight pages, same names and order | 00 — Master ERD, 01 — Identity & Access, 02 — Cases & Applicants, 03 — Documents & Reviews, 04 — Progress & History, 05 — Work Management, 06 — Consultancy Fees, 07 — Audit & Notifications |
| PASS | [00] every original cell still present (936) | [] |
| PASS | [00] original labels, key marks, notes and titles unchanged | [] |
| PASS | [00] original parents, edge ends and metadata unchanged | [] |
| PASS | [00] original styles (colours, arrows, cardinality) unchanged | [] |
| INFO | [00] 1..* transaction notes added to empty note cells | m-s02-applicant-case_id-c2, m-s06-change-case_id-c2, m-s04-change-case_id-c2, m-s04-revision-update_id-c2, m-s05-change-appointment_id-c2 |
| PASS | [01] every original cell still present (149) | [] |
| PASS | [01] original labels, key marks, notes and titles unchanged | [] |
| PASS | [01] original parents, edge ends and metadata unchanged | [] |
| PASS | [01] original styles (colours, arrows, cardinality) unchanged | [] |
| PASS | [02] every original cell still present (210) | [] |
| PASS | [02] original labels, key marks, notes and titles unchanged | [] |
| PASS | [02] original parents, edge ends and metadata unchanged | [] |
| PASS | [02] original styles (colours, arrows, cardinality) unchanged | [] |
| INFO | [02] 1..* transaction notes added to empty note cells | s02-applicant.case_id-note |
| PASS | [03] every original cell still present (224) | [] |
| PASS | [03] original labels, key marks, notes and titles unchanged | [] |
| PASS | [03] original parents, edge ends and metadata unchanged | [] |
| PASS | [03] original styles (colours, arrows, cardinality) unchanged | [] |
| PASS | [04] every original cell still present (171) | [] |
| PASS | [04] original labels, key marks, notes and titles unchanged | [] |
| PASS | [04] original parents, edge ends and metadata unchanged | [] |
| PASS | [04] original styles (colours, arrows, cardinality) unchanged | [] |
| INFO | [04] 1..* transaction notes added to empty note cells | s04-change.case_id-note, s04-revision.update_id-note |
| PASS | [05] every original cell still present (184) | [] |
| PASS | [05] original labels, key marks, notes and titles unchanged | [] |
| PASS | [05] original parents, edge ends and metadata unchanged | [] |
| PASS | [05] original styles (colours, arrows, cardinality) unchanged | [] |
| INFO | [05] 1..* transaction notes added to empty note cells | s05-change.appointment_id-note |
| PASS | [06] every original cell still present (109) | [] |
| PASS | [06] original labels, key marks, notes and titles unchanged | [] |
| PASS | [06] original parents, edge ends and metadata unchanged | [] |
| PASS | [06] original styles (colours, arrows, cardinality) unchanged | [] |
| INFO | [06] 1..* transaction notes added to empty note cells | s06-change.case_id-note |
| PASS | [07] every original cell still present (208) | [] |
| PASS | [07] original labels, key marks, notes and titles unchanged | [] |
| PASS | [07] original parents, edge ends and metadata unchanged | [] |
| PASS | [07] original styles (colours, arrows, cardinality) unchanged | [] |
| PASS | Master relationships identical to the logical baseline (ends, key rows, both cardinalities) | [] |
| PASS | Every master relationship appears on a module page and vice versa | [] |
| INFO | Relationship count | 60 distinct drawn relationships on the master (one is the external provider link) |
| PASS | Every table row: 6 cells laid out edge to edge; rows stacked; table height = header + rows | [] |
| PASS | Every row on all 8 pages: type, NN/NULL and default equal candidate.sql (reference boxes included) | [] |
| PASS | (P) markers and amber cells exactly match the provisional list | [] |
| PASS | Each of the 27 tables is drawn in full on exactly one module page | {} |
| PASS | Master shows all 197 physical columns of the 27 tables | [] |
| INFO | Column totals from candidate.sql shown on the master | 197 columns, 127 NN, 70 NULL; defaults: CURRENT_TIMESTAMP ×7, false ×3, gen_random_uuid() ×19 |
| PASS | Register on page 00 and on the owning module page lists every PK, UNIQUE, CHECK, FK and index of candidate.sql with exact columns, expressions, MATCH and ON UPDATE / ON DELETE actions |  |
| PASS | Register totals on page 00: 27 PK, 15 UQ, 117 CHECK, 59 FK, 4 indexes | {'PK': 27, 'UQ': 15, 'CHECK': 117, 'FK': 59, 'IX': 4} |
| PASS | Register totals on pages 01–07: 27 PK, 15 UQ, 117 CHECK, 59 FK, 4 indexes | {'PK': 27, 'UQ': 15, 'CHECK': 117, 'FK': 59, 'IX': 4} |
| INFO | FK actions found in the register (page 00) | FULL RESTRICT/RESTRICT ×3, SIMPLE RESTRICT/RESTRICT ×56 |
| PASS | History / access badges on every full drawing of the 12 annotated tables (none on reference boxes) | [] |
| PASS | All five drawn 1..* minimums marked as transaction obligations on the master and their module pages | [(0, 'Case applicant', True), (0, 'Case stage change', True), (0, 'Progress update revision', True), (0, 'Appointment change', True), (0, 'Fee change', True), (2, 'Case applicant', True), (4, 'Case stage change', True), (4, 'Progress update revision', True), (5, 'Appointment change', True), (6, 'Fee change', True)] |
| PASS | Each page has the physical section (status, legend, register, access / transaction / history / provisional obligations) below all original content | [] |
| PASS | Standalone 01-identity-access.drawio equals page 01 of schema.drawio |  |
| PASS | Standalone 02-cases-and-applicants.drawio equals page 02 of schema.drawio |  |
| PASS | Standalone 03-documents-and-reviews.drawio equals page 03 of schema.drawio |  |
| PASS | Standalone 04-progress-and-history.drawio equals page 04 of schema.drawio |  |
| PASS | Standalone 05-work-management.drawio equals page 05 of schema.drawio |  |
| PASS | Standalone 06-consultancy-fees.drawio equals page 06 of schema.drawio |  |
| PASS | Standalone 07-audit-and-notifications.drawio equals page 07 of schema.drawio |  |
| PASS | Layout: unique ids, valid parents and edge ends, no overlaps, no connector through an unrelated table, table order and note alignment preserved |  |

**54 passed, 0 failed.**
