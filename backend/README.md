# Consultancy portal backend

The backend serves a local API for active destination countries. With a development Cognito pool configured, it also serves signed-in users' account summaries and lets staff register clients. Work from `Main_project/backend`. [Step 01.2 verification](docs/01.2-identity-foundation.md) · [Step 01.3 Cognito setup](docs/01.3-cognito-setup.md)

## Quick start

Use Node.js 26, npm, Docker with Compose, and Python 3 for verification. If `postgres:16-alpine` is missing locally, fetch it once with `docker pull postgres:16-alpine`.

1. Run `npm ci` to install the locked dependencies.
2. Run `npm run db:local` to start PostgreSQL, create the local databases on first use, apply the migration and seed the fictional countries. This creates an ignored `.env` when needed.
3. If `.env.app` already exists, use it. On a fresh copy, copy `.env.example` to `.env.app` and run `chmod 600 .env.app`. Set `DATABASE_URL` to `postgresql://portal_dev_runtime:<password>@127.0.0.1:55432/portal_dev`, using `DEV_RUNTIME_PASSWORD` from the generated `.env`. If you changed `PORTAL_DB_PORT`, use that port.
4. Run `npm start`. Once `server_listening` appears, try the routes below in a second terminal.

```sh
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/ready
curl http://127.0.0.1:3000/api/v1/lookups/countries
```

The country response contains Testland A and Testland B with their IDs. For live reload use `npm run dev`. Stop the server with Ctrl+C. Run `npm run db:local:stop` to stop the local PostgreSQL container and retain its data. [Local database setup](docs/00.3-local-databases.md) · [API contract](docs/00.6-country-api.md)

## Verify the backend

Run `npm test` for configuration and HTTP tests, then `npm run db:verify` for the PostgreSQL integration suite. The verifier starts and removes a separate test container. It checks the original schema at `0001`, then compares a populated upgrade with a fresh database at `0007`. [Phase 00 verification record](docs/00.7-verification.md)

`npm run db:local` is the normal way to apply pending migrations and seed local data. To migrate an already provisioned database on its own, use the migration owner credential with `npm run db:migrate`. [Migration instructions](docs/00.2.3-baseline.md)

## Client registration

Send `POST /api/v1/clients` with an owner or employee bearer token, `Content-Type: application/json` and a UUID in the `Idempotency-Key` header. Keep `OPERATION_HMAC_KEY` in `.env.app` stable so the backend can recognise retries across restarts. Use the same request key to retry the same registration. Reusing it with different details returns `409`.

```json
{
  "full_name": "Fictional Client",
  "contact_phone": "+44 20 7946 0958",
  "preferred_language": "en"
}
```

`contact_email` and `preferred_language` are optional. A successful registration returns `201`, a client reference and `has_login: false`. Staff can register people with shared contact details using separate request keys. With `GET /api/v1/clients/:clientId`, owners can read any client and employees can read clients they registered. Clients use `GET /api/v1/clients/me` to read the record linked to their signed-in account.

## Account invitations (01.5)

Use an active staff bearer token. Browser requests must use the configured portal origin. Both creation routes require JSON and a UUID `Idempotency-Key`. Retry the same request with the same key and keep `OPERATION_HMAC_KEY` stable.

| Route under `/api/v1` | Purpose |
| --- | --- |
| `POST /staff/invitations` | Owner invites an employee with `email` and `display_name`. |
| `POST /clients/:clientId/invitations` | Owner or registering employee supplies the login `email` for an existing client. |
| `GET /identity-operations/:id` | Check the original operation using the returned Location. Reading status does not retry a request. |
| `POST /invitations/:id/resend` | Replace the link. Only request `{"resend_welcome":true}` for a lost or expired temporary password. Only accounts still awaiting a password change receive a new welcome. |
| `POST /invitations/:id/revoke` | Cancel the pending link. |

Creation returns 201 when the account and invitation are saved. Access remains pending. A 202 means the operation is pending or needs review. Investigate `review_required` before any further action. Never automatically link an existing login by email. Delivery marked `accepted` means the mail service accepted the request. Check the inbox separately. An uncertain send stays `unknown`.

Configure `SES_REGION`, `IDENTITY_FROM_EMAIL` and `INVITE_BASE_URL` as shown in `.env.example`. Set `INVITE_ALLOWED_RECIPIENTS` to a comma-separated list of controlled test addresses. It defaults to the sender. Request limits are per server process and reset every minute. Links expire after 24 hours. Open the complete link on the computer running the portal. The local page removes the secret from the address bar and carries it through sign-in.

The automated tests use simulated AWS responses. For a live check, use an active authorised account and a separate unused, verified and allowed inbox. Confirm receipt of both the Cognito welcome and the portal link. Keep passwords and complete invitation links private.

