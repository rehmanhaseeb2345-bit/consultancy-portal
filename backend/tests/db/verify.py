"""Rebuild and test only inside a new, automatically removed PostgreSQL container."""
from collections import Counter
from contextlib import contextmanager
import csv
from difflib import unified_diff
import hashlib
import io
import json
import os
from pathlib import Path
import re
import secrets
import select
import subprocess
import sys
import time

from startup import check_startup

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REFERENCE = ROOT / "db/reference/postgresql-review"
IMAGE = "postgres:16-alpine"
BASELINE = "0001_baseline.cjs"
IDENTITY = "0002_identity.cjs"
REGISTRATION = "0003_client_registration.cjs"
DELIVERY = "0004_invitation_delivery.cjs"
EVIDENCE = "0005_restore_evidence.cjs"
CUTOFF = "0006_session_cutoff.cjs"
RECOVERY = "0007_owner_recovery.cjs"
# IDs are positions among the original GAP rows in sql-results.csv.
DB_RULES = {1: "check_client_account", 9: "check_task_zone", 23: "uq_pending_email_attempt",
            **{i: "check_notification_case" for i in range(13, 18)}}
FOLLOWUPS = {"FOLLOWUP P01 history diverges from current stage",
             "FOLLOWUP W01 client task hidden from recipient"}


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*args, data=None, env=None, timeout=60):
    result = subprocess.run(args, cwd=ROOT, input=data, text=True, capture_output=True,
                            timeout=timeout, env=env)
    if result.returncode:
        raise RuntimeError(f"{args[0]} failed\n{result.stdout[-1800:]}\n{result.stderr[-1800:]}")
    return result.stdout.strip()


def check_results(output):
    rows = list(csv.DictReader(io.StringIO(output)))
    with (REFERENCE / "sql-results.csv").open() as file:
        old = list(csv.DictReader(file))
    names = Counter(r["test"] for r in rows)
    missing = Counter(r["test"].replace("all five source types", "all six alert kinds")
                      for r in old) - names
    require(not missing, f"Missing original checks: {missing}")
    gaps = [r["test"] for r in old if r["test"].startswith("GAP ")]
    require(len(gaps) == 24 and all(names[g] == 1 for g in gaps), "Unexpected gap inventory")
    expected = {name for i, name in enumerate(gaps, 1) if i not in DB_RULES} | FOLLOWUPS
    pending = {r["test"] for r in rows if r["status"] == "DEFERRED"}
    for row in rows:
        if row["status"] != "PASS":
            print(row["status"], row["test"], row["actual"], row["detail"])
    print("SQL", len(rows), dict(Counter(r["status"] for r in rows)))
    require(all(r["status"] in ("PASS", "DEFERRED") for r in rows), "SQL failure")
    require(pending == expected, f"Review changed deferrals: {pending ^ expected}")
    for i, constraint in DB_RULES.items():
        row = next(r for r in rows if r["test"] == gaps[i-1])
        require(row["detail"] == constraint, f"Wrong rejection for {row}")


def expect_rejection(args, diagnostic, env=None):
    result = subprocess.run(args, cwd=ROOT, env=env, capture_output=True, text=True, timeout=20)
    require(result.returncode != 0 and diagnostic in result.stderr,
            f"Expected rejection: {diagnostic}")


