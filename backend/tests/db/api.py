"""HTTP checks for the country lookup on the disposable PostgreSQL instance."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
from pathlib import Path
import time

ROOT = Path(__file__).resolve().parents[2]
COUNTRIES = "/api/v1/lookups/countries"
FIRST_ID = "00000000-0000-4000-8000-000000000001"
SECOND_ID = "00000000-0000-4000-8000-000000000002"
RETIRED_ID = "00000000-0000-4000-8000-000000000003"


def request(port, path, method="GET", body=None, expected=200):
    connection = HTTPConnection("127.0.0.1", port, timeout=11)
    try:
        connection.request(method, path, body=body)
        response = connection.getresponse()
        raw = response.read()
        assert response.status == expected, f"{method} {path}: expected {expected}, got {response.status}"
        headers = dict((name.lower(), value) for name, value in response.getheaders())
        assert headers["x-request-id"]
        if method == "HEAD":
            assert not raw
            return None, headers
        data = json.loads(raw)
        if expected >= 400:
            assert data["requestId"] == headers["x-request-id"]
            assert data["error"]["message"]
        return data, headers
    finally:
        connection.close()


def wait_for_country_queries(sql, expected_blocked, pool_max):
    deadline = time.monotonic() + 2.5
    while time.monotonic() < deadline:
        opened, waiting = map(int, sql("""SELECT count(*), count(*) FILTER (
            WHERE wait_event_type='Lock' AND query LIKE '%portal.destination_country%')
            FROM pg_stat_activity WHERE usename='portal_test_runtime'
            AND application_name='consultancy-portal-backend';""").split("|"))
        assert opened <= pool_max, f"Pool exceeded its limit of {pool_max}"
        if waiting == expected_blocked:
            return
        time.sleep(0.03)
    raise AssertionError(f"Did not observe {expected_blocked} blocked country queries")


def check_parallel_reads(port, sql, hold_country_lock, pool_max, countries):
    request_count = 4 * pool_max
    request_ids = set()
    with ThreadPoolExecutor(max_workers=request_count) as workers:
        for _ in range(2):
            with hold_country_lock():
                responses = [workers.submit(request, port, COUNTRIES) for _ in range(request_count)]
                wait_for_country_queries(sql, pool_max, pool_max)
            for response in responses:
                body, headers = response.result()
                assert body == countries
                request_ids.add(headers["x-request-id"])
    assert len(request_ids) == 2 * request_count
    print(f"Verified {len(request_ids)} concurrent HTTP reads in two bursts with a {pool_max}-connection pool")


def check_api(port, sql, database_outage, hold_country_lock, pool_max):
    def get(path, **options):
        return request(port, path, **options)

    assert get("/health")[0] == {"status": "ok"}
    assert get("/ready")[0] == {"status": "ready"}
    assert get(COUNTRIES)[0] == []

    try:
        seed = (ROOT / "db/seeds/destination-countries.sql").read_text()
        sql(seed)
        fingerprint = """SELECT count(*), string_agg(xmin::text, ',' ORDER BY country_id)
                         FROM portal.destination_country"""
        original = sql(fingerprint)
        sql(seed)
        assert original.startswith("3|") and sql(fingerprint) == original
        print("Verified repeated country seed leaves the same three rows untouched")
        first = {"country_id": FIRST_ID, "country_name": "Testland A"}
        second = {"country_id": SECOND_ID, "country_name": "Testland B"}
        assert get(COUNTRIES)[0] == [first, second]
        check_parallel_reads(port, sql, hold_country_lock, pool_max, [first, second])

        for path in ("/health", "/ready", COUNTRIES):
            _, headers = get(path, method="HEAD")
            assert headers["cache-control"] == "no-store"
        for path, body in ((COUNTRIES + "?filter=anything", None), (COUNTRIES, b"{}")):
            assert get(path, body=body, expected=400)[0]["error"]["code"] == "INVALID_REQUEST"
        for method in ("POST", "OPTIONS"):
            data, headers = get(COUNTRIES, method=method, expected=405)
            assert headers["allow"] == "GET, HEAD" and data["error"]["code"] == "METHOD_NOT_ALLOWED"
        assert get(COUNTRIES + "/unknown", expected=404)[0]["error"]["code"] == "NOT_FOUND"

        # Writes happen only inside the disposable instance, through the test administrator.
        sql(f"UPDATE portal.destination_country SET country_name='Zulu Testland' WHERE country_id='{FIRST_ID}'")
        renamed = {**first, "country_name": "Zulu Testland"}
        assert get(COUNTRIES)[0] == [second, renamed]
        sql(f"UPDATE portal.destination_country SET retired_at=now() WHERE country_id='{FIRST_ID}'")
        assert get(COUNTRIES)[0] == [second]

        for _, _, change, restore in schema_drifts(sql):
            sql(change)
            try:
                assert get("/ready", expected=503)[0]["error"]["code"] == "DATABASE_UNAVAILABLE"
                assert get("/health")[0] == {"status": "ok"}
            finally:
                sql(restore)
            assert get("/ready")[0] == {"status": "ready"}

        with database_outage():
            assert get("/health")[0] == {"status": "ok"}

            def timed_unavailable(path):
                started = time.monotonic()
                data, _ = get(path, expected=503)
                elapsed = time.monotonic() - started
                assert data["error"]["code"] == "DATABASE_UNAVAILABLE"
                assert elapsed < 10, f"{path} took {elapsed:.3f}s to respond during outage"
                return elapsed

            with ThreadPoolExecutor(max_workers=2) as workers:
                unavailable = {path: workers.submit(timed_unavailable, path) for path in ("/ready", COUNTRIES)}
                for path, result in unavailable.items():
                    print(f"Verified outage response: {path} returned 503 in {result.result():.3f}s")
            assert get("/health")[0] == {"status": "ok"}

        assert get("/ready")[0] == {"status": "ready"}
        assert get(COUNTRIES)[0] == [second]
        print("Verified API status codes, real country rows, filtering, order, database outage and recovery")
    finally:
        sql(f"""DELETE FROM portal.destination_country
                WHERE country_id IN ('{FIRST_ID}', '{SECOND_ID}', '{RETIRED_ID}')""")


def schema_drifts(sql):
    scenarios = []
    for migration in ("0001_baseline.cjs", "0002_identity.cjs", "0003_client_registration.cjs", "0004_invitation_delivery.cjs", "0005_restore_evidence.cjs",
                      "0006_session_cutoff.cjs", "0007_owner_recovery.cjs"):
        row = sql(f"""SELECT row_to_json(m) FROM public.knex_migrations m
                      WHERE name = '{migration}'""")
        assert row
        record = f"json_populate_record(NULL::public.knex_migrations, '{row}')"
        scenarios.append((
            f"missing migration {migration}", "schema_version",
            f"DELETE FROM public.knex_migrations WHERE name = '{migration}'",
            f"INSERT INTO public.knex_migrations SELECT * FROM {record}",
        ))
    scenarios.extend((
        ("unexpected migration history", "schema_version",
         "UPDATE public.knex_migrations SET name='unexpected.cjs' WHERE name='0002_identity.cjs'",
         "UPDATE public.knex_migrations SET name='0002_identity.cjs' WHERE name='unexpected.cjs'"),
        ("duplicate migration", "schema_version",
         "INSERT INTO public.knex_migrations (id,name,batch,migration_time) VALUES "
         "(-1,'0002_identity.cjs',2,now())",
         "DELETE FROM public.knex_migrations WHERE id=-1"),
        ("owner protection disabled", "schema_version",
         "ALTER TABLE portal.account DISABLE TRIGGER protect_owner",
         "ALTER TABLE portal.account ENABLE TRIGGER protect_owner"),
        ("restore evidence grant missing", "database",
         "REVOKE SELECT ON portal.restore_evidence FROM portal_runtime",
         "GRANT SELECT ON portal.restore_evidence TO portal_runtime"),
        ("identity table missing", "database",
         "ALTER TABLE portal.identity_operation RENAME TO identity_operation_hidden",
         "ALTER TABLE portal.identity_operation_hidden RENAME TO identity_operation"),
        ("identity column missing", "database",
         "ALTER TABLE portal.account_invitation RENAME COLUMN proof_digest TO proof_hidden",
         "ALTER TABLE portal.account_invitation RENAME COLUMN proof_hidden TO proof_digest"),
        ("identity read access missing", "database",
         "REVOKE SELECT ON portal.identity_operation FROM portal_runtime",
         "GRANT SELECT ON portal.identity_operation TO portal_runtime"),
        ("client registration history missing", "database",
         "ALTER TABLE portal.client_registration_request RENAME TO client_registration_hidden",
         "ALTER TABLE portal.client_registration_hidden RENAME TO client_registration_request"),
    ))
    return scenarios