## Account activation (01.6)

1. Open the latest invitation link in a regular browser. Complete Cognito sign-in, including password setup and the authenticator prompt when requested.
2. If needed, use **Send email verification code**, return to the form and enter the six digits from the email. The portal checks that Cognito now reports a verified email. A pending user can request one code per minute and try five codes in ten minutes per server process.
3. Choose **Activate my account**, then **View my account**. If the session expires, reopen the original email link. A replaced or expired link requires a current invitation.

The local form calls `POST /api/v1/invitations/:id/redeem` with a bearer token and JSON containing only `secret`. Never include it in a query string. The server matches the signed-in user, verified email and invitation proof, then locks the account and invitation in that order. It checks the database time after waiting for both locks. Activation, redemption and both audit entries commit together. A failed write leaves a valid invitation usable.

HTTP 200 returns `activated` or, for the same enabled account with the same completed proof, `already_completed`. A retry creates no extra audit records. If the result is uncertain, retry the same link. Pending and disabled accounts cannot use normal portal APIs. First-owner setup remains a separate development command.

Run `npm run db:verify` to exercise both roles, the local verification forms, concurrent submissions, failed audit writes and retries against disposable PostgreSQL with simulated Cognito and mail. Live approval also requires a controlled inbox check with the configured AWS firewall in place.

## Account access (01.7, Batch 1)

An active owner can suspend an employee or client with `PATCH /api/v1/accounts/:id/access`. Send JSON `{"access_state":"disabled"}`, a bearer token and a UUID `Idempotency-Key`. Use `enabled` and a new key for a separate restore request. Preserve the original key when retrying the same request. The owner cannot change their own access.

HTTP 200 indicates completion. HTTP 202 means local access is blocked while the request is pending or needs review. Read the returned Location for the current outcome. See [access operations and restore approval](docs/01.7-access-and-recovery.md) before attempting a live restore.

## Sessions and recovery (01.7, Batch 2)

Open `/auth` and select **Forgot your password?** to continue to the Cognito login page. Use its password recovery option. Enter the reset code and password only on Cognito. Resetting a password does not change the portal access state.

Use **Sign out on all devices** to clear local sessions, record a sign-in cutoff and request global sign-out. If the portal cannot confirm the result, follow the link to clear the Cognito browser session. Sign in again if prompted after logout or restoration.