def verify(container, admin_password):
    psql = ("docker", "exec", "-i", container, "psql", "-XqAt", "-v",
            "ON_ERROR_STOP=1", "-U", "postgres")

    def sql(statement, database="portal_test"):
        return run(*psql, "-d", database, data=statement)

    @contextmanager
    def hold_country_lock():
        # Block the real repository query without adding a delay to application SQL.
        with subprocess.Popen([*psql, "-d", "portal_test"], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as holder:
            try:
                holder.stdin.write(
                    "SET idle_in_transaction_session_timeout='12s'; "
                    "SET lock_timeout='5s'; BEGIN; "
                    "LOCK TABLE portal.destination_country IN ACCESS EXCLUSIVE MODE;\n"
                    "\\echo COUNTRY_LOCK_HELD\n"
                )
                holder.stdin.flush()
                require(select.select([holder.stdout], [], [], 6)[0] and
                        holder.stdout.readline().strip() == "COUNTRY_LOCK_HELD",
                        "Could not acquire country table lock in the disposable database")
                yield
            finally:
                try:
                    _, error = holder.communicate("ROLLBACK;\n", timeout=6)
                    require(holder.returncode == 0, "Could not release country table lock: " + error)
                except subprocess.TimeoutExpired:
                    holder.kill()
                    holder.communicate()
                    raise

    @contextmanager
    def database_outage():
        run("docker", "pause", container)
        try:
            yield
        finally:
            run("docker", "unpause", container)

    for _ in range(100):
        if run("docker", "exec", container, "cat", "/proc/1/comm") == "postgres":
            ready = subprocess.run(["docker", "exec", container, "pg_isready", "-q", "-U", "postgres"])
            if ready.returncode == 0:
                break
        time.sleep(0.2)
    else:
        raise RuntimeError("PostgreSQL startup timeout")

    port = run("docker", "port", container, "5432/tcp").removeprefix("127.0.0.1:")
    require(port.isdigit(), "Expected one loopback port")
    print("PostgreSQL", sql("SHOW server_version;", "postgres"))
    passwords = {f"{target}_{role}_PASSWORD": secrets.token_hex(24)
                 for target in ("DEV", "TEST") for role in ("OWNER", "FIXTURE", "RUNTIME")}
    env_flags = [arg for key in passwords for arg in ("--env", key)]
    run("docker", "exec", "-i", *env_flags, container, "psql", "-Xq", "-U", "postgres",
        "-d", "postgres", "-v", "ON_ERROR_STOP=1", data=(ROOT / "db/local/01-init.sql").read_text(),
        env={**os.environ, **passwords})

    race_command = [sys.executable, "-I", str(HERE / "concurrency.py"), "--container", container]
    expect_rejection([*race_command, "--database", "portal_dev"], "unrecognized arguments")
    expect_rejection(race_command, "database marked by this disposable verifier")
    # The full ID is generated by Docker. The worker pins its local socket and checks
    # this database-specific marker before it starts any race.
    sql(f"ALTER DATABASE portal_test SET portal.verifier_container = '{container}'", "postgres")
    print("Race preflight rejected a development target and an unmarked test database")

    def migration_env(database, login, password):
        url = f"postgresql://{login}:{password}@127.0.0.1:{port}/{database}"
        return {"PATH": os.environ["PATH"], "MIGRATION_DATABASE_URL": url}

    migrate = ["npm", "run", "--silent", "db:migrate"]

    def reject_test_migration(login, password):
        expect_rejection(migrate, "Unexpected migration database or owner",
                         env=migration_env("portal_test", login, password))

    reject_test_migration("postgres", admin_password)
    assumed_owner = migration_env("portal_test", "postgres", admin_password)
    expect_rejection(migrate, "Unexpected migration database or owner",
                     env={**assumed_owner, "PGOPTIONS": "-c role=portal_test_owner"})
    for role in ("fixture", "runtime"):
        reject_test_migration("portal_test_" + role, passwords[f"TEST_{role.upper()}_PASSWORD"])
    # Exercise ownership and superuser status independently of the login name.
    sql("""ALTER DATABASE portal_test OWNER TO postgres;
           GRANT CONNECT ON DATABASE portal_test TO portal_test_owner""", "postgres")
    reject_test_migration("portal_test_owner", passwords["TEST_OWNER_PASSWORD"])
    sql("""REVOKE CONNECT ON DATABASE portal_test FROM portal_test_owner;
           ALTER DATABASE portal_test OWNER TO portal_test_owner""", "postgres")
    sql("ALTER ROLE portal_test_owner SUPERUSER", "postgres")
    reject_test_migration("portal_test_owner", passwords["TEST_OWNER_PASSWORD"])
    sql("ALTER ROLE portal_test_owner NOSUPERUSER", "postgres")
    require(sql("""SELECT to_regclass('public.knex_migrations') IS NULL
                          AND to_regclass('public.knex_migrations_lock') IS NULL
                          AND to_regnamespace('portal') IS NULL""") == "t",
            "Rejected migration created a ledger or application schema")
    print("Six ineligible migration sessions rejected before DDL")

    def owner_env(database):
        target = database.removeprefix("portal_").upper()
        return migration_env(database, database + "_owner", passwords[target + "_OWNER_PASSWORD"])

    def apply(database, expected, ledger, *flags):
        command = [*migrate, *(["--", *flags] if flags else [])]
        result = run(*command, env=owner_env(database))
        print(database, result)
        require(json.loads(result)["applied"] == expected, "Unexpected migration batch")
        require(sql("SELECT name FROM public.knex_migrations ORDER BY id", database).splitlines() == ledger,
                "Unexpected migration history or order")

    apply("portal_test", [BASELINE], [BASELINE], "--baseline-only")
    apply("portal_test", [], [BASELINE], "--baseline-only")
    runtime_url = migration_env("portal_test", "portal_test_runtime",
                                passwords["TEST_RUNTIME_PASSWORD"])["MIGRATION_DATABASE_URL"]
    check_startup(runtime_url, sql, database_outage, hold_country_lock, baseline_only=True)
    counts = sql("""SELECT count(distinct table_name),count(*),count(*) FILTER(WHERE is_nullable='NO')
                    FROM information_schema.columns WHERE table_schema='portal';
                    SELECT contype,count(*),bool_and(convalidated) FROM pg_constraint
                    WHERE connamespace='portal'::regnamespace GROUP BY contype ORDER BY contype;
                    SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
                    WHERE c.relnamespace='portal'::regnamespace AND i.indisvalid
                    AND NOT EXISTS (SELECT FROM pg_constraint WHERE conindid=c.oid);""")
    require(counts.splitlines() == ["27|197|127", "c|117|t", "f|59|t", "p|27|t", "u|15|t", "5"], counts)
    # Compare the full underlying tables and FK definitions with the archived design.
    original = (REFERENCE / "candidate.sql").read_text()
    baseline = (ROOT / "db/migrations/0001_baseline.sql").read_text()
    original_ddl = original[original.index("CREATE TABLE account"):original.index("COMMIT;")]
    require(baseline[baseline.index("CREATE TABLE account"):].startswith(original_ddl),
            "Review the baseline table definitions against the physical ERD")
    require(sql("""SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
                   WHERE c.relnamespace='portal'::regnamespace AND NOT t.tgisinternal
                   AND t.tgenabled='O'""") == "10", "Missing baseline trigger")
    for file in ("fixtures", "checks", "workflow-checks", "catalog-checks", "plans", "regressions"):
        sql((HERE / f"{file}.sql").read_text())
    races = run(*race_command, timeout=120)
    print(races)
    race_rows = list(csv.DictReader(io.StringIO(races), delimiter="\t"))
    require(len(race_rows) == 15 and all(r["status"] == "PASS" for r in race_rows), "Race failure")
    sql((HERE / "transaction-checks.sql").read_text())
    check_results(sql("COPY (SELECT * FROM lab.results ORDER BY seq) TO STDOUT WITH CSV HEADER"))
    sql("DROP OWNED BY review_history_writer; DROP ROLE review_history_writer")

    # Keep the baseline schema and ledger. Replace only synthetic data in this disposable database.
    sql("TRUNCATE portal.account, portal.destination_country CASCADE")
    sql((HERE / "identity-upgrade.sql").read_text())
    stable = """
        SELECT to_jsonb(a) - 'reauth_after' FROM portal.account a ORDER BY account_id;
        SELECT to_jsonb(c) FROM portal.client c ORDER BY client_id;
        SELECT to_jsonb(e) FROM portal.audit_event e ORDER BY audit_event_id;
        SELECT to_jsonb(i) - 'proof_digest' FROM portal.account_invitation i
            WHERE invitation_id IN (lab.id(23), lab.id(24)) ORDER BY invitation_id;
    """
    unchanged = sql(stable)
    before = sql("SELECT to_jsonb(i) FROM portal.account_invitation i ORDER BY invitation_id")
    sql("CREATE TABLE portal.identity_operation (collision integer)")
    expect_rejection(migrate, "Migration failed", env=owner_env("portal_test"))
    require(sql("SELECT name FROM public.knex_migrations ORDER BY id") == BASELINE
            and sql("SELECT to_jsonb(i) FROM portal.account_invitation i ORDER BY invitation_id") == before,
            "Migration failure changed the baseline or its invitation history")
    sql("DROP TABLE portal.identity_operation")
    ledger = [BASELINE, IDENTITY, REGISTRATION, DELIVERY, EVIDENCE, CUTOFF, RECOVERY]
    apply("portal_test", [IDENTITY, REGISTRATION, DELIVERY, EVIDENCE, CUTOFF, RECOVERY], ledger)
    apply("portal_dev", ledger, ledger)
    require(sql("SELECT count(*) FROM portal.account WHERE reauth_after IS NOT NULL") == "0",
            "Upgrade changed session eligibility for an existing account")
    require(sql(stable) == unchanged, "Upgrade changed existing identity or terminal history")
    require(sql("""SELECT count(*) FROM portal.account_invitation
                   WHERE invitation_id IN (lab.id(21), lab.id(22))
                   AND revoked_at IS NOT NULL AND redeemed_at IS NULL AND proof_digest IS NULL""") == "2",
            "Legacy open invitations were not closed")
    print("Verified failed upgrade rollback, retry and preserved identity history")
    sql("DROP SCHEMA lab CASCADE")

    dumps = []
    for database in ("portal_test", "portal_dev"):
        apply(database, [], ledger)
        require(sql("""SELECT bool_and(pg_get_userbyid(relowner) = current_database() || '_owner')
                       FROM pg_class WHERE relnamespace='portal'::regnamespace
                       OR oid IN ('public.knex_migrations'::regclass,
                                  'public.knex_migrations_lock'::regclass)""", database) == "t",
                "Unexpected owner of migrated objects")
        dump = run("docker", "exec", container, "pg_dump", "-U", "postgres",
                   "--schema-only", "--no-owner", "--schema=portal", database)
        # Compare object definitions and ACLs independently of the dump's dependency order.
        clean = "\n".join(line for line in dump.splitlines()
                          if not line.startswith(("\\restrict ", "\\unrestrict ")))
        body = clean.split("-- PostgreSQL database dump complete", 1)[0].rstrip()
        preamble, *objects = re.split(r"\n--\n(?=-- Name: )", body)
        dumps.append("\n".join([preamble.rstrip(), *sorted(section.rstrip() for section in objects)]))
    if not dumps[0] or dumps[0] != dumps[1]:
        difference = "\n".join(list(unified_diff(dumps[0].splitlines(), dumps[1].splitlines(),
                                                 fromfile="upgraded", tofile="fresh", n=1))[:100])
        raise RuntimeError("Final schema definitions or grants differ\n" + difference)
    print("Matching upgrade and fresh schema SHA-256", hashlib.sha256(dumps[0].encode()).hexdigest())
    for database, other in (("portal_dev", "portal_test"), ("portal_test", "portal_dev")):
        for role in ("owner", "fixture", "runtime"):
            login = f"{database}_{role}"
            password = passwords[f"{database.removeprefix('portal_').upper()}_{role.upper()}_PASSWORD"]
            login_env = {**os.environ, "PGPASSWORD": password}
            connect = ["docker", "exec", "-e", "PGPASSWORD", container, "psql", "-XqAt", "-h",
                       "127.0.0.1", "-U", login, "-c", "SELECT current_user"]
            require(run(*connect, "-d", database, env=login_env) == login, "Wrong database login")
            expect_rejection([*connect, "-d", other], "permission denied for database", env=login_env)
    print("Verified owner, fixture and runtime database isolation in both directions")
    check_startup(runtime_url, sql, database_outage, hold_country_lock)
    sql(f"ALTER DATABASE portal_dev SET portal.verifier_container = '{container}'", "portal_dev")
    sql("INSERT INTO portal.restore_evidence (pool_id,client_id,evidence_id,expires_at) "
        "VALUES ('fictional-pool','fictional-client',gen_random_uuid(),now()+interval '30 minutes')")
    print(run("node", "tests/db/identity.cjs", env={"PATH": os.environ["PATH"],
                                                   "IDENTITY_TEST_DATABASE_URL": runtime_url,
                                                   "IDENTITY_OWNER_TEST_DATABASE_URL":
                                                       owner_env("portal_dev")["MIGRATION_DATABASE_URL"],
                                                   "IDENTITY_TEST_CONTAINER": container}))


def main():
    if not __debug__:
        sys.exit("db:verify requires Python assertions enabled")
    expect_rejection([sys.executable, "-O", str(Path(__file__).resolve())],
                     "db:verify requires Python assertions enabled")
    password = secrets.token_hex(24)
    container = run("docker", "run", "--rm", "--pull=never", "-d",
                    "--tmpfs", "/var/lib/postgresql/data:rw,nosuid",
                    "-p", "127.0.0.1::5432", "-e", "POSTGRES_PASSWORD", IMAGE,
                    env={**os.environ, "POSTGRES_PASSWORD": password})
    try:
        verify(container, password)
    finally:
        run("docker", "stop", "-t", "5", container)
        # Docker can report a successful stop before finishing automatic removal.
        for _ in range(20):
            if not run("docker", "ps", "-aq", "--filter", f"id={container}"):
                break
            time.sleep(0.2)
        else:
            raise RuntimeError("Temporary container still exists")
        print("Removed temporary container", container[:12])


if __name__ == "__main__":
    main()
