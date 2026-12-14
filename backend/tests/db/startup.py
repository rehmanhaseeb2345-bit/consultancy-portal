"""Run the server against the disposable database owned by verify.py."""
from concurrent.futures import ThreadPoolExecutor
import errno
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import select
import socket
import subprocess
from tempfile import TemporaryFile
import time
from urllib.parse import urlsplit

from api import COUNTRIES, check_api, request, schema_drifts, wait_for_country_queries

ROOT = Path(__file__).resolve().parents[2]
POOL_MAX = 2


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def check_active_shutdown(server, http_port, sql, hold_country_lock):
    with ThreadPoolExecutor(max_workers=1) as worker:
        with hold_country_lock():
            response = worker.submit(request, http_port, COUNTRIES)
            wait_for_country_queries(sql, 1, POOL_MAX)
            started = time.monotonic()
            server.terminate()
            deadline = started + 2
            while time.monotonic() < deadline:
                with socket.socket() as probe:
                    probe.settimeout(0.1)
                    if probe.connect_ex(("127.0.0.1", http_port)) == errno.ECONNREFUSED:
                        break
                time.sleep(0.03)
            else:
                raise AssertionError("Listener still accepted connections after SIGTERM")
            check(not response.done(), "The active country request ended before its database lock was released")
        body, _ = response.result(timeout=10)
        check(body == [], "In-flight country request did not return its expected response")
        return started


def check_startup(database_url, sql, database_outage, hold_country_lock, *, baseline_only=False):
    with socket.socket() as reserved:
        reserved.bind(("127.0.0.1", 0))
        http_port = reserved.getsockname()[1]

    env = {
        "PATH": os.environ["PATH"],
        "NODE_ENV": "test",
        "HOST": "127.0.0.1",
        "PORT": str(http_port),
        "DB_POOL_MAX": str(POOL_MAX),
        "LOG_LEVEL": "info",
        "DATABASE_URL": database_url,
    }
    endpoint = urlsplit(database_url)
    password = endpoint.password

    def events(output):
        check(password not in output and "postgresql://" not in output,
              "Server logs exposed database credentials")
        return [json.loads(line) for line in output.splitlines() if line.startswith("{")]

    def sessions():
        return sql("""SELECT count(*) FROM pg_stat_activity
                      WHERE usename='portal_test_runtime'
                      AND application_name='consultancy-portal-backend';""")

    def expect_failure(scenario, stage, **overrides):
        failure = subprocess.run(["node", "src/server.js"], cwd=ROOT,
                                 env={**env, **overrides}, capture_output=True,
                                 text=True, timeout=12)
        logs = events(failure.stdout + failure.stderr)
        check(failure.returncode == 1 and
              any(item.get("event") == "startup_failed" and item.get("stage") == stage
                  for item in logs) and
              not any(item.get("event") == "server_listening" for item in logs),
              "Expected closed startup for " + scenario)
        check(sessions() == "0", "Failed startup left a database session")
        print("Startup rejected:", scenario)

    if baseline_only:
        expect_failure("schema at the 0001 checkpoint", "database")
        return

    expect_failure("missing configuration", "configuration", DATABASE_URL="")
    expect_failure("wrong password", "database",
                   DATABASE_URL=database_url.replace(password, "synthetic-wrong-password", 1))

    with socket.socket() as unreachable:
        unreachable.bind(("127.0.0.1", 0))
        host = f"127.0.0.1:{unreachable.getsockname()[1]}"
        unavailable_url = endpoint._replace(netloc=f"{endpoint.username}:{password}@{host}").geturl()
        expect_failure("database unavailable", "database", DATABASE_URL=unavailable_url)
        unreachable.listen()
        expect_failure("database handshake stalled", "database", DATABASE_URL=unavailable_url)

    for scenario, stage, change, restore in schema_drifts(sql):
        sql(change)
        try:
            expect_failure(scenario, stage)
        finally:
            sql(restore)

    sql("REVOKE SELECT ON portal.destination_country FROM portal_runtime")
    try:
        expect_failure("country read access missing", "database")
    finally:
        sql("GRANT SELECT ON portal.destination_country TO portal_runtime")

    with socket.socket() as occupied:
        occupied.bind(("127.0.0.1", 0))
        occupied.listen()
        expect_failure("HTTP port already in use", "listen", PORT=str(occupied.getsockname()[1]))

    # Keep the log stream draining even when a burst produces more than a pipe buffer.
    with TemporaryFile(mode="w+t") as output, subprocess.Popen(
        ["node", "src/server.js"], cwd=ROOT, env=env,
        stdout=output, stderr=subprocess.PIPE, text=True
    ) as server:
        try:
            deadline = time.monotonic() + 10
            response = None
            while time.monotonic() < deadline and server.poll() is None:
                connection = HTTPConnection("127.0.0.1", http_port, timeout=1)
                try:
                    connection.request("GET", "/startup-smoke")
                    response = connection.getresponse()
                    body = json.loads(response.read())
                    break
                except OSError:
                    time.sleep(0.05)
                finally:
                    connection.close()
            check(response is not None and response.status == 404 and
                  body["requestId"] == response.getheader("X-Request-ID"),
                  "Expected the Express app to answer after preflight")
            check(sessions() == "1", "Expected one restricted connection for preflight")
            check(sql("""SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity
                         WHERE usename='portal_test_runtime'
                         AND application_name='consultancy-portal-backend';""") == "t",
                  "Could not simulate loss of the idle database session")
            readable, _, _ = select.select([server.stderr], [], [], 5)
            check(readable and any(item.get("event") == "idle_database_connection_failed"
                                   for item in events(server.stderr.readline())),
                  "Expected a safe idle connection error log")
            connection = HTTPConnection("127.0.0.1", http_port, timeout=1)
            try:
                connection.request("HEAD", "/startup-smoke")
                check(connection.getresponse().status == 404, "Idle database loss stopped HTTP")
            finally:
                connection.close()
            check_api(http_port, sql, database_outage, hold_country_lock, POOL_MAX)
            started = check_active_shutdown(server, http_port, sql, hold_country_lock)
            _, stderr = server.communicate(timeout=12)
            shutdown_elapsed = time.monotonic() - started
            output.seek(0)
            logs = events(output.read() + stderr)
            check(server.returncode == 0 and any(item.get("event") == "server_listening" for item in logs) and
                  any(item.get("event") == "server_stopped" for item in logs),
                  "Expected a graceful SIGTERM shutdown")
            check(sessions() == "0", "Shutdown left a database session")
            with socket.socket() as released:
                released.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                released.bind(("127.0.0.1", http_port))
            check(shutdown_elapsed < 10, "Graceful shutdown exceeded its deadline")
            print(f"Verified active request drained on SIGTERM in {shutdown_elapsed:.3f}s, with zero remaining database sessions")
        finally:
            if server.poll() is None:
                server.kill()
                server.communicate(timeout=5)