For a restored pending account, use `POST /api/v1/invitations/:id/reissue` with the most recent revoked invitation ID. See [session and invitation checks](docs/01.7-access-and-recovery.md#batch-2) for requirements.

## Sole-owner recovery (01.7, Batch 3)

The usual portal has no owner reset or replacement endpoint. Run `npm run db:verify` for isolated fictional rehearsals. For an actual incident, the designated recovery custodian must follow the [operator procedure](docs/01.7-access-and-recovery.md#batch-3). Starting recovery suspends an existing owner. First-time owner setup remains separate.

## Project files

```text
backend/
├── README.md
├── compose.yaml                    Local PostgreSQL
├── .gitignore
├── .env.example                    Runtime settings with no credentials
├── package.json
├── package-lock.json
├── src/
│   ├── app.js                      Express app factory
│   ├── server.js                   Readiness, startup and shutdown
│   ├── config/env.js               Runtime settings validation
│   ├── db/                         PostgreSQL pool and readiness check
│   ├── middleware/                 Request IDs, logging and errors
│   ├── routes/                     API assembly and HTTP rules
│   └── modules/lookups/            Country route, service and query
├── tests/
│   ├── unit/                       Application and configuration checks
│   └── db/                         PostgreSQL and concurrency checks
├── db/
│   ├── migrate.cjs                 Knex entry point
│   ├── local/                      Role provisioning and setup
│   ├── seeds/                      Fictional destination countries
│   ├── migrations/
│   │   ├── 0001_baseline.cjs
│   │   └── 0001_baseline.sql
│   └── reference/
│       └── postgresql-review/        Original SQL, tests, evidence and review
└── docs/
    ├── 00.1-baseline.md
    ├── 00.2.1-postgresql-replay.md
    ├── database-gap-review.md
    ├── 00.2.3-baseline.md
    ├── 00.3-local-databases.md
    ├── 00.5-server-startup.md
    ├── 00.6-country-api.md
    ├── 00.7-verification.md
    ├── 00.8-handoff.md
    ├── backend-responsibilities.md
    └── reference/
        ├── design/
        │   ├── logical_erd/schema.drawio
        │   ├── physical-erd/
        │   │   ├── schema.drawio
        │   │   └── verification-report.md
        │   └── portal_physical_design_audit.md
        └── planning/
            ├── business-requirements-v2.0.md
            └── Consultancy_Portal_Phase_00_Clear_Visual_Plan.docx
```

The [baseline](docs/00.1-baseline.md) and [first replay](docs/00.2.1-postgresql-replay.md) were the two existing backend files. They describe earlier checkpoints. The external paths in the baseline record where the files came from. This inventory and the gap review were added during organisation, together with 22 byte-for-byte reference copies.

## Original database reference inventory

Original directory on this machine — `/home/haseeb/Documents/Portal Project/Tmp_Project/erds/independent-postgresql-review/`

Local directory — `/home/haseeb/Documents/Portal Project/Main_project/backend/db/reference/postgresql-review/`

Each file below has the same name in both directories. The complete bundle stays together because its links and replay commands use neighbouring files. The second source directory ending in `(copy)` was identical.

| Purpose | Local files |
| --- | --- |
| Candidate schema | [candidate.sql](db/reference/postgresql-review/candidate.sql) |
| Synthetic records | [fixtures.sql](db/reference/postgresql-review/fixtures.sql) |
| Helper functions and constraint tests | [checks.sql](db/reference/postgresql-review/checks.sql) |
| Access and business workflows | [workflow-checks.sql](db/reference/postgresql-review/workflow-checks.sql) |
| Catalog and relationship tests | [catalog-checks.sql](db/reference/postgresql-review/catalog-checks.sql) |
| Query plans | [plans.sql](db/reference/postgresql-review/plans.sql) |
| Concurrent writers | [concurrency.py](db/reference/postgresql-review/concurrency.py) |
| Rollbacks and source ownership | [transaction-checks.sql](db/reference/postgresql-review/transaction-checks.sql) |
| Saved evidence | [sql-results.csv](db/reference/postgresql-review/sql-results.csv), [concurrency-results.tsv](db/reference/postgresql-review/concurrency-results.tsv), [index-plans.txt](db/reference/postgresql-review/index-plans.txt) |
| Review and replay | [REVIEW.md](db/reference/postgresql-review/REVIEW.md), [reproduce.md](db/reference/postgresql-review/reproduce.md) |
| Supporting decisions | [attribute-decisions.md](db/reference/postgresql-review/attribute-decisions.md), [diagram-reconciliation.md](db/reference/postgresql-review/diagram-reconciliation.md), [scenario-review.md](db/reference/postgresql-review/scenario-review.md) |

Run the original tests only against a fresh disposable PostgreSQL instance. The suite creates a test schema and role and commits fictional records. The replay guide assumes Bash, Docker, Python 3 and a cached PostgreSQL 16 image. Its two output redirections write replay files in the current directory. Keep new run evidence in a separate folder under `docs/` when following that guide.

## Design and planning sources

Original paths below start at `/home/haseeb/Documents/Portal Project/`. Each Draw.io master includes the overview and all seven modules. The copies capture the versions reviewed here. The editable ERDs live in the parent Git project. The physical snapshot below records the pre-migration design. See the [original gap analysis](docs/database-gap-review.md) for the earlier review.

| Original path | Local reference |
| --- | --- |
| `Main_project/logical_erd/schema.drawio` | [Logical ERD](docs/reference/design/logical_erd/schema.drawio) |
| `Main_project/physical-erd/schema.drawio` | [Physical ERD](docs/reference/design/physical-erd/schema.drawio) |
| `Main_project/physical-erd/verification-report.md` | [Diagram checks](docs/reference/design/physical-erd/verification-report.md) |
| `Tmp_Project/erds/portal_physical_design_audit.md` | [Audit brief](docs/reference/design/portal_physical_design_audit.md) |
| `business planning/business-requirements-v2.0.md` | [Business requirements](docs/reference/planning/business-requirements-v2.0.md) |
| `tech planning/Consultancy_Portal_Phase_00_Clear_Visual_Plan.docx` | [Phase 00 plan](docs/reference/planning/Consultancy_Portal_Phase_00_Clear_Visual_Plan.docx) |

## Where future work belongs

Keep reference copies as evidence. Put approved schema changes in `db/migrations/`, fictional development data in `db/seeds/`, active regression tests in `tests/db/`, application code and configuration in `src/` and `src/config/`, and project configuration beside this README. Create each location as its work begins.

## Runtime handoff

`src/server.js` loads settings, verifies database readiness and manages startup and shutdown. The app factory accepts a router and a log callback. The pool opens connections on demand. The country lookup route, service and repository live under `src/modules/lookups/`.

Use `.env.example` as the template for an ignored `.env.app` when configuring the server. The existing `.env` belongs to the local PostgreSQL setup. Runtime configuration accepts the role for the selected environment, so `NODE_ENV=test` requires `portal_test_runtime` on `portal_test`.
