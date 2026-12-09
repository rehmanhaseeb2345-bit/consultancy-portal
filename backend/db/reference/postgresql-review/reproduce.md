# Reproduce the PostgreSQL review

Run the following from this bundle’s directory in a Bash shell with Docker, Python 3 and a locally available PostgreSQL 16 image. The review used PostgreSQL 16.16, UTF-8 and READ COMMITTED on x86_64 Alpine Linux. Image ID prefix was `f2f98726820d`. A different build of the floating image tag may yield different planner output. No host PostgreSQL installation or Python database package is needed. The scripts create a schema, a separate lab schema and a NOLOGIN role. Use a new disposable cluster for each run.

```bash
set -euo pipefail
instance="portal-pg-audit-$$"
docker run -d --rm --pull=never --name "$instance" --network none \
  --tmpfs /var/lib/postgresql/data:rw,nosuid \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine -c listen_addresses=
trap 'docker stop "$instance" >/dev/null' EXIT
# A check against PID 1 avoids racing the image's temporary init server.
until docker exec "$instance" sh -c 'test "$(cat /proc/1/comm)" = postgres && pg_isready -q -U postgres'
do
  sleep 1
done
db=(docker exec -i "$instance" psql -X -U postgres -v ON_ERROR_STOP=1)
for script in candidate.sql fixtures.sql checks.sql workflow-checks.sql catalog-checks.sql
do
  "${db[@]}" -q -o /dev/null < "$script"
done
"${db[@]}" -q < plans.sql
python3 concurrency.py --container "$instance" > replay-concurrency.tsv
"${db[@]}" -q -o /dev/null < transaction-checks.sql
"${db[@]}" -c "COPY (SELECT test,expected,actual,status,detail FROM lab.results ORDER BY seq) TO STDOUT WITH (FORMAT CSV, HEADER TRUE)" > replay-sql.csv
"${db[@]}" -c "SELECT status,count(*) FROM lab.results GROUP BY status"
"${db[@]}" -c "SELECT test,actual FROM lab.results WHERE status='FAIL' AND test NOT LIKE 'GAP %'"
```

The last transaction script intentionally prints two duplicate-key errors. It captures SQLSTATE 23505, rolls back and asserts the original values. The recorded SQL summary is **662 PASS / 24 FAIL**, all failures identified by a GAP prefix. The final query should return zero rows. All **12** concurrency rows should pass. Every writer used an independent `psql` process and an observer confirmed blocking with `pg_blocking_pids`. The Python script exits nonzero on an unexpected race outcome.

**Reading the evidence.** ACCEPT means the database executed the tested write. Ordinary probes deliberately undo their data changes. SQLSTATE 23502 denotes a required-column violation, 23503 a foreign key violation, 23505 a uniqueness violation, 23514 a CHECK violation, 22003 numeric overflow and 42501 insufficient privilege. PASS can mean an invalid row was correctly rejected. A GAP expecting REJECT records FAIL if unrestricted SQL accepted the write. Policy-sensitive failures and unexecuted integration scenarios are identified in [the scenario review](scenario-review.md).

**Inputs checked**

| File | SHA-256 |
|---|---|
| schema.drawio | `3287497af743fcfa67a0e7650057f17436d5218f4361ca6d4cbd9e157d22cdd3` |
| portal_physical_design_audit.md | `bb3a0eda7d52ab8b4906361721823ac9e418b06b9700eb480ccb39eed8b03d3e` |
| business-requirements-v2.0.md | `578c59d9b490197348789ad196e600a19683a4c158f815db74f1482e31915d90` |
